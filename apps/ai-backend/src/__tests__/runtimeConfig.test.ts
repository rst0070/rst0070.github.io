import { describe, expect, it } from 'vitest'
import { loadRuntimeConfig } from '../runtimeConfig'

describe('loadRuntimeConfig', () => {
    it('defaults everything but the LLM base URL and key', () => {
        expect(loadRuntimeConfig({ LLM_BASE_URL: 'http://llm:8000', LLM_API_KEY: 'k' })).toEqual({
            port: 8080,
            allowedOrigins: ['https://rst0070.github.io'],
            llm: { baseUrl: 'http://llm:8000', model: 'gemma-4-26b-a4b-qat-gguf', apiKey: 'k', maxTokens: 1536, reasoningBudget: 512 },
            contentUrl: 'https://rst0070.github.io/ai/content.json',
            contentRefreshSeconds: 300,
        })
    })

    it('reads every setting', () => {
        const config = loadRuntimeConfig({
            PORT: '9000', ALLOWED_ORIGINS: 'https://a.example, https://b.example', LLM_BASE_URL: 'http://u', LLM_MODEL: 'm', LLM_API_KEY: 'k',
            CONTENT_URL: 'https://c.example/content.json', CONTENT_REFRESH_SECONDS: '60', LLM_MAX_TOKENS: '4096', LLM_REASONING_BUDGET: '1024',
        })

        expect(config).toMatchObject({ port: 9000, allowedOrigins: ['https://a.example', 'https://b.example'], contentRefreshSeconds: 60, llm: { model: 'm', maxTokens: 4096, reasoningBudget: 1024 } })
    })

    it('lists what is missing or malformed', () => {
        expect(() => loadRuntimeConfig({ PORT: 'x' })).toThrow('LLM_BASE_URL is required; LLM_API_KEY is required')
        expect(() => loadRuntimeConfig({ LLM_BASE_URL: 'u', LLM_API_KEY: 'k', CONTENT_REFRESH_SECONDS: '0' })).toThrow('CONTENT_REFRESH_SECONDS')
    })

    it('rejects a reasoning budget that leaves no room for the answer', () => {
        const env = { LLM_BASE_URL: 'http://u', LLM_API_KEY: 'k' }
        expect(() => loadRuntimeConfig({ ...env, LLM_MAX_TOKENS: '1000', LLM_REASONING_BUDGET: '1000' })).toThrow('LLM_REASONING_BUDGET must be below LLM_MAX_TOKENS')
        expect(() => loadRuntimeConfig({ ...env, LLM_MAX_TOKENS: '0' })).toThrow('LLM_MAX_TOKENS')
        expect(loadRuntimeConfig({ ...env, LLM_REASONING_BUDGET: '0' }).llm.reasoningBudget).toBe(0)
    })

    it('strips trailing slashes from LLM_BASE_URL', () => {
        expect(loadRuntimeConfig({ LLM_BASE_URL: 'http://llm:8000//', LLM_API_KEY: 'k' }).llm.baseUrl).toBe('http://llm:8000')
    })

    it.each([
        ['http://llm:8000/v1', 'must not end in /v1'],
        ['http://llm:8000/v1/', 'must not end in /v1'],
        ['llm:8000', 'http(s) URL'],
        ['ftp://llm', 'http(s) URL'],
        ['not a url', 'http(s) URL'],
    ])('rejects LLM_BASE_URL %s', (value, message) => {
        expect(() => loadRuntimeConfig({ LLM_BASE_URL: value, LLM_API_KEY: 'k' })).toThrow(message)
    })
})
