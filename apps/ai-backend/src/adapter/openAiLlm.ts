import { CompletionParams, CompletionResult } from '../core/entity/llm'
import { LlmPort } from '../core/port/llm'

export class OpenAiCompatibleLlmAdapter implements LlmPort {
    constructor(
        private readonly baseUrl: string,
        private readonly model: string,
        private readonly apiKey: string,
    ) {}

    async stream(params: CompletionParams): Promise<CompletionResult> {
        void [this.baseUrl, this.model, this.apiKey, params]
        return { kind: 'text', deltas: (async function* () {})() }
    }
}
