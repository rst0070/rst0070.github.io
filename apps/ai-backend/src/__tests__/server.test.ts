/// <reference types="node" />
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http'
import { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { FakeCatalog } from '../core/__tests__/chat/fakes'
import { RefreshableCatalog, RunningServer, startServer } from '../server'

// The real server and the real OpenAI-compatible adapter, with a fake
// llama-swap (a local HTTP stub) and a fake catalog.

const ORIGIN = 'https://site.example'
const ASK = { messages: [{ role: 'user', content: 'What is a?' }] }

type Reply = { delayMs?: number } & ({ tool: { name: string, args: unknown } } | { text: string[] })

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

class FakeLlmServer {
    readonly requests: unknown[] = []
    private readonly server: Server

    constructor(private readonly script: (index: number) => Reply) {
        this.server = createServer((request, response) => void this.handle(request, response))
    }

    async listen(): Promise<number> {
        await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve))
        return (this.server.address() as AddressInfo).port
    }

    close(): Promise<void> {
        this.server.closeAllConnections()
        return new Promise((resolve) => this.server.close(() => resolve()))
    }

    private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
        let body = ''
        for await (const chunk of request) body += String(chunk)
        const reply = this.script(this.requests.push(JSON.parse(body)) - 1)
        await sleep(reply.delayMs ?? 0)
        const event = (data: unknown) => response.write(`data: ${JSON.stringify(data)}\n\n`)
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        if ('tool' in reply) {
            event({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: reply.tool.name, arguments: JSON.stringify(reply.tool.args) } }] } }] })
            event({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })
        } else {
            for (const content of reply.text) event({ choices: [{ delta: { content } }] })
            event({ choices: [{ delta: {}, finish_reason: 'stop' }] })
        }
        response.end('data: [DONE]\n\n')
    }
}

class TestCatalog extends FakeCatalog implements RefreshableCatalog {
    ready = true

    override isReady(): boolean {
        return this.ready
    }

    async refresh(): Promise<boolean> {
        return this.ready
    }
}

const answer: Reply = { text: ['From the ', 'note [1].'] }

let llm: FakeLlmServer | undefined
let server: RunningServer | undefined

afterEach(async () => {
    await server?.close()
    await llm?.close()
    server = llm = undefined
})

async function boot(script: (index: number) => Reply = () => answer, options: { heartbeatMs?: number, catalog?: TestCatalog } = {}) {
    llm = new FakeLlmServer(script)
    const llmPort = await llm.listen()
    server = await startServer({
        PORT: '0',
        ALLOWED_ORIGINS: ORIGIN,
        LLM_BASE_URL: `http://127.0.0.1:${llmPort}`,
        LLM_API_KEY: 'key',
    }, { catalog: options.catalog ?? new TestCatalog(), heartbeatMs: options.heartbeatMs ?? 60_000 })
    const base = `http://127.0.0.1:${server.port}`
    const chat = (headers: Record<string, string> = {}, body: unknown = ASK) => fetch(`${base}/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
    })
    return { base, chat }
}

/** The `event: name` / `data: json` blocks of an event stream; comment blocks are left out. */
function parseEvents(text: string): { event: string, data: unknown }[] {
    return text.trim().split('\n\n').filter((block) => !block.startsWith(':')).map((block) => {
        const [eventLine, dataLine] = block.split('\n')
        return { event: eventLine.replace('event: ', ''), data: JSON.parse(dataLine.replace('data: ', '')) }
    })
}

describe('blog_ai_backend_onprem server', () => {
    it('blog_ai_backend_onprem__ac_10 streams citations, deltas and done to an allowed origin, and answers JSON without the header', async () => {
        const { chat } = await boot()

        const streamed = await chat({ Origin: ORIGIN, Accept: 'text/event-stream' })
        expect(streamed.status).toBe(200)
        expect(streamed.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN)
        const events = parseEvents(await streamed.text())
        expect(events.map((e) => e.event)[0]).toBe('citations')
        expect(events.at(-1)).toEqual({ event: 'done', data: {} })
        const deltas = events.slice(1, -1)
        expect(deltas.length).toBeGreaterThanOrEqual(1)
        expect(deltas.every((e) => e.event === 'delta')).toBe(true)
        expect(deltas.map((e) => (e.data as { text: string }).text).join('')).toBe('From the note [1].')

        const plain = await chat({ Origin: ORIGIN })
        expect(plain.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN)
        expect(await plain.json()).toEqual({
            message: { role: 'assistant', content: 'From the note [1].' },
            citations: [
                { slug: 'a', title: 'Note A', url: '/notes/a' },
                { slug: 'b', title: 'Note B', url: '/notes/b' },
                { slug: 'c', title: 'Note C', url: '/notes/c' },
            ],
        })
    })

    it('blog_ai_backend_onprem__ac_11 writes a ping while the model is silent and a status event before citations', async () => {
        const { chat } = await boot((index) => index === 0
            ? { delayMs: 250, tool: { name: 'search', args: { query: 'alpha' } } }
            : answer, { heartbeatMs: 40 })

        const response = await chat({ Accept: 'text/event-stream' })
        const text = await response.text()

        expect(text).toContain(': ping\n\n')
        const ping = text.indexOf(': ping')
        const status = text.indexOf('event: status')
        const citations = text.indexOf('event: citations')
        expect(ping).toBeGreaterThanOrEqual(0)
        expect(ping).toBeLessThan(status)
        expect(status).toBeLessThan(citations)
        const events = parseEvents(text)
        const kinds = events.map((e) => e.event)
        expect(kinds.slice(0, 2)).toEqual(['status', 'citations'])
        expect(kinds.at(-1)).toBe('done')
        const deltas = events.filter((e) => e.event === 'delta')
        expect(deltas.length).toBeGreaterThanOrEqual(1)
        expect(deltas.map((e) => (e.data as { text: string }).text).join('')).toBe('From the note [1].')
        expect(events[0].data).toEqual({ tool: 'search' })
    })

    it('blog_ai_backend_onprem__ac_12 answers the 6th request in a minute from one IP with 429 and serves another IP', async () => {
        const { chat } = await boot()
        const from = (ip: string) => ({ 'CF-Connecting-IP': ip })

        for (let i = 0; i < 5; i++) expect((await chat(from('192.0.2.1'))).status).toBe(200)
        const limited = await chat(from('192.0.2.1'))

        expect(limited.status).toBe(429)
        expect(await limited.json()).toMatchObject({ error: 'too-many-requests' })
        expect((await chat(from('192.0.2.2'))).status).toBe(200)
    })

    it('blog_ai_backend_onprem__ac_13 is not ready until the catalog has loaded, and healthy throughout', async () => {
        const catalog = new TestCatalog()
        catalog.ready = false
        const { base, chat } = await boot(() => answer, { catalog })

        const readyz = await fetch(`${base}/readyz`)
        expect(readyz.status).toBe(503)
        expect(await readyz.json()).toEqual({ error: 'not-ready' })
        const healthz = await fetch(`${base}/healthz`)
        expect(healthz.status).toBe(200)
        expect(await healthz.json()).toEqual({ ok: true })
        const early = await chat()
        expect(early.status).toBe(503)
        expect(await early.json()).toMatchObject({ error: 'not-ready' })

        catalog.ready = true

        expect((await fetch(`${base}/readyz`)).status).toBe(200)
    })
})
