import { describe, expect, it } from 'vitest'
import { InProcessRateLimiter } from '../rateLimiter'

describe('InProcessRateLimiter', () => {
    it('allows the limit per key in a window, then starts a new window', async () => {
        let now = 0
        const limiter = new InProcessRateLimiter(2, 1000, () => now)
        const hit = async (key: string) => (await limiter.limit({ key })).success

        expect([await hit('a'), await hit('a'), await hit('a'), await hit('b')]).toEqual([true, true, false, true])
        now = 1000
        expect(await hit('a')).toBe(true)
    })
})
