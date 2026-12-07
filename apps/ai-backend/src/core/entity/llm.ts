export interface ToolCall {
    id: string
    name: string
    arguments: unknown
}

/** A function the model may call; `parameters` is a JSON Schema. */
export interface ToolSpec {
    name: string
    description: string
    parameters: object
}

export type LlmMessage =
    | { role: 'system' | 'user', content: string }
    | { role: 'assistant', content: string, toolCalls?: ToolCall[] }
    | { role: 'tool', toolCallId: string, content: string }

export interface CompletionParams {
    messages: LlmMessage[]
    maxTokens: number
    temperature: number
    /** Absent: the model must answer in text. */
    tools?: ToolSpec[]
}

export type CompletionResult =
    | { kind: 'tool-calls', calls: ToolCall[] }
    | { kind: 'text', deltas: AsyncIterable<string> }
