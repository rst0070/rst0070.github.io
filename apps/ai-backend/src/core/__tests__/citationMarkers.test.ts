import { describe, expect, it } from 'vitest'
import { stripCitationMarkers } from '../service/citationMarkers'

describe('stripCitationMarkers', () => {
    it('leaves inline code and fenced blocks alone and strips markers outside them', () => {
        const code = '```py\nm = grid[0][1]\n```'

        expect(stripCitationMarkers('Use `xs[1]` here [2].')).toBe('Use `xs[1]` here.')
        expect(stripCitationMarkers(`See [1]:\n${code}\nDone [2].`)).toBe(`See:\n${code}\nDone.`)
    })
})
