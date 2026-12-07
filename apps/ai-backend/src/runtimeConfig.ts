export interface RuntimeConfig {
    port: number
    allowedOrigins: string[]
    llm: { baseUrl: string, model: string, apiKey: string }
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

    const config: RuntimeConfig = {
        port: whole('PORT', 8080, 0),
        allowedOrigins: text('ALLOWED_ORIGINS', 'https://rst0070.github.io').split(',').map((origin) => origin.trim()).filter((origin) => origin !== ''),
        llm: {
            baseUrl: text('LLM_BASE_URL'),
            model: text('LLM_MODEL', 'gemma-4-26b-a4b-qat-gguf'),
            apiKey: text('LLM_API_KEY'),
        },
        contentUrl: text('CONTENT_URL', 'https://rst0070.github.io/ai/content.json'),
        contentRefreshSeconds: whole('CONTENT_REFRESH_SECONDS', 300, 1),
    }
    if (problems.length > 0) throw new Error(`Invalid configuration: ${problems.join('; ')}`)
    return config
}
