import { ChatInput, ChatReply, ChatReplyStream, Message } from '../entity/chat'
import { CancelSignal, LlmMessage, ToolName } from '../entity/llm'
import { ChatError } from '../error/chat'
import { ModelError } from '../error/model'
import { LlmPort } from '../port/llm'
import { ContentCatalog } from '../port/contentCatalog'
import { CHAT_POLICY, ChatPolicy, LLM_PRESETS, LlmPreset } from '../config'
import { CitationLog } from '../service/citationLog'
import { buildSystemPrompt } from '../service/prompt'
import { TOOLS, runTool } from '../service/tools'

export interface TurnOptions {
    /** Called once per tool call the model makes, as it happens. */
    onTool?: (tool: ToolName) => void
    /** Aborted when the client goes away: cancels the model call in flight. */
    signal?: CancelSignal
}

export class ChatUsecase {
    constructor(
        private readonly catalog: ContentCatalog,
        private readonly llm: LlmPort,
        private readonly options: {
            /** False when the model behind `llm` cannot call tools: it is neither offered them nor told of them. */
            tools: boolean
            /** Reply length, reasoning budget and temperature; LLM_PRESETS.chat when unset. */
            preset?: LlmPreset
        } = { tools: true },
    ) {}

    /** Everything that can refuse the turn rejects here, before any text; citations are final by then. */
    async start(input: ChatInput, turn: TurnOptions = {}): Promise<ChatReplyStream> {
        assertChattable(input.messages, CHAT_POLICY)
        const window = contextWindow(input.messages, CHAT_POLICY.contextWindow)

        const preSearch = this.catalog.search(retrievalQuery(window, CHAT_POLICY), { slug: input.slug, limit: CHAT_POLICY.topK })
        const citations = new CitationLog()
        citations.add(preSearch)
        const messages: LlmMessage[] = [
            { role: 'system', content: buildSystemPrompt(this.catalog.documents(), preSearch, (slug) => citations.number(slug), { slug: input.slug, tools: this.options.tools }) },
            ...window,
        ]

        for (let round = 0; ; round++) {
            const withTools = this.options.tools && round < CHAT_POLICY.maxToolRounds
            const result = await this.llm.stream({ messages, ...(this.options.preset ?? LLM_PRESETS.chat), ...(withTools ? { tools: TOOLS } : {}), ...(turn.signal ? { signal: turn.signal } : {}) })
            if (result.kind === 'text') return { citations: citations.list(), deltas: result.deltas }
            if (!withTools) throw new ModelError('unknown', 'The model called a tool when none were offered')

            messages.push({ role: 'assistant', content: '', toolCalls: result.calls })
            for (const [i, call] of result.calls.entries()) {
                let content = 'Error: too many tool calls this round'
                if (i < CHAT_POLICY.maxToolCallsPerRound) {
                    if (call.name === 'search' || call.name === 'read') turn.onTool?.(call.name)
                    content = runTool(call, this.catalog, citations, CHAT_POLICY)
                }
                messages.push({ role: 'tool', toolCallId: call.id, content })
            }
        }
    }

    /** The whole reply at once: `start`, with the text collected. */
    async reply(input: ChatInput, turn: TurnOptions = {}): Promise<ChatReply> {
        const { citations, deltas } = await this.start(input, turn)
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
