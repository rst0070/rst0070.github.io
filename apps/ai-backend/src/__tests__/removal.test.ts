/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { FakeCatalog } from '../core/__tests__/chat/fakes'
import { RunningServer, startServer } from '../server'

const PACKAGE = new URL('../../', import.meta.url)
const WORKFLOW = new URL('../../../../.github/workflows/ai-backend.yaml', import.meta.url)

let server: RunningServer | undefined

afterEach(async () => {
    await server?.close()
    server = undefined
})

describe('blog_ai_backend_onprem Worker removal', () => {
    it('blog_ai_backend_onprem__ac_14 has no reindex route, no wrangler files or dependency and no Cloudflare job', async () => {
        server = await startServer(
            { PORT: '0', LLM_BASE_URL: 'http://127.0.0.1:1', LLM_API_KEY: 'key' },
            { catalog: Object.assign(new FakeCatalog(), { refresh: async () => true }) },
        )
        for (const path of ['/admin/reindex', '/admin/reindex/prune']) {
            const response = await fetch(`http://127.0.0.1:${server.port}${path}`, { method: 'POST', body: '{}' })
            expect(response.status).toBe(404)
        }

        expect(existsSync(new URL('wrangler.jsonc', PACKAGE))).toBe(false)
        expect(existsSync(new URL('script/reindex.ts', PACKAGE))).toBe(false)
        const manifest = JSON.parse(readFileSync(new URL('package.json', PACKAGE), 'utf-8')) as Record<string, Record<string, string>>
        expect({ ...manifest.dependencies, ...manifest.devDependencies }).not.toHaveProperty('wrangler')
        const workflow = readFileSync(WORKFLOW, 'utf-8')
        expect(workflow).not.toMatch(/wrangler|cloudflare|reindex/i)
        expect(workflow).not.toMatch(/^ {2}(deploy|index):/m)
    })
})
