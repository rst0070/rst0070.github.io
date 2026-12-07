import { IncomingMessage, ServerResponse } from 'node:http'

// Wire limit on a request body, checked while reading it. The routes have
// tighter limits of their own; this one bounds what is buffered before them.
const MAX_BODY_BYTES = 1024 * 1024

class BodyTooLarge extends Error {}

/**
 * Serves fetch-style handlers from `node:http`. The request's `signal` aborts
 * when the client goes away before the response is finished, and the response
 * body is written as it is produced, so event streams reach the client at once.
 */
export function nodeListener(handle: (request: Request) => Promise<Response>): (req: IncomingMessage, res: ServerResponse) => void {
    return (req, res) => { void serve(req, res, handle) }
}

async function serve(req: IncomingMessage, res: ServerResponse, handle: (request: Request) => Promise<Response>): Promise<void> {
    const abort = new AbortController()
    res.on('close', () => {
        if (!res.writableFinished) abort.abort()
    })
    try {
        await send(res, await handle(await toRequest(req, abort.signal)))
    } catch (error) {
        if (res.headersSent) {
            res.destroy()
            return
        }
        const tooLarge = error instanceof BodyTooLarge
        if (!tooLarge) console.error(error)
        res.writeHead(tooLarge ? 413 : 500, { 'Content-Type': 'application/json', Connection: 'close' })
        res.end(JSON.stringify({ error: tooLarge ? 'body-too-large' : 'internal' }))
    }
}

async function toRequest(req: IncomingMessage, signal: AbortSignal): Promise<Request> {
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
        ...(hasBody ? { body: await readBody(req) } : {}),
    })
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req as AsyncIterable<Buffer>) {
        size += chunk.length
        if (size > MAX_BODY_BYTES) throw new BodyTooLarge()
        chunks.push(chunk)
    }
    return Buffer.concat(chunks)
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
        if (!res.write(value)) await drained(res)
    }
    res.end()
}

/** Resolves when `res` can take more data, or has closed. */
function drained(res: ServerResponse): Promise<void> {
    return new Promise((resolve) => {
        const done = () => {
            res.off('drain', done)
            res.off('close', done)
            resolve()
        }
        res.once('drain', done)
        res.once('close', done)
    })
}
