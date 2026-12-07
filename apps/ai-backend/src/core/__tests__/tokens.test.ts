import { describe, expect, it } from 'vitest'
import { estimateTokens } from '../service/tokens'

describe('estimateTokens', () => {
    it('counts about four ASCII characters or one Hangul character per token', () => {
        expect(estimateTokens('abcd'.repeat(10))).toBe(10)
        expect(estimateTokens('한국어')).toBe(3)
    })
})
