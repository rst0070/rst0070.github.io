import { ChatInput, ChatReply, ChatReplyStream, Message } from '../entity/chat'
import { ChatError } from '../error/chat'
import { LlmPort } from '../port/llm'
import { ContentCatalog } from '../port/contentCatalog'
import { ChatPolicy } from '../config'

export interface TurnOptions {
    /** Called once per tool call the model makes. */
    onTool?: (tool: 'search' | 'read') => void
}

export class ChatUsecase {
    constructor(
        private readonly catalog: ContentCatalog,
        private readonly llm: LlmPort,
    ) {}

    async start(_input: ChatInput, _options: TurnOptions = {}): Promise<ChatReplyStream> {
        void this.catalog
        void this.llm
        return { citations: [], deltas: (async function* () {})() }
    }

    async reply(input: ChatInput, options: TurnOptions = {}): Promise<ChatReply> {
        const { citations } = await this.start(input, options)
        return { message: { role: 'assistant', content: '' }, citations }
    }
}

/** Throws ChatError unless the conversation ends with a non-blank user question and every message fits. */
export function assertChattable(messages: Message[], policy: Pick<ChatPolicy, 'maxMessageLength'>): void {
    const last = messages.at(-1)
    if (last === undefined) throw new ChatError('empty')
    if (last.role !== 'user') throw new ChatError('last-not-user')
    if (last.content.trim() === '') throw new ChatError('empty')
    if (messages.some((message) => message.content.length > policy.maxMessageLength)) {
        throw new ChatError('message-too-long')
    }
}

/**
 * The last `size` messages, starting at a user message: assistant messages
 * left at the front by the cut are dropped, so the window can be shorter.
 */
export function contextWindow(messages: Message[], size: number): Message[] {
    const window = messages.slice(-size)
    const firstUser = window.findIndex((message) => message.role === 'user')
    return firstUser === -1 ? [] : window.slice(firstUser)
}

/**
 * Text embedded to retrieve sources: the window's user messages, newest
 * first, so truncation drops the oldest text and never the current question.
 * Assistant messages are left out: they are long, model-written, and pull
 * retrieval back to the previous sources.
 */
export function retrievalQuery(window: Message[], policy: Pick<ChatPolicy, 'maxRetrievalQueryLength'>): string {
    return window
        .filter((message) => message.role === 'user')
        .map((message) => message.content.trim())
        .filter((content) => content !== '')
        .reverse()
        .join('\n')
        .slice(0, policy.maxRetrievalQueryLength)
}
