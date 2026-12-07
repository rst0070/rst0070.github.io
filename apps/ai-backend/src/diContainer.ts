import { OpenAiCompatibleLlmAdapter } from './adapter/openAiLlm'
import { LLM_PRESETS } from './core/config'
import { ContentCatalog } from './core/port/contentCatalog'
import { ChatUsecase } from './core/usecase/chat'
import { CorsDeps } from './http/cors'
import { RateLimiter } from './http/rateLimiter'
import { ChatRouteDeps } from './http/route/chat'
import { HealthRouteDeps } from './http/route/health'

/** What `server.ts` hands in: process-wide state and settings read from the environment. */
export interface Bindings {
    /** Loaded and refreshed by `server.ts`; shared by every request. */
    catalog: ContentCatalog
    /** Shared by every request, so the counts survive them. */
    chatRateLimiter: RateLimiter
    allowedOrigins: string[]
    /** maxTokens and reasoningBudget override LLM_PRESETS.chat. */
    llm: { baseUrl: string, model: string, apiKey: string, maxTokens: number, reasoningBudget: number }
    heartbeatMs: number
}

/**
 * The only module that names concrete adapters. Built per request; the
 * catalog and the rate limiter are the process-wide state it is handed.
 */
export class DiContainer implements ChatRouteDeps, HealthRouteDeps, CorsDeps {
    readonly chatUsecase: ChatUsecase
    readonly chatRateLimiter: RateLimiter
    readonly allowedOrigins: readonly string[]
    readonly heartbeatMs: number
    private readonly catalog: ContentCatalog

    constructor(bindings: Bindings) {
        const llm = new OpenAiCompatibleLlmAdapter(bindings.llm.baseUrl, bindings.llm.model, bindings.llm.apiKey)
        this.catalog = bindings.catalog
        this.chatUsecase = new ChatUsecase(bindings.catalog, llm, {
            tools: true,
            preset: { ...LLM_PRESETS.chat, maxTokens: bindings.llm.maxTokens, reasoningBudget: bindings.llm.reasoningBudget },
        })
        this.chatRateLimiter = bindings.chatRateLimiter
        this.allowedOrigins = bindings.allowedOrigins
        this.heartbeatMs = bindings.heartbeatMs
    }

    isReady(): boolean {
        return this.catalog.isReady()
    }
}
