import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The workflow is read as text (no YAML parser in the workspace), by the
// structure that matters: an exact list of job names under `jobs:`, and the
// full non-comment text for the Worker words. Comments are ignored here (the
// frozen removal test still bans the words anywhere in the file).
const text = readFileSync(new URL('../../../../.github/workflows/ai-backend.yaml', import.meta.url), 'utf-8')
const lines = text.split('\n').filter((line) => !line.trim().startsWith('#'))

describe('ai-backend workflow', () => {
    it('has no deploy or index job, and no step or environment for the Worker', () => {
        const jobs = lines.slice(lines.indexOf('jobs:') + 1).filter((line) => /^ {2}[\w-]+:\s*$/.test(line)).map((line) => line.trim().replace(':', ''))
        expect(jobs).toEqual(['check', 'image', 'chart', 'publish'])

        expect(lines.some((line) => /^\s*-?\s*run:/.test(line))).toBe(true)
        // The whole non-comment text, so a multi-line `run: |` block is scanned too.
        expect(lines.join('\n')).not.toMatch(/wrangler|reindex|cloudflare/i)
    })
})
