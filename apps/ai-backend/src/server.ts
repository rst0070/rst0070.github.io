import { createServer } from 'node:http'
import { AddressInfo } from 'node:net'
import { pathToFileURL } from 'node:url'
import { SiteContentCatalog } from './adapter/siteContentCatalog'
import { CHAT_POLICY } from './core/config'
import { ContentCatalog } from './core/port/contentCatalog'
import { DiContainer } from './diContainer'
import { HEARTBEAT_SECONDS } from './http/eventStream'
import { nodeListener } from './http/nodeAdapter'
import { InProcessRateLimiter } from './http/rateLimiter'
import { route } from './http/router'
import { startRefreshLoop } from './refreshLoop'
import { loadRuntimeConfig } from './runtimeConfig'

export interface RefreshableCatalog extends ContentCatalog {
    refresh(): Promise<boolean>
}

export interface ServerOptions {
    /** Replaces the catalog built from `CONTENT_URL`; it is still refreshed on the usual schedule. */
    catalog?: RefreshableCatalog
    /** Replaces the 15 second SSE heartbeat. */
    heartbeatMs?: number
}

export interface RunningServer {
    port: number
    close(): Promise<void>
}

/**
 * The Node entry: the only place that reads the environment. It owns what
 * outlives a request (the catalog and its refresh, the rate limiter) and
 * hands it to a fresh container per request.
 */
export async function startServer(env: Record<string, string | undefined>, options: ServerOptions = {}): Promise<RunningServer> {
    const config = loadRuntimeConfig(env)
    const catalog = options.catalog ?? new SiteContentCatalog({ url: config.contentUrl, maxSectionTokens: CHAT_POLICY.maxSectionTokens })
    const chatRateLimiter = new InProcessRateLimiter()
    const heartbeatMs = options.heartbeatMs ?? HEARTBEAT_SECONDS * 1000

    const server = createServer(nodeListener((request) => route(request, new DiContainer({
        catalog,
        chatRateLimiter,
        allowedOrigins: config.allowedOrigins,
        llm: config.llm,
        heartbeatMs,
    }))))
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(config.port, resolve)
    })
    const stopRefreshing = startRefreshLoop(catalog, config.contentRefreshSeconds * 1000)

    return {
        port: (server.address() as AddressInfo).port,
        close: () => new Promise<void>((resolve) => {
            stopRefreshing()
            server.close(() => resolve())
            server.closeAllConnections()
        }),
    }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
    startServer(process.env).then(
        (server) => console.log(`ai-backend listening on :${server.port}`),
        (error: unknown) => {
            console.error(error)
            process.exitCode = 1
        },
    )
}
