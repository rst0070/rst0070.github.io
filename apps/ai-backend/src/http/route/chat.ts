import { ChatInput, Message } from '../../core/entity/chat'
import { ChatUsecase } from '../../core/usecase/chat'
import { acceptsEventStream, eventStreamResponse } from '../eventStream'
import { badRequest, isRecord, readJson } from '../request'
import { RateLimiter } from '../rateLimiter'
import { HttpError, json } from '../respond'

export interface ChatRouteDeps {
    readonly chatUsecase: Pick<ChatUsecase, 'start' | 'reply'>
    /** Keyed by client IP. */
    readonly chatRateLimiter: RateLimiter
    /** True once the catalog has loaded at least once. */
    isReady(): boolean
    /** Silence on an event stream, in ms, before a `: ping`. */
    readonly heartbeatMs: number
}

// Wire limits, checked before core runs, so parsing work stays bounded even if
// a client never trims its history. Content limits are core's (CHAT_POLICY).
export const MAX_BODY_BYTES = 512 * 1024
const MAX_MESSAGES = 50
const MAX_PAGE_LENGTH = 200

export async function handleChat(request: Request, deps: ChatRouteDeps): Promise<Response> {
    if (!deps.isReady()) throw new HttpError(503, 'not-ready')

    // Cloudflare sets CF-Connecting-IP on every request it forwards.
    const key = request.headers.get('CF-Connecting-IP') ?? 'unknown'
    const { success } = await deps.chatRateLimiter.limit({ key })
    if (!success) throw new HttpError(429, 'too-many-requests')

    const input = parseChatInput(await readJson(request, MAX_BODY_BYTES))
    if (acceptsEventStream(request)) {
        return eventStreamResponse((hooks) => deps.chatUsecase.start(input, hooks), { heartbeatMs: deps.heartbeatMs, signal: request.signal })
    }
    try {
        return json(await deps.chatUsecase.reply(input, { signal: request.signal }))
    } catch (error) {
        // The client went away: nobody reads the answer, and it is not a model failure.
        if (request.signal.aborted) return new Response(null, { status: 499 })
        throw error
    }
}

function parseChatInput(body: unknown): ChatInput {
    if (!isRecord(body)) throw badRequest('Body must be a JSON object')

    const { messages, scope = 'site', page } = body
    if (!Array.isArray(messages)) throw badRequest('`messages` must be an array')
    if (messages.length > MAX_MESSAGES) throw badRequest(`At most ${MAX_MESSAGES} messages`)
    if (!messages.every(isMessage)) {
        throw badRequest('Each message must be { role: "user" | "assistant", content: string }')
    }
    if (scope !== 'page' && scope !== 'site') throw badRequest('`scope` must be "page" or "site"')

    // The old `slug` field is not read: a stale client gets site scope.
    if (page === undefined) {
        if (scope === 'page') throw badRequest('`page` is required when `scope` is "page"')
        return { messages: messages.map(toMessage), scope }
    }
    if (typeof page !== 'string' || page === '' || page.length > MAX_PAGE_LENGTH) {
        throw badRequest('`page` must be a non-empty string')
    }
    return { messages: messages.map(toMessage), scope, page }
}

function isMessage(value: unknown): value is Message {
    return isRecord(value)
        && (value.role === 'user' || value.role === 'assistant')
        && typeof value.content === 'string'
}

/** Drops any extra fields a client sent. */
function toMessage(message: Message): Message {
    return { role: message.role, content: message.content }
}
