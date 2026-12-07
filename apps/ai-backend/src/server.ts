/// <reference types="node" />
import { createServer } from 'node:http'
import { AddressInfo } from 'node:net'
import { ContentCatalog } from './core/port/contentCatalog'

export interface RefreshableCatalog extends ContentCatalog {
    refresh(): Promise<boolean>
}

export interface ServerOptions {
    /** Replaces the catalog built from `CONTENT_URL`; the caller owns its loading. */
    catalog?: RefreshableCatalog
    /** Replaces the 15 second SSE heartbeat. */
    heartbeatMs?: number
}

export interface RunningServer {
    port: number
    close(): Promise<void>
}

// Stub: answers 501 to everything until the server is written.
export async function startServer(env: Record<string, string | undefined>, options: ServerOptions = {}): Promise<RunningServer> {
    void options
    const server = createServer((_request, response) => {
        response.statusCode = 501
        response.end('not implemented')
    })
    await new Promise<void>((resolve) => server.listen(Number(env.PORT ?? 0), resolve))
    return {
        port: (server.address() as AddressInfo).port,
        close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    }
}
