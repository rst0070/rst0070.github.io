import { afterEach, describe, expect, it } from 'vitest'
import { FakeCatalog } from '../core/__tests__/chat/fakes'
import { RunningServer, startServer } from '../server'
import { LlmStub, Reply, sleep } from './support/llmStub'

const ASK = JSON.stringify({ messages: [{ role: 'user', content: 'What is a?' }] })
const HEADERS = { 'content-type': 'application/json', accept: 'text/event-stream' }
const catalog = () => Object.assign(new FakeCatalog(), { refresh: async () => true })

let llm: LlmStub | undefined
let server: RunningServer | undefined

afterEach(async () => {
    await server?.close()
    await llm?.close()
    server = llm = undefined
})

async function boot(reply: Reply, drainMs: number) {
    llm = new LlmStub(() => reply)
    const llmPort = await llm.listen()
    server = await startServer(
        { PORT: '0', LLM_BASE_URL: `http://127.0.0.1:${llmPort}`, LLM_API_KEY: 'key' },
        { catalog: catalog(), heartbeatMs: 20, drainMs },
    )
    return `http://127.0.0.1:${server.port}`
}

describe('graceful shutdown', () => {
    it('finishes a stream in flight, refuses new connections, then resolves', async () => {
        const base = await boot({ delayMs: 300, text: ['done ', 'well'] }, 5000)
        const inFlight = fetch(`${base}/chat`, { method: 'POST', headers: HEADERS, body: ASK })
        await sleep(100)

        const closing = server!.close()
        await sleep(20)

        await expect(fetch(`${base}/healthz`)).rejects.toThrow()
        const response = await inFlight
        const text = await response.text()
        expect(text).toContain('event: done')
        await closing
    })

    it('cuts what is still running after the drain timeout', async () => {
        const base = await boot({ delayMs: 5000, text: ['never'] }, 100)
        const inFlight = fetch(`${base}/chat`, { method: 'POST', headers: HEADERS, body: ASK })
        await sleep(60)

        const started = Date.now()
        await server!.close()

        expect(Date.now() - started).toBeLessThan(2000)
        await expect(inFlight.then((response) => response.text())).rejects.toThrow()
    })
})
