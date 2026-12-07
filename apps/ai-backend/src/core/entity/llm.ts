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

export interface CompletionParams {
    messages: LlmMessage[]
    maxTokens: number
    temperature: number
    tools?: ToolSpec[]
}

export type CompletionResult =
    | { kind: 'tool-calls', calls: ToolCall[] }
    | { kind: 'text', deltas: AsyncIterable<string> }
