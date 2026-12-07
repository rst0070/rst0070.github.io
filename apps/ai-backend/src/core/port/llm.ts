import { CompletionParams, CompletionResult } from '../entity/llm'

export interface LlmPort {
    /**
     * Starts a completion. Resolves once the model has accepted the call, so
     * a refused call (quota, rate limit) rejects here, before any text. The
     * model either asks for tool calls or answers; the answer's text is
     * yielded as it is generated.
     */
    stream(params: CompletionParams): Promise<CompletionResult>
}
