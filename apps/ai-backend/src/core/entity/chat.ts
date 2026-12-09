// A chat as the client holds it. The client never sends a system message: the
// system prompt is built on the server every turn (see service/prompt.ts).

export interface Message {
    role: 'user' | 'assistant'
    content: string
}

export const CHAT_SCOPES = ['page', 'site'] as const
export type ChatScope = typeof CHAT_SCOPES[number]

export function isChatScope(value: unknown): value is ChatScope {
    return CHAT_SCOPES.some((scope) => scope === value)
}

export interface ChatInput {
    messages: Message[]
    /** 'page' answers only from `page`; 'site' answers from the whole site. */
    scope: ChatScope
    /** The page the reader is on. Required when scope is 'page'. */
    page?: string
}

export interface Citation {
    slug: string
    title: string
    url: string
}

export interface ChatReply {
    message: Message & { role: 'assistant' }
    /** In source order: citation n is source [n + 1] in the system prompt. */
    citations: Citation[]
}

/**
 * A reply being generated. `deltas` yields the assistant message's text, every
 * round's, piece by piece; tool calls run while it is read. `citations` is the
 * list so far: the sources known before any text, then growing (append-only)
 * as tools run, so read it again before each delta.
 */
export interface ChatReplyStream {
    readonly citations: Citation[]
    deltas: AsyncIterable<string>
}
