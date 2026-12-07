// Tunable policy values. Starting points, tuned during evaluation (#26).

export interface ChatPolicy {
    /** Messages kept for retrieval and the model, counting the new user message. */
    contextWindow: number
    /** Chunks retrieved per turn. */
    topK: number
    /** Characters per message, user or assistant. */
    maxMessageLength: number
    /** Characters in the text embedded for retrieval. */
    maxRetrievalQueryLength: number
    /** Estimated tokens of text in one catalog section, so a tool result cannot fill the context. */
    maxSectionTokens: number
    /** Rounds in which the model may call tools; the next call carries no tools. */
    maxToolRounds: number
    /** Tool calls run in one round; the rest get an error result. */
    maxToolCallsPerRound: number
    /** Estimated tokens of text in one tool result. */
    maxToolResultTokens: number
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
}

export interface LlmPreset {
    maxTokens: number
    temperature: number
}

export const LLM_PRESETS = {
    // Reasoning models count reasoning tokens against maxTokens, so leave room
    // beyond the visible answer.
    chat: { maxTokens: 1536, temperature: 0.3 },
} satisfies Record<string, LlmPreset>
