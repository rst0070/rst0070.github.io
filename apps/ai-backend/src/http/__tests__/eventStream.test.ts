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
})
