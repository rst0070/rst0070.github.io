import { IncomingMessage, ServerResponse } from 'node:http'

/**
 * Serves fetch-style handlers from `node:http`. The request's `signal` aborts
 * when the client goes away before the response is finished, and the response
 * body is written as it is produced, so event streams reach the client at once.
 *
 * At most `maxBodyBytes + 1` bytes of a body are buffered, and the rest is read
 * and discarded. The route owns the limit: a body of `maxBodyBytes + 1` bytes
 * is over it, so the route answers its own 413, CORS headers included.
 */
export function nodeListener(
    handle: (request: Request) => Promise<Response>,
    options: { maxBodyBytes: number },
): (req: IncomingMessage, res: ServerResponse) => void {
    return (req, res) => { void serve(req, res, handle, options.maxBodyBytes) }
}

async function serve(req: IncomingMessage, res: ServerResponse, handle: (request: Request) => Promise<Response>, maxBodyBytes: number): Promise<void> {
    const abort = new AbortController()
    res.on('close', () => {
        if (!res.writableFinished) abort.abort()
    })
    try {
        await send(res, await handle(await toRequest(req, abort.signal, maxBodyBytes)))
    } catch (error) {
        if (res.headersSent) {
            res.destroy()
            return
        }
        // The routes answer their own errors; this is a failure of the adapter
        // itself (a request `Request` refuses), which has no route and no CORS.
        console.error(error)
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'internal' }))
    }
}

async function toRequest(req: IncomingMessage, signal: AbortSignal, maxBodyBytes: number): Promise<Request> {
    const headers = new Headers()
    for (const [name, value] of Object.entries(req.headers)) {
        if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
    }
    const method = req.method ?? 'GET'
    const hasBody = method !== 'GET' && method !== 'HEAD'
    return new Request(new URL(req.url ?? '/', 'http://localhost'), {
        method,
        headers,
        signal,
        ...(hasBody ? { body: await readBody(req, maxBodyBytes) } : {}),
    })
}

async function readBody(req: IncomingMessage, maxBodyBytes: number): Promise<Buffer> {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req as AsyncIterable<Buffer>) {
        if (size > maxBodyBytes) continue // over the limit already: read on, keep nothing
        chunks.push(chunk)
        size += chunk.length
    }
    return Buffer.concat(chunks).subarray(0, maxBodyBytes + 1)
}

async function send(res: ServerResponse, response: Response): Promise<void> {
    res.statusCode = response.status
    response.headers.forEach((value, name) => res.setHeader(name, value))
    if (response.body === null) {
        res.end()
        return
    }
    const reader = response.body.getReader()
    res.on('close', () => { void reader.cancel().catch(() => {}) })
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (res.destroyed) break
        if (!res.write(value)) await drained(res)
    }
    res.end()
}

/** Resolves when `res` can take more data, or has closed (or already had). */
export function drained(res: Pick<ServerResponse, 'destroyed' | 'once' | 'off'>): Promise<void> {
    return new Promise((resolve) => {
        if (res.destroyed) return resolve()
        const done = () => {
            res.off('drain', done)
            res.off('close', done)
            resolve()
        }
        res.once('drain', done)
        res.once('close', done)
    })
}
