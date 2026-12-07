import { CompletionParams, CompletionResult, LlmMessage, ToolCall } from '../core/entity/llm'
import { ModelError } from '../core/error/model'
import { LlmPort } from '../core/port/llm'
import { sseData } from './sse'

/** Chat Completions over an OpenAI-compatible server (llama-swap). Streams; decides tool calls vs text from the first deltas. */
export class OpenAiCompatibleLlmAdapter implements LlmPort {
    constructor(
        private readonly baseUrl: string,
        private readonly model: string,
        private readonly apiKey: string,
    ) {}

    async stream(params: CompletionParams): Promise<CompletionResult> {
        const body = await this.request(params)
        const events = sseData(body)[Symbol.asyncIterator]()
        const pending = new Map<number, { id: string, name: string, args: string }>()
        try {
            for (;;) {
                const { done, value } = await events.next()
                if (done || value === '[DONE]') break
                const delta = parseDelta(value)
                for (const tc of delta.toolCalls) {
                    const call = pending.get(tc.index) ?? { id: '', name: '', args: '' }
                    call.id = tc.id ?? call.id
                    call.name += tc.name ?? ''
                    call.args += tc.args ?? ''
                    pending.set(tc.index, call)
                }
                if (delta.text !== '' && pending.size === 0) {
                    return { kind: 'text', deltas: rest(delta.text, events) }
                }
            }
        } catch (error) {
            throw error instanceof ModelError ? error : new ModelError('unknown', String(error), { cause: error })
        }
        if (pending.size === 0) throw new ModelError('unknown', `Empty completion from ${this.model}`)
        const calls: ToolCall[] = [...pending.entries()]
            .sort(([a], [b]) => a - b)
            .map(([index, c]) => ({ id: c.id || `call_${index}`, name: c.name, arguments: parseArguments(c.args) }))
        return { kind: 'tool-calls', calls }
    }

    private async request(params: CompletionParams): Promise<ReadableStream<Uint8Array>> {
        let response: Response
        try {
            response = await fetch(`${this.baseUrl}/v1/chat/completions`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
                body: JSON.stringify({
                    model: this.model,
                    stream: true,
                    messages: params.messages.map(toOpenAiMessage),
                    max_tokens: params.maxTokens,
                    temperature: params.temperature,
                    ...(params.tools?.length ? {
                        tools: params.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })),
                    } : {}),
                }),
            })
        } catch (error) {
            throw new ModelError('unknown', `LLM request failed: ${String(error)}`, { cause: error })
        }
        if (response.status === 429) {
            await response.body?.cancel()
            throw new ModelError('rate-limited', 'LLM answered 429')
        }
        if (!response.ok || !response.body) {
            await response.body?.cancel()
            throw new ModelError('unknown', `LLM answered ${response.status}`)
        }
        return response.body
    }
}

async function* rest(first: string, events: AsyncIterator<string>): AsyncGenerator<string> {
    try {
        yield first
        for (;;) {
            const { done, value } = await events.next()
            if (done || value === '[DONE]') break
            const { text } = parseDelta(value)
            if (text !== '') yield text
        }
    } catch (error) {
        throw error instanceof ModelError ? error : new ModelError('unknown', String(error), { cause: error })
    } finally {
        await events.return?.()
    }
}

interface Delta {
    text: string
    toolCalls: { index: number, id?: string, name?: string, args?: string }[]
}

/** Reasoning (`reasoning_content`) is not part of the answer and is dropped. */
function parseDelta(data: string): Delta {
    let event: { choices?: { delta?: { content?: unknown, tool_calls?: unknown } }[] }
    try {
        event = JSON.parse(data)
    } catch {
        throw new ModelError('unknown', `Unexpected stream event: ${data.slice(0, 200)}`)
    }
    const delta = event?.choices?.[0]?.delta
    const calls = Array.isArray(delta?.tool_calls) ? delta.tool_calls as { index?: unknown, id?: string, function?: { name?: string, arguments?: string } }[] : []
    return {
        text: typeof delta?.content === 'string' ? delta.content : '',
        toolCalls: calls.map((c, i) => ({
            index: typeof c.index === 'number' ? c.index : i,
            id: c.id,
            name: c.function?.name,
            args: c.function?.arguments,
        })),
    }
}

/** Malformed JSON stays a string, so the usecase's argument check turns it into a tool error. */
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
                id: c.id,
                type: 'function',
                function: { name: c.name, arguments: typeof c.arguments === 'string' ? c.arguments : JSON.stringify(c.arguments) },
            })),
        }
    }
    return { role: message.role, content: message.content }
}
