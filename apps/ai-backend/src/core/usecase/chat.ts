import { ChatInput, ChatReply, ChatReplyStream, Message } from '../entity/chat'
import { LlmMessage } from '../entity/llm'
import { ChatError } from '../error/chat'
import { ModelError } from '../error/model'
import { LlmPort } from '../port/llm'
import { ContentCatalog } from '../port/contentCatalog'
import { CHAT_POLICY, ChatPolicy, LLM_PRESETS } from '../config'
import { CitationLog } from '../service/citation'
import { buildSystemPrompt } from '../service/prompt'
import { TOOLS, ToolName, runTool } from '../service/tools'

export interface TurnOptions {
    /** Called once per tool call the model makes, as it happens. */
    onTool?: (tool: ToolName) => void
}

export class ChatUsecase {
    constructor(
        private readonly catalog: ContentCatalog,
        private readonly llm: LlmPort,
    ) {}

    /**
     * Validates, pre-searches, lets the model use tools for at most
     * `maxToolRounds` rounds, then starts the answer. Everything that can
     * refuse the turn rejects here, before any text. Only the final call's
     * text is streamed, and the citations are complete by then.
     */
    async start(input: ChatInput, options: TurnOptions = {}): Promise<ChatReplyStream> {
        assertChattable(input.messages, CHAT_POLICY)
        const window = contextWindow(input.messages, CHAT_POLICY.contextWindow)

        const preSearch = this.catalog.search(retrievalQuery(window, CHAT_POLICY), { slug: input.slug, limit: CHAT_POLICY.topK })
        const citations = new CitationLog()
        citations.add(preSearch)
        const messages: LlmMessage[] = [
            { role: 'system', content: buildSystemPrompt(this.catalog.documents(), preSearch, { slug: input.slug }) },
            ...window,
        ]

        for (let round = 0; ; round++) {
            const withTools = round < CHAT_POLICY.maxToolRounds
            const result = await this.llm.stream({ messages, ...LLM_PRESETS.chat, ...(withTools ? { tools: TOOLS } : {}) })
            if (result.kind === 'text') return { citations: citations.list(), deltas: result.deltas }
            if (!withTools) throw new ModelError('unknown', 'The model called a tool when none were offered')

            messages.push({ role: 'assistant', content: '', toolCalls: result.calls })
            for (const call of result.calls) {
                if (call.name === 'search' || call.name === 'read') options.onTool?.(call.name)
                const outcome = runTool(call, this.catalog, CHAT_POLICY.topK)
                citations.add(outcome.sections)
                messages.push({ role: 'tool', toolCallId: call.id, content: outcome.content })
            }
        }
    }

    /** The whole reply at once: `start`, with the text collected. */
    async reply(input: ChatInput, options: TurnOptions = {}): Promise<ChatReply> {
        const { citations, deltas } = await this.start(input, options)
        let content = ''
        for await (const delta of deltas) content += delta
        return { message: { role: 'assistant', content: content.trim() }, citations }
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
