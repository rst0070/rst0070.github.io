import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeCatalog } from '../core/__tests__/chat/fakes'
import { DiContainer } from '../diContainer'
import { InProcessRateLimiter } from '../http/rateLimiter'
import { route } from '../http/router'

// The real container, usecase, adapter and routes; only llama-swap's `fetch` is faked.

const SITE = 'https://site.example'

afterEach(() => vi.unstubAllGlobals())

function sse(deltas: string[]): Response {
    const events = deltas.map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`)
    return new Response([...events, 'data: [DONE]\n\n'].join(''))
}

function send(path: string, init: RequestInit = {}) {
    const container = new DiContainer({
        catalog: new FakeCatalog(), chatRateLimiter: new InProcessRateLimiter(), allowedOrigins: [SITE],
        llm: { baseUrl: 'http://llm:8000', model: 'm', apiKey: 'k', maxTokens: 900, reasoningBudget: 128 }, heartbeatMs: 60_000,
    })
    return route(new Request(`https://ai.example${path}`, { method: 'POST', ...init }), container)
}

const ask = (headers: Record<string, string> = {}, signal?: AbortSignal) => send('/chat', {
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'What is a?' }] }),
    signal,
})

describe('DiContainer routes', () => {
    it('answers through the OpenAI-compatible adapter with tools offered', async () => {
        const fetchStub = vi.fn(async () => sse(['From the note [1].']))
        vi.stubGlobal('fetch', fetchStub)

        const response = await ask()

        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({ message: { content: 'From the note [1].' } })
        const [url, init] = fetchStub.mock.calls[0] as unknown as [string, RequestInit]
        expect(url).toBe('http://llm:8000/v1/chat/completions')
        expect(JSON.parse(init.body as string).tools).toHaveLength(2)
    })

    it('sends the configured reply length and reasoning budget to llama-swap', async () => {
        const fetchStub = vi.fn(async () => sse(['ok']))
        vi.stubGlobal('fetch', fetchStub)

        await ask()

        const [, init] = fetchStub.mock.calls[0] as unknown as [string, RequestInit]
        expect(JSON.parse(init.body as string)).toMatchObject({ max_tokens: 900, thinking_budget_tokens: 128 })
    })

    it('maps a failing llama-swap to 502 unknown', async () => {
        vi.stubGlobal('fetch', async () => new Response('down', { status: 503 }))

        const response = await ask()

        expect(response.status).toBe(502)
        expect(await response.json()).toEqual({ error: 'unknown' })
    })

    it('cancels the model call when the request is aborted, without calling it a model failure', async () => {
        let seen: AbortSignal | null | undefined
        vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
            seen = init.signal
            init.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        }))
        const client = new AbortController()

        const pending = ask({}, client.signal)
        await new Promise((resolve) => setTimeout(resolve, 10))
        client.abort()
        const response = await pending

        expect(seen?.aborted).toBe(true)
        expect(response.status).toBe(499) // not answered as a model failure
    })

    it('answers preflights for the site, lets it read errors, and keeps health and unknown routes off CORS', async () => {
        const preflight = await send('/chat', { method: 'OPTIONS', headers: { Origin: SITE } })
        expect(preflight.status).toBe(204)
        expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(SITE)

        const invalid = await send('/chat', { headers: { Origin: SITE, 'Content-Type': 'application/json' }, body: '{ not json' })
        expect(invalid.status).toBe(400)
        expect(invalid.headers.get('Access-Control-Allow-Origin')).toBe(SITE)

        const other = await send('/chat', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } })
        expect(other.headers.get('Access-Control-Allow-Origin')).toBeNull()
        expect((await send('/healthz', { method: 'POST' })).status).toBe(405)
        expect((await send('/nope')).status).toBe(404)
    })
})
