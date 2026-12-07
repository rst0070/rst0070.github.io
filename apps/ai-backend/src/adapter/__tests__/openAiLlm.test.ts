import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http'
import { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { ModelError } from '../../core/error/model'
import { OpenAiCompatibleLlmAdapter } from '../openAiLlm'

const params = { messages: [{ role: 'user' as const, content: 'hi' }], maxTokens: 100, temperature: 0.3 }

let server: Server | undefined

/** Starts a stub llama-swap and returns an adapter pointed at it. */
async function adapterFor(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<OpenAiCompatibleLlmAdapter> {
    server = createServer(handler)
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    return new OpenAiCompatibleLlmAdapter(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, 'test-model', 'key')
}

const event = (delta: Record<string, unknown>) =>
    `data: ${JSON.stringify({ choices: [{ index: 0, delta }] })}\n\n`
const toolDelta = (tool: Record<string, unknown>) => event({ tool_calls: [{ index: 0, ...tool }] })

afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
    server = undefined
})

describe('OpenAI-compatible LLM adapter', () => {
    it('blog_ai_backend_onprem__ac_8 assembles a tool call split across delta events', async () => {
        let request: { auth?: string, body?: { model?: string, stream?: boolean, tools?: { type?: string, function?: { name?: string } }[] } } = {}
        const adapter = await adapterFor((req, res) => {
            let raw = ''
            req.on('data', (c) => { raw += c })
            req.on('end', () => {
                request = { auth: req.headers.authorization, body: JSON.parse(raw) }
                res.setHeader('content-type', 'text/event-stream')
                res.end([
                    event({ role: 'assistant', content: '' }),
                    toolDelta({ id: 'call_1', type: 'function', function: { name: 'search', arguments: '' } }),
                    toolDelta({ function: { arguments: '{"query":' } }),
                    toolDelta({ function: { arguments: '"cats"}' } }),
                    'data: [DONE]\n\n',
                ].join(''))
            })
        })
        const tools = [{ name: 'search', description: 'd', parameters: { type: 'object' } }]
        const result = await adapter.stream({ ...params, tools })

        expect(result).toEqual({ kind: 'tool-calls', calls: [{ id: 'call_1', name: 'search', arguments: { query: 'cats' } }] })
        expect(request.auth).toBe('Bearer key')
        expect(request.body).toMatchObject({ model: 'test-model', stream: true })
        expect(request.body?.tools?.[0]).toMatchObject({ type: 'function', function: { name: 'search' } })
    })

    it('blog_ai_backend_onprem__ac_9 maps refusal and 5xx to unknown and 429 to rate-limited', async () => {
        const refused = new OpenAiCompatibleLlmAdapter('http://127.0.0.1:1', 'm', 'k')
        await expect(refused.stream(params)).rejects.toMatchObject({ name: 'ModelError', code: 'unknown' })

        const failing = await adapterFor((_req, res) => { res.statusCode = 503; res.end('down') })
        const error = await failing.stream(params).catch((e: unknown) => e)
        expect(error).toBeInstanceOf(ModelError)
        expect((error as ModelError).code).toBe('unknown')

        await new Promise<void>((resolve) => server!.close(() => resolve()))
        const limited = await adapterFor((_req, res) => { res.statusCode = 429; res.end('slow') })
        await expect(limited.stream(params)).rejects.toMatchObject({ code: 'rate-limited' })
    })

    it('caps reasoning with thinking_budget_tokens only when a budget is given', async () => {
        const bodies: Record<string, unknown>[] = []
        const adapter = await adapterFor((req, res) => {
            let raw = ''
            req.on('data', (c) => { raw += c })
            req.on('end', () => {
                bodies.push(JSON.parse(raw) as Record<string, unknown>)
                res.setHeader('content-type', 'text/event-stream')
                res.end([event({ content: 'ok' }), 'data: [DONE]\n\n'].join(''))
            })
        })

        await adapter.stream({ ...params, reasoningBudget: 512 })
        await adapter.stream(params)

        expect(bodies[0]).toMatchObject({ thinking_budget_tokens: 512 })
        expect(bodies[1]).not.toHaveProperty('thinking_budget_tokens')
    })
})
