import { LLM_PRESETS } from './core/config'

export interface RuntimeConfig {
    port: number
    allowedOrigins: string[]
    llm: { baseUrl: string, model: string, apiKey: string, maxTokens: number, reasoningBudget: number }
    contentUrl: string
    contentRefreshSeconds: number
}

/** Reads the environment into settings, or throws listing everything wrong with it. */
export function loadRuntimeConfig(env: Record<string, string | undefined>): RuntimeConfig {
    const problems: string[] = []
    const text = (name: string, fallback?: string): string => {
        const value = env[name]?.trim()
        if (value) return value
        if (fallback === undefined) problems.push(`${name} is required`)
        return fallback ?? ''
    }
    const whole = (name: string, fallback: number, min: number): number => {
        const raw = env[name]?.trim()
        if (!raw) return fallback
        const value = Number(raw)
        if (!Number.isInteger(value) || value < min) problems.push(`${name} must be an integer of at least ${min}`)
        return value
    }

    /** An http(s) URL without trailing slashes and without the `/v1` the adapter adds. */
    const baseUrl = (name: string): string => {
        const raw = text(name)
        if (raw === '') return raw
        let url: URL
        try {
            url = new URL(raw)
        } catch {
            problems.push(`${name} must be an http(s) URL`)
            return raw
        }
        if (url.protocol !== 'http:' && url.protocol !== 'https:') problems.push(`${name} must be an http(s) URL`)
        const trimmed = raw.replace(/\/+$/, '')
        if (/\/v1$/.test(trimmed)) problems.push(`${name} must not end in /v1: the adapter adds it`)
        return trimmed
    }

    const config: RuntimeConfig = {
        port: whole('PORT', 8080, 0),
        allowedOrigins: text('ALLOWED_ORIGINS', 'https://rst0070.github.io').split(',').map((origin) => origin.trim()).filter((origin) => origin !== ''),
        llm: {
            baseUrl: baseUrl('LLM_BASE_URL'),
            model: text('LLM_MODEL', 'gemma-4-26b-a4b-qat-gguf'),
            apiKey: text('LLM_API_KEY'),
            maxTokens: whole('LLM_MAX_TOKENS', LLM_PRESETS.chat.maxTokens, 1),
            reasoningBudget: whole('LLM_REASONING_BUDGET', LLM_PRESETS.chat.reasoningBudget, 0),
        },
        contentUrl: text('CONTENT_URL', 'https://rst0070.github.io/ai/content.json'),
        contentRefreshSeconds: whole('CONTENT_REFRESH_SECONDS', 300, 1),
    }
    if (config.llm.reasoningBudget >= config.llm.maxTokens) problems.push('LLM_REASONING_BUDGET must be below LLM_MAX_TOKENS: reasoning counts within it')
    if (problems.length > 0) throw new Error(`Invalid configuration: ${problems.join('; ')}`)
    return config
}
