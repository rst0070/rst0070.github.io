import { CompletionParams, CompletionResult } from '../entity/llm'

export interface LlmPort {
    /** Resolves once the model has accepted the call (a refusal rejects here): tool calls, or the answer's text as it streams. */
    stream(params: CompletionParams): Promise<CompletionResult>
}
