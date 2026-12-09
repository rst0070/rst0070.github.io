export interface ToolCall {
    id: string
    name: string
    arguments: unknown
}

export interface ToolSpec {
    name: string
    description: string
    parameters: object
}

export type ToolName = 'search' | 'read'

export type LlmMessage =
    | { role: 'system' | 'user', content: string }
    | { role: 'assistant', content: string, toolCalls?: ToolCall[] }
    | { role: 'tool', toolCallId: string, content: string }

/**
 * What core needs of an `AbortSignal`, which core cannot name (ECMAScript
 * only, rule 2). A platform AbortSignal satisfies it.
 */
export interface CancelSignal {
    readonly aborted: boolean
}

export interface CompletionParams {
    messages: LlmMessage[]
    maxTokens: number
    temperature: number
    /** Most tokens the model may spend reasoning before it answers; counted within maxTokens. Unset: no cap. */
    reasoningBudget?: number
    tools?: ToolSpec[]
    /** Aborting cancels the call, even while the model is still loading. */
    signal?: CancelSignal
}

/**
 * One round of the model's output: the answer text as it streams (possibly
 * empty), then the tool calls it ended with (possibly none).
 */
export interface CompletionResult {
    /** Reasoning is never part of it, and neither is anything after the first tool call piece. */
    text: AsyncIterable<string>
    /** Once the text has ended: the round's tool calls, empty when there are none. Raises on a broken stream, or a round with neither text nor calls. */
    toolCalls(): Promise<ToolCall[]>
}
