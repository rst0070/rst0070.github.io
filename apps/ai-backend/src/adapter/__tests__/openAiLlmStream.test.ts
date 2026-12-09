import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http'
import { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { OpenAiCompatibleLlmAdapter } from '../openAiLlm'

const user = { role: 'user' as const, content: 'hi' }
const params = { messages: [user], maxTokens: 100, temperature: 0.3 }
const tools = [{ name: 'search', description: 'd', parameters: {} }]
const event = (delta: Record<string, unknown>, finish: string | null = null) =>
    `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`
const toolEvent = (args: string) => event({ tool_calls: [{ index: 0, id: 'c1', function: { name: 'search', arguments: args } }] })

let server: Server | undefined

async function adapterFor(handler: (req: IncomingMessage, res: ServerResponse) => void) {
    server = createServer(handler)
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    return new OpenAiCompatibleLlmAdapter(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, 'm', 'k')
}
const sse = (text: string) => (_req: IncomingMessage, res: ServerResponse) => { res.end(text) }

async function collect(deltas: AsyncIterable<string>): Promise<string> {
    let out = ''
    for await (const d of deltas) out += d
    return out
}

afterEach(async () => {
    server?.closeAllConnections()
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
    server = undefined
})

describe('OpenAI-compatible LLM adapter, other paths', () => {
    it('streams text without reasoning', async () => {
        const adapter = await adapterFor(sse(
            event({ reasoning_content: 'hmm' }) + event({ content: 'Hel' }) + event({ content: 'lo' }, 'stop') + 'data: [DONE]\n\n'))
        expect(await collect((await adapter.stream(params)).text)).toBe('Hello')
    })

    it('streams the text before a tool call, then gives the call, and drops text after it', async () => {
        const adapter = await adapterFor(sse(event({ content: 'Let me ' }) + event({ content: 'search' }) + toolEvent('{}') + event({ content: 'after' }) + 'data: [DONE]\n\n'))
        const result = await adapter.stream({ ...params, tools })
        expect(await collect(result.text)).toBe('Let me search')
        expect(await result.toolCalls()).toEqual([{ id: 'c1', name: 'search', arguments: {} }])
    })

    it('gives no tool calls for a plain answer, and raises from them for a round with neither text nor calls', async () => {
        const answered = await (await adapterFor(sse(event({ content: 'hi' }) + 'data: [DONE]\n\n'))).stream(params)
        expect(await collect(answered.text)).toBe('hi')
        expect(await answered.toolCalls()).toEqual([])
        await new Promise<void>((resolve) => server!.close(() => resolve()))

        const empty = await (await adapterFor(sse('data: [DONE]\n\n'))).stream(params)
        expect(await collect(empty.text)).toBe('')
        await expect(empty.toolCalls()).rejects.toMatchObject({ code: 'unknown' })
    })

    it('raises from the deltas when the stream ends without a finish', async () => {
        const adapter = await adapterFor(sse(event({ content: 'cut' })))
        await expect(collect((await adapter.stream(params)).text)).rejects.toMatchObject({ message: 'Stream ended early' })
    })

    it('raises from the deltas on a malformed event', async () => {
        const adapter = await adapterFor(sse(event({ content: 'a' }) + 'data: {oops\n\n'))
        await expect(collect((await adapter.stream(params)).text)).rejects.toMatchObject({ code: 'unknown' })
    })

    it('cancels the response when the deltas are returned early', async () => {
        let closed!: () => void
        const connectionClosed = new Promise<void>((resolve) => { closed = resolve })
        const adapter = await adapterFor((_req, res) => {
            res.on('close', closed)
            res.write(event({ content: 'a' }))
        })
        await (await adapter.stream(params)).text[Symbol.asyncIterator]().return?.()
        await connectionClosed
    })

    it('keeps malformed arguments as a string, empty as {}, and sends valid JSON back', async () => {
        const bodies: string[] = []
        const adapter = await adapterFor((req, res) => {
            let raw = ''
            req.on('data', (c) => { raw += c })
            req.on('end', () => {
                bodies.push(raw)
                res.end(toolEvent(bodies.length === 1 ? '{"q":' : '') + 'data: [DONE]\n\n')
            })
        })
        const bad = await adapter.stream(params)
        const badCalls = await bad.toolCalls()
        expect(badCalls).toEqual([{ id: 'c1', name: 'search', arguments: '{"q":' }])
        expect(await (await adapter.stream(params)).toolCalls()).toMatchObject([{ arguments: {} }])
        await adapter.stream({ ...params, messages: [user, { role: 'assistant', content: '', toolCalls: badCalls }] })
        const sent = JSON.parse(bodies[2]) as { messages: { tool_calls?: { function: { arguments: string } }[] }[] }
        expect(() => JSON.parse(sent.messages[1].tool_calls![0].function.arguments)).not.toThrow()
    })
})
