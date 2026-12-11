// Tunable policy values. Starting points, tuned during evaluation (#26).

export interface ChatPolicy {
    /** Messages kept for retrieval and the model, counting the new user message. */
    contextWindow: number
    /** Chunks retrieved per turn. */
    topK: number
    /** Characters per message, user or assistant. */
    maxMessageLength: number
    /** Characters in the text used to pre-search the catalog. */
    maxRetrievalQueryLength: number
    /** Estimated tokens of text in one catalog section, so a tool result cannot fill the context. */
    maxSectionTokens: number
    /** Rounds in which the model may call tools; the next call carries no tools. */
    maxToolRounds: number
    /** Tool calls run in one round; the rest get an error result. */
    maxToolCallsPerRound: number
    /** Estimated tokens of text in one tool result. */
    maxToolResultTokens: number
    /** Estimated tokens of a page placed in context in page scope; sections that do not fit are listed by heading. */
    maxPageContextTokens: number
}

export const CHAT_POLICY: ChatPolicy = {
    contextWindow: 6,
    topK: 5,
    // Assistant replies are sent back by the client, so this must stay above
    // what LLM_PRESETS.chat.maxTokens can produce.
    maxMessageLength: 8000,
    maxRetrievalQueryLength: 1000,
    maxSectionTokens: 500,
    maxToolRounds: 3,
    maxToolCallsPerRound: 3,
    maxToolResultTokens: 2000,
    maxPageContextTokens: 4000,
}

export interface LlmPreset {
    maxTokens: number
    temperature: number
    reasoningBudget: number
}

export const LLM_PRESETS = {
    // Reasoning counts against maxTokens. Uncapped, the model drafted whole
    // answers while reasoning and ran out before writing one, so reasoning gets
    // its own budget and the rest (about 1000 tokens) is left for the answer.
    // maxTokens stays low because the answer comes back as a message, which
    // CHAT_POLICY.maxMessageLength limits.
    chat: { maxTokens: 1536, temperature: 0.3, reasoningBudget: 512 },
} satisfies Record<string, LlmPreset>
