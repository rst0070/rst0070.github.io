import { createServer, Server } from 'node:http'
import { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { nodeListener } from '../nodeAdapter'

let server: Server | undefined

afterEach(async () => {
    server?.closeAllConnections()
    await new Promise<void>((resolve) => server?.close(() => resolve()) ?? resolve())
    server = undefined
})

async function listen(handle: (request: Request) => Promise<Response>): Promise<string> {
    server = createServer(nodeListener(handle))
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

describe('nodeListener', () => {
    it('passes method, headers and body to the handler and writes its response', async () => {
        const base = await listen(async (request) => Response.json({ method: request.method, ip: request.headers.get('cf-connecting-ip'), body: await request.text() }, { status: 201 }))

        const response = await fetch(`${base}/x`, { method: 'POST', headers: { 'CF-Connecting-IP': '192.0.2.1' }, body: 'hi' })

        expect(response.status).toBe(201)
        expect(await response.json()).toEqual({ method: 'POST', ip: '192.0.2.1', body: 'hi' })
    })

    it('aborts the request signal when the client disconnects', async () => {
        let onAbort: () => void = () => {}
        const aborted = new Promise<void>((resolve) => { onAbort = () => resolve() })
        const base = await listen((request) => new Promise<Response>(() => {
            request.signal.addEventListener('abort', onAbort)
        }))
        const client = new AbortController()

        fetch(`${base}/x`, { signal: client.signal }).catch(() => {})
        await new Promise((resolve) => setTimeout(resolve, 30))
        client.abort()

        await expect(aborted).resolves.toBeUndefined()
    })

    it('answers 413 to a body over the wire limit', async () => {
        const base = await listen(async () => new Response('unreachable'))

        const response = await fetch(`${base}/x`, { method: 'POST', body: 'x'.repeat(1024 * 1024 + 1) })

        expect(response.status).toBe(413)
    })
})
