import { ChatInput, ChatReply, ChatReplyStream, Message } from '../entity/chat'
import { CancelSignal, LlmMessage, ToolName } from '../entity/llm'
import { ChatError } from '../error/chat'
import { ModelError } from '../error/model'
import { LlmPort } from '../port/llm'
import { ContentCatalog } from '../port/contentCatalog'
import { CHAT_POLICY, ChatPolicy, LLM_PRESETS, LlmPreset } from '../config'
import { CitationLog } from '../service/citationLog'
import { buildSystemPrompt } from '../service/prompt'
import { stripCitationMarkers } from '../service/citationMarkers'
import { TOOLS, fitSections, runTool } from '../service/tools'
import { Section } from '../entity/content'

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

    /** Everything that can refuse the first call rejects here, before any text. The rest of the turn runs as `deltas` is read. */
    async start(input: ChatInput, turn: TurnOptions = {}): Promise<ChatReplyStream> {
        assertChattable(input.messages, CHAT_POLICY)
        const window = contextWindow(input.messages, CHAT_POLICY.contextWindow)
            .map((message) => message.role === 'assistant' ? { ...message, content: stripCitationMarkers(message.content) } : message)

        const pinned = input.scope === 'page' ? input.page : undefined
        const citations = new CitationLog()
        let documents = this.catalog.documents()
        let sections: Section[]
        let notShown: string[] = []
        if (input.scope === 'page') {
            const page = documents.find((doc) => doc.slug === input.page)
            if (page === undefined) throw new ChatError('no-source')
            documents = [page]
            const fit = fitSections(this.catalog.read(page.slug), CHAT_POLICY.maxPageContextTokens)
            sections = fit.shown
            notShown = fit.cut
        } else {
            sections = this.catalog.search(retrievalQuery(window, CHAT_POLICY), { limit: CHAT_POLICY.topK })
        }
        citations.add(sections)
        const messages: LlmMessage[] = [
            { role: 'system', content: buildSystemPrompt(documents, sections, (slug) => citations.number(slug), { scope: input.scope, page: input.page, tools: this.options.tools, notShown }) },
            ...window,
        ]

        const first = await this.callModel(messages, 0, turn)
        return { get citations() { return citations.list() }, deltas: this.rounds(messages, citations, first, turn, pinned) }
    }

    private callModel(messages: LlmMessage[], round: number, turn: TurnOptions) {
        const withTools = this.options.tools && round < CHAT_POLICY.maxToolRounds
        return this.llm.stream({ messages, ...(this.options.preset ?? LLM_PRESETS.chat), ...(withTools ? { tools: TOOLS } : {}), ...(turn.signal ? { signal: turn.signal } : {}) })
            .then((result) => ({ result, withTools }))
    }

    /** The text of every round, with `\n\n` between rounds that wrote text; a round's tool calls run after its text. */
    private async *rounds(messages: LlmMessage[], citations: CitationLog, first: Awaited<ReturnType<ChatUsecase['callModel']>>, turn: TurnOptions, pinnedPage?: string): AsyncGenerator<string> {
        let wrote = false
        for (let round = 0; ; round++) {
            const { result, withTools } = round === 0 ? first : await this.callModel(messages, round, turn)
            let roundText = ''
            for await (const piece of result.text) {
                if (piece === '') continue
                if (roundText === '' && wrote) yield '\n\n'
                roundText += piece
                wrote = true
                yield piece
            }
            const calls = await result.toolCalls()
            if (calls.length === 0) return
            if (!withTools) {
                if (roundText !== '') return // the answer wins over a tool call nobody offered
                throw new ModelError('unknown', 'The model called a tool when none were offered')
            }

            messages.push({ role: 'assistant', content: roundText, toolCalls: calls })
            for (const [i, call] of calls.entries()) {
                let content = 'Error: too many tool calls this round'
                if (i < CHAT_POLICY.maxToolCallsPerRound) {
                    if (call.name === 'search' || call.name === 'read') turn.onTool?.(call.name)
                    content = runTool(call, this.catalog, citations, CHAT_POLICY, pinnedPage)
                }
                messages.push({ role: 'tool', toolCallId: call.id, content })
            }
        }
    }

    /** The whole reply at once: `start`, with the text collected. */
    async reply(input: ChatInput, turn: TurnOptions = {}): Promise<ChatReply> {
        const stream = await this.start(input, turn)
        let content = ''
        for await (const delta of stream.deltas) content += delta
        return { message: { role: 'assistant', content: content.trim() }, citations: stream.citations }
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
 * Text used to pre-search the catalog: the window's user messages, newest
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
