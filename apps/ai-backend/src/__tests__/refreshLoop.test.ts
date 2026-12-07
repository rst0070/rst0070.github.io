import { afterEach, describe, expect, it, vi } from 'vitest'
import { startRefreshLoop } from '../refreshLoop'

afterEach(() => vi.useRealTimers())

describe('startRefreshLoop', () => {
    it('loads at once, retries quickly until the first success, then refreshes every period', async () => {
        vi.useFakeTimers()
        let calls = 0
        let ready = false
        const catalog = {
            isReady: () => ready,
            refresh: async () => {
                calls++
                ready = calls >= 2
                return ready
            },
        }

        const stop = startRefreshLoop(catalog, 60_000, 1_000)
        await vi.advanceTimersByTimeAsync(0)
        expect(calls).toBe(1)
        await vi.advanceTimersByTimeAsync(1_000)
        expect(calls).toBe(2)
        await vi.advanceTimersByTimeAsync(30_000)
        expect(calls).toBe(2)
        await vi.advanceTimersByTimeAsync(30_000)
        expect(calls).toBe(3)

        stop()
        await vi.advanceTimersByTimeAsync(120_000)
        expect(calls).toBe(3)
    })
})
