import { CompletionParams, CompletionResult, LlmMessage, ToolCall } from '../core/entity/llm'
import { ModelError } from '../core/error/model'
import { LlmPort } from '../core/port/llm'
import { sseData } from './sse'

/**
 * Chat Completions over llama-swap. With tools offered the stream is read to the
 * end: a tool call wins and drops preamble text, else the text is replayed in
 * one burst. Without tools text streams live. Every exit cancels the body.
 */
export class OpenAiCompatibleLlmAdapter implements LlmPort {
    private readonly baseUrl: string

    constructor(
        baseUrl: string,
        private readonly model: string,
        private readonly apiKey: string,
    ) {
        this.baseUrl = baseUrl.replace(/\/+$/, '')
    }

    async stream(params: CompletionParams): Promise<CompletionResult> {
        const body = await this.request(params)
        const events = sseData(body)
        const close = async () => {
            await events.return(undefined).catch(() => {})
            await body.cancel().catch(() => {})
        }
        const deltas = readDeltas(events)
        const pending = new Map<number, { id: string, name: string, args: string }>()
        let text = ''
        let handedOver = false // `live` owns the cleanup once it has the stream
        try {
            for (;;) {
                const next = await deltas.next()
                if (next.done) break
                for (const tc of next.value.toolCalls) {
                    const call = pending.get(tc.index) ?? { id: '', name: '', args: '' }
                    call.id = tc.id ?? call.id
                    call.name += tc.name ?? ''
                    call.args += tc.args ?? ''
                    pending.set(tc.index, call)
                }
                text += next.value.text
                if (!params.tools?.length && text !== '') {
                    handedOver = true
                    return { kind: 'text', deltas: live(text, deltas, close) }
                }
            }
        } catch (error) {
            throw toError(error)
        } finally {
            if (!handedOver) await close()
        }
        if (pending.size > 0) {
            const calls: ToolCall[] = [...pending.entries()]
                .sort(([a], [b]) => a - b)
                .map(([index, c]) => ({ id: c.id || `call_${index}`, name: c.name, arguments: parseArguments(c.args) }))
            return { kind: 'tool-calls', calls }
        }
        if (text === '') throw new ModelError('unknown', `Empty completion from ${this.model}`)
        return { kind: 'text', deltas: (async function* () { yield text })() }
    }

    private async request(params: CompletionParams): Promise<ReadableStream<Uint8Array>> {
        let response: Response
        try {
            response = await fetch(`${this.baseUrl}/v1/chat/completions`, {
                method: 'POST',
                // Core names the signal as a CancelSignal, which only an AbortSignal is on
                // this platform; anything else cannot be handed to `fetch`, so it is ignored.
                signal: params.signal instanceof AbortSignal ? params.signal : undefined,
                headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
                body: JSON.stringify({
                    model: this.model,
                    stream: true,
                    messages: params.messages.map(toOpenAiMessage),
                    max_tokens: params.maxTokens,
                    temperature: params.temperature,
                    // llama.cpp's per-request reasoning cap; servers without one ignore it.
                    ...(params.reasoningBudget !== undefined ? { thinking_budget_tokens: params.reasoningBudget } : {}),
                    ...(params.tools?.length ? {
                        tools: params.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })),
                    } : {}),
                }),
            })
        } catch (error) {
            throw new ModelError('unknown', `LLM request failed: ${String(error)}`, { cause: error })
        }
        if (!response.ok || !response.body) {
            await response.body?.cancel()
            throw new ModelError(response.status === 429 ? 'rate-limited' : 'unknown', `LLM answered ${response.status}`)
        }
        return response.body
    }
}

const toError = (error: unknown): ModelError =>
    error instanceof ModelError ? error : new ModelError('unknown', String(error), { cause: error })

/** Deltas of one stream; ends early (no `[DONE]` or finish reason) raise instead of looking finished. */
async function* readDeltas(events: AsyncGenerator<string>): AsyncGenerator<Delta> {
    let finished = false
    for (;;) {
        const { done, value } = await events.next()
        if (done) break
        if (value === '[DONE]') { finished = true; break }
        const delta = parseDelta(value)
        finished ||= delta.finished
        yield delta
    }
    if (!finished) throw new ModelError('unknown', 'Stream ended early')
}

/** `return()` cancels the response even if the iterable was never read. */
function live(first: string, deltas: AsyncGenerator<Delta>, close: () => Promise<void>): AsyncIterable<string> {
    const gen = (async function* () {
        try {
            yield first
            for (;;) {
                const next = await deltas.next()
                if (next.done) break
                if (next.value.text !== '') yield next.value.text
            }
        } catch (error) {
            throw toError(error)
        } finally {
            await close()
        }
    })()
    return {
        [Symbol.asyncIterator]: () => ({
            next: () => gen.next(),
            return: async () => { await close(); return gen.return(undefined) },
        }),
    }
}

interface Delta {
    text: string
    finished: boolean
    toolCalls: { index: number, id?: string, name?: string, args?: string }[]
}

/** Reasoning (`reasoning_content`) is not part of the answer and is dropped. */
function parseDelta(data: string): Delta {
    let event: { choices?: { finish_reason?: unknown, delta?: { content?: unknown, tool_calls?: unknown } }[] }
    try {
        event = JSON.parse(data)
    } catch {
        throw new ModelError('unknown', `Unexpected stream event: ${data.slice(0, 200)}`)
    }
    const choice = event?.choices?.[0]
    const delta = choice?.delta
    const calls = Array.isArray(delta?.tool_calls) ? delta.tool_calls as { index?: unknown, id?: string, function?: { name?: string, arguments?: string } }[] : []
    return {
        finished: typeof choice?.finish_reason === 'string',
        text: typeof delta?.content === 'string' ? delta.content : '',
        toolCalls: calls.map((c, i) => ({
            index: typeof c.index === 'number' ? c.index : i,
            id: c.id,
            name: c.function?.name,
            args: c.function?.arguments,
        })),
    }
}

/** Malformed JSON stays a string (sent back as a JSON string literal), so the usecase's argument check turns it into a tool error. */
function parseArguments(raw: string): unknown {
    if (raw.trim() === '') return {}
    try {
        return JSON.parse(raw)
    } catch {
        return raw
    }
}

function toOpenAiMessage(message: LlmMessage): Record<string, unknown> {
    if (message.role === 'tool') return { role: 'tool', tool_call_id: message.toolCallId, content: message.content }
    if (message.role === 'assistant' && message.toolCalls?.length) {
        return {
            role: 'assistant',
            content: message.content,
            tool_calls: message.toolCalls.map((c) => ({
                id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments) },
            })),
        }
    }
    return { role: message.role, content: message.content }
}
