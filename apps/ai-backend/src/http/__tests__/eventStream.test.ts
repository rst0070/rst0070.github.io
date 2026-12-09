import { describe, expect, it } from 'vitest'
import { ModelError } from '../../core/error/model'
import { eventStreamResponse, TurnHooks } from '../eventStream'

const never = new AbortController().signal
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

describe('eventStreamResponse', () => {
    it('answers a turn refused before any write with a JSON error', async () => {
        const response = await eventStreamResponse(async () => { throw new ModelError('unknown', 'down') }, { heartbeatMs: 1000, signal: never })

        expect(response.status).toBe(502)
        expect(await response.json()).toEqual({ error: 'unknown' })
    })

    it('ends the stream with an error event when the turn fails after the first write', async () => {
        const response = await eventStreamResponse(async (hooks: TurnHooks) => {
            hooks.onTool('search')
            throw new ModelError('unknown', 'down')
        }, { heartbeatMs: 1000, signal: never })

        expect(response.status).toBe(200)
        expect(await response.text()).toBe('event: status\ndata: {"tool":"search"}\n\nevent: error\ndata: {"error":"unknown"}\n\n')
    })

    it('aborts the turn when the client cancels the body', async () => {
        let aborted = false
        const response = await eventStreamResponse((hooks) => new Promise((_resolve, reject) => {
            hooks.signal.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')) })
        }), { heartbeatMs: 5, signal: never })

        const reader = response.body!.getReader()
        await reader.read() // the first ping commits the response
        await reader.cancel()
        await sleep(5)

        expect(aborted).toBe(true)
    })

    it('writes no ping while data keeps flowing', async () => {
        const response = await eventStreamResponse(async () => ({
            citations: [],
            deltas: (async function* () {
                for (let i = 0; i < 8; i++) {
                    await sleep(20)
                    yield `part ${i} `
                }
            })(),
        }), { heartbeatMs: 80, signal: never })

        const text = await response.text()

        expect(text).not.toContain(': ping')
        expect(text.match(/event: delta/g)).toHaveLength(8)
        expect(text).toContain('event: done')
    })

    it('does not let a failing iterator return() escape when the client cancels', async () => {
        const unhandled: unknown[] = []
        const onUnhandled = (reason: unknown) => unhandled.push(reason)
        process.on('unhandledRejection', onUnhandled)
        const response = await eventStreamResponse(async () => ({
            citations: [],
            deltas: {
                [Symbol.asyncIterator]: () => ({
                    next: () => new Promise<IteratorResult<string>>(() => {}),
                    return: () => Promise.reject(new Error('close failed')),
                }),
            },
        }), { heartbeatMs: 20, signal: never })

        const reader = response.body!.getReader()
        await reader.read() // the first ping commits the response
        await reader.cancel()
        await sleep(20)
        process.off('unhandledRejection', onUnhandled)

        expect(unhandled).toEqual([])
    })
})
