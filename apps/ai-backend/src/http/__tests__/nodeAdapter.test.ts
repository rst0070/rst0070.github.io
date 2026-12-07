import { createServer, Server } from 'node:http'
import { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import { drained, nodeListener } from '../nodeAdapter'

let server: Server | undefined

afterEach(async () => {
    server?.closeAllConnections()
    await new Promise<void>((resolve) => server?.close(() => resolve()) ?? resolve())
    server = undefined
})

async function listen(handle: (request: Request) => Promise<Response>, maxBodyBytes = 1024): Promise<string> {
    server = createServer(nodeListener(handle, { maxBodyBytes }))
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

    it('hands the handler at most the limit plus one byte, so the route can answer its own 413', async () => {
        const base = await listen(async (request) => Response.json({ length: (await request.text()).length }), 10)

        const response = await fetch(`${base}/x`, { method: 'POST', body: 'x'.repeat(100_000) })

        expect(await response.json()).toEqual({ length: 11 })
    })
})

describe('drained', () => {
    it('resolves at once when the response is already destroyed', async () => {
        const res = Object.assign(new EventEmitter(), { destroyed: true })

        await expect(drained(res as unknown as Parameters<typeof drained>[0])).resolves.toBeUndefined()
    })

    it('resolves on drain or on close', async () => {
        const res = Object.assign(new EventEmitter(), { destroyed: false })
        const waiting = drained(res as unknown as Parameters<typeof drained>[0])
        res.emit('close')

        await expect(waiting).resolves.toBeUndefined()
        expect(res.listenerCount('drain')).toBe(0)
    })
})
