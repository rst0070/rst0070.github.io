/// <reference types="node" />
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
        const result = await adapter.stream(params)
        expect(result.kind).toBe('text')
        if (result.kind === 'text') expect(await collect(result.deltas)).toBe('Hello')
    })

    it('drops preamble text when a tool call follows and tools were offered', async () => {
        const adapter = await adapterFor(sse(event({ content: 'Let me search' }) + toolEvent('{}') + 'data: [DONE]\n\n'))
        expect(await adapter.stream({ ...params, tools })).toEqual({ kind: 'tool-calls', calls: [{ id: 'c1', name: 'search', arguments: {} }] })
    })

    it('rejects an empty completion', async () => {
        const adapter = await adapterFor(sse('data: [DONE]\n\n'))
        await expect(adapter.stream(params)).rejects.toMatchObject({ code: 'unknown' })
    })

    it('raises from the deltas when the stream ends without a finish', async () => {
        const adapter = await adapterFor(sse(event({ content: 'cut' })))
        const result = await adapter.stream(params)
        if (result.kind !== 'text') throw new Error('expected text')
        await expect(collect(result.deltas)).rejects.toMatchObject({ code: 'unknown', message: 'Stream ended early' })
    })

    it('raises from the deltas on a malformed event', async () => {
        const adapter = await adapterFor(sse(event({ content: 'a' }) + 'data: {oops\n\n'))
        const result = await adapter.stream(params)
        if (result.kind !== 'text') throw new Error('expected text')
        await expect(collect(result.deltas)).rejects.toMatchObject({ code: 'unknown' })
    })

    it('cancels the response when the deltas are returned early', async () => {
        let closed!: () => void
        const connectionClosed = new Promise<void>((resolve) => { closed = resolve })
        const adapter = await adapterFor((_req, res) => {
            res.on('close', closed)
            res.write(event({ content: 'a' }))
        })
        const result = await adapter.stream(params)
        if (result.kind !== 'text') throw new Error('expected text')
        await result.deltas[Symbol.asyncIterator]().return?.()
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
        expect(bad).toEqual({ kind: 'tool-calls', calls: [{ id: 'c1', name: 'search', arguments: '{"q":' }] })
        expect(await adapter.stream(params)).toMatchObject({ calls: [{ arguments: {} }] })
        if (bad.kind !== 'tool-calls') return
        await adapter.stream({ ...params, messages: [user, { role: 'assistant', content: '', toolCalls: bad.calls }] })
        const sent = JSON.parse(bodies[2]) as { messages: { tool_calls?: { function: { arguments: string } }[] }[] }
        expect(() => JSON.parse(sent.messages[1].tool_calls![0].function.arguments)).not.toThrow()
    })
})
