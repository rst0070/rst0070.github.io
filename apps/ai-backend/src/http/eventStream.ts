import { ChatReplyStream } from '../core/entity/chat'
import { ToolName } from '../core/entity/llm'
import { describeError, errorResponse } from './respond'

/** Nothing written for this long and the stream writes a `: ping` comment. */
export const HEARTBEAT_SECONDS = 15

export interface TurnHooks {
    /** Writes a `status` event. */
    onTool: (tool: ToolName) => void
    /** Aborted when the client goes away. */
    signal: AbortSignal
}

/**
 * A chat reply as server-sent events, in this order:
 *
 *     event: status      data: { "tool": "search" | "read" }   once per tool call
 *     event: citations   data: { "citations": Citation[] }     the full list, before a delta
 *                                                               when it is new since the last one
 *     event: delta       data: { "text": string }              repeated
 *     event: done        data: {}
 *
 * `status`, `citations` and `delta` interleave as the turn runs: a tool call
 * mid-reply adds a `status`, and a `citations` event if it grew the list.
 *
 * and a `: ping` comment whenever nothing has been written for `heartbeatMs`.
 * If generation fails after the response has started, `event: error` with
 * `{ "error": code }` takes the place of `done`.
 *
 * The response is committed with its first write: a ping, a status, the
 * citations or a delta. A turn refused before that (a bad request, a model refusing the
 * call) is still an ordinary JSON error. A client that disconnects, or
 * cancels the body, aborts `signal` and stops generation.
 */
export function eventStreamResponse(
    start: (hooks: TurnHooks) => Promise<ChatReplyStream>,
    options: { heartbeatMs: number, signal: AbortSignal },
): Promise<Response> {
    const abort = new AbortController()
    let controller!: ReadableStreamDefaultController<Uint8Array>
    let resolveResponse!: (response: Response) => void
    const response = new Promise<Response>((resolve) => { resolveResponse = resolve })
    let deltas: AsyncIterator<string> | undefined
    let committed = false
    let closed = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const body = new ReadableStream<Uint8Array>({
        start(c) { controller = c },
        cancel() { stop() },
    })

    function stop(): void {
        closed = true
        clearTimeout(timer)
        abort.abort()
        void deltas?.return?.().catch(() => {})
    }
    function write(chunk: Uint8Array): void {
        if (closed) return
        if (!committed) {
            committed = true
            resolveResponse(new Response(body, {
                headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' },
            }))
        }
        controller.enqueue(chunk)
        arm()
    }
    function arm(): void {
        clearTimeout(timer)
        timer = setTimeout(() => write(PING), options.heartbeatMs)
    }
    function finish(): void {
        if (closed) return
        closed = true
        clearTimeout(timer)
        controller.close()
    }

    if (options.signal.aborted) stop()
    options.signal.addEventListener('abort', stop, { once: true })
    arm()

    // `run` handles its own failures; this is the last line of defence, because
    // an unhandled rejection ends the process and every other visitor's stream.
    run().catch((error: unknown) => {
        console.error(error)
        if (closed) return
        if (committed) {
            write(encodeEvent('error', { error: describeError(error).code }))
            finish()
        } else {
            closed = true
            clearTimeout(timer)
            resolveResponse(errorResponse(error))
        }
    })
    return response

    async function run(): Promise<void> {
        let reply: ChatReplyStream
        try {
            reply = await start({ onTool: (tool) => write(encodeEvent('status', { tool })), signal: abort.signal })
        } catch (error) {
            if (closed) return
            if (committed) {
                write(encodeEvent('error', { error: describeError(error).code }))
                finish()
            } else {
                closed = true
                clearTimeout(timer)
                resolveResponse(errorResponse(error))
            }
            return
        }
        let reported = -1 // the citation list only grows, so its length says whether it is new
        try {
            deltas = reply.deltas[Symbol.asyncIterator]()
            for (;;) {
                if (closed) {
                    await deltas.return?.().catch(() => {})
                    return
                }
                const next = await deltas.next()
                if (next.done) break
                const citations = reply.citations
                if (citations.length !== reported) {
                    reported = citations.length
                    write(encodeEvent('citations', { citations }))
                }
                write(encodeEvent('delta', { text: next.value }))
            }
            write(encodeEvent('done', {}))
        } catch (error) {
            if (closed) return
            write(encodeEvent('error', { error: describeError(error).code }))
        }
        finish()
    }
}

export function acceptsEventStream(request: Request): boolean {
    return (request.headers.get('Accept') ?? '').includes('text/event-stream')
}

const encoder = new TextEncoder()
const PING = encoder.encode(': ping\n\n')

function encodeEvent(name: string, data: unknown): Uint8Array {
    return encoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)
}
