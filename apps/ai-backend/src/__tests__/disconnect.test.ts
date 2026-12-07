import { afterEach, describe, expect, it } from 'vitest'
import { FakeCatalog } from '../core/__tests__/chat/fakes'
import { RunningServer, startServer } from '../server'
import { LlmStub, sleep } from './support/llmStub'

let llm: LlmStub | undefined
let server: RunningServer | undefined

afterEach(async () => {
    await server?.close()
    await llm?.close()
    server = llm = undefined
})

describe('client disconnect', () => {
    it.each([
        ['event stream', { 'content-type': 'application/json', accept: 'text/event-stream' }],
        ['JSON reply', { 'content-type': 'application/json' }],
    ])('cancels the model request on the %s path', async (_name, headers) => {
        llm = new LlmStub(() => ({ delayMs: 3000, text: ['late'] }))
        const llmPort = await llm.listen()
        server = await startServer(
            { PORT: '0', LLM_BASE_URL: `http://127.0.0.1:${llmPort}`, LLM_API_KEY: 'key' },
            { catalog: Object.assign(new FakeCatalog(), { refresh: async () => true }), drainMs: 100 },
        )
        const client = new AbortController()
        fetch(`http://127.0.0.1:${server.port}/chat`, {
            method: 'POST', headers, signal: client.signal,
            body: JSON.stringify({ messages: [{ role: 'user', content: 'What is a?' }] }),
        }).catch(() => {})
        await sleep(150)
        expect(llm.requests).toHaveLength(1)

        client.abort()

        await expect(Promise.race([llm.cutOff.then(() => 'cut'), sleep(2000).then(() => 'still running')])).resolves.toBe('cut')
    })
})
