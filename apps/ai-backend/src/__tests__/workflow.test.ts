import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The workflow is read as text (no YAML parser in the workspace), by the
// structure that matters: job names under `jobs:`, and `run:`, `uses:` and
// `environment:` lines. Comments and step names may say anything.
const text = readFileSync(new URL('../../../../.github/workflows/ai-backend.yaml', import.meta.url), 'utf-8')
const lines = text.split('\n').filter((line) => !line.trim().startsWith('#'))

describe('ai-backend workflow', () => {
    it('has no deploy or index job, and no step or environment for the Worker', () => {
        const jobs = lines.slice(lines.indexOf('jobs:') + 1).filter((line) => /^ {2}[\w-]+:\s*$/.test(line)).map((line) => line.trim().replace(':', ''))
        expect(jobs).toContain('check')
        expect(jobs).not.toContain('deploy')
        expect(jobs).not.toContain('index')

        const commands = lines.filter((line) => /^\s*-?\s*(run|uses|environment):/.test(line))
        expect(commands.length).toBeGreaterThan(0)
        expect(commands.join('\n')).not.toMatch(/wrangler|reindex|cloudflare/i)
    })
})
