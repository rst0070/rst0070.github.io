import { CompletionParams, CompletionResult } from '../entity/llm'

export interface LlmPort {
    /** Resolves once the model has accepted the call (a refusal rejects here); the round's text then streams, and its tool calls follow. */
    stream(params: CompletionParams): Promise<CompletionResult>
}
