import { SiteContentCatalog } from './adapter/siteContentCatalog'
import { CHAT_POLICY } from './core/config'
import { DiContainer } from './diContainer'
import { route } from './http/router'

// Interim until PR 5 (server.ts): rule 11 does not hold here and the copy is
// loaded once per isolate, not refreshed.
const catalog = new SiteContentCatalog({ url: 'https://rst0070.github.io/ai/content.json', maxSectionTokens: CHAT_POLICY.maxSectionTokens })

// Worker entry: the only place that reads bindings and secrets from `env`.
export default {
    async fetch(request, env) {
        if (!catalog.isReady()) await catalog.refresh()
        const container = new DiContainer({
            ai: env.AI,
            vectorize: env.VECTORIZE,
            chatRateLimiter: env.CHAT_RATE_LIMITER,
            catalog,
            reindexSecret: env.REINDEX_SECRET,
            allowedOrigins: env.ALLOWED_ORIGINS.split(',').map((origin) => origin.trim()).filter((origin) => origin !== ''),
        })
        return route(request, container)
    },
} satisfies ExportedHandler<Env>
