import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

const ROOT = new URL('../../', import.meta.url).pathname
const docker = (...args) => spawnSync('docker', args, { cwd: ROOT, encoding: 'utf-8' })

test('blog_ai_backend_onprem__ac_15 the image built from the repo root answers GET /healthz with 200', async () => {
    const build = docker('build', '-f', 'apps/ai-backend/Dockerfile', '-t', 'blog-ai-backend:test', '.')
    assert.equal(build.status, 0, build.stderr)
    const run = docker('run', '-d', '--rm', '-p', '127.0.0.1::8080', '-e', 'LLM_BASE_URL=http://127.0.0.1:1', '-e', 'LLM_API_KEY=stub', '-e', 'CONTENT_URL=http://127.0.0.1:1/content.json', 'blog-ai-backend:test')
    assert.equal(run.status, 0, run.stderr)
    const id = run.stdout.trim()
    try {
        const port = /:(\d+)$/m.exec(docker('port', id, '8080/tcp').stdout)?.[1]
        assert.ok(port)
        let status = 0
        for (let i = 0; i < 30 && status !== 200; i++) {
            status = await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.status, () => 0)
            if (status !== 200) await new Promise((resolve) => setTimeout(resolve, 500))
        }
        assert.equal(status, 200)
    } finally {
        docker('rm', '-f', id)
    }
})
