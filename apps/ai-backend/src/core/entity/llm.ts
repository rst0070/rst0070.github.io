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

export type CompletionResult =
    | { kind: 'tool-calls', calls: ToolCall[] }
    | { kind: 'text', deltas: AsyncIterable<string> }
