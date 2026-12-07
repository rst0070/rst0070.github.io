import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { ghcrLookup, plan } from '../scripts/should-publish.mjs'

const CHART = new URL('../helm/blog-ai-backend/', import.meta.url).pathname
const NGINX = 'nginx.ingress.kubernetes.io'
const helm = (...args) => spawnSync('helm', ['template', CHART, ...args], { encoding: 'utf-8', timeout: 60_000, maxBuffer: 16 * 1024 * 1024 })
const ingress = (...args) => helm('--set', 'ingress.enabled=true', '-s', 'templates/ingress.yaml', ...args)
const annotation = (name, value) => ['--set-string', `ingress.annotations.nginx\\.ingress\\.kubernetes\\.io/${name}=${value}`]
const timeout = (out, name) => Number(new RegExp(`${NGINX}/${name}: "(\\d+)"`).exec(out)?.[1])

test('blog_ai_backend_onprem__ac_16 keeps a user timeout above 300, raises a lower one and forces buffering off', () => {
    const result = ingress(...annotation('proxy-read-timeout', 600), ...annotation('proxy-send-timeout', 10), ...annotation('proxy-buffering', 'on'))
    assert.equal(result.status, 0, result.stderr)
    assert.equal(timeout(result.stdout, 'proxy-read-timeout'), 600)
    assert.equal(timeout(result.stdout, 'proxy-send-timeout'), 300)
    assert.match(result.stdout, new RegExp(`${NGINX.replaceAll('.', '\\.')}/proxy-buffering: "off"`))
})

test('blog_ai_backend_onprem__ac_16 renders the required annotations when ingress.annotations is null', () => {
    const result = ingress('--set', 'ingress.annotations=null')
    assert.equal(result.status, 0, result.stderr)
    assert.equal(timeout(result.stdout, 'proxy-read-timeout'), 300)
    assert.equal(timeout(result.stdout, 'proxy-send-timeout'), 300)
})

test('blog_ai_backend_onprem__ac_16 the pod gets a preStop sleep, a 45 s grace period and a locked-down securityContext', () => {
    const result = helm('-s', 'templates/deployment.yaml')
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /terminationGracePeriodSeconds: 45/)
    assert.match(result.stdout, /preStop:\s+exec:\s+command: \["sleep", "5"\]/)
    for (const line of ['runAsNonRoot: true', 'runAsUser: 1000', 'readOnlyRootFilesystem: true', 'allowPrivilegeEscalation: false', 'drop: \\[ALL\\]', 'type: RuntimeDefault']) {
        assert.match(result.stdout, new RegExp(line))
    }
})

test('blog_ai_backend_onprem__ac_16 fails the render when existingSecret is empty and honors fullnameOverride', () => {
    const empty = helm('--set', 'existingSecret=')
    assert.notEqual(empty.status, 0)
    assert.match(empty.stderr, /existingSecret must name a Secret/)
    const renamed = helm('--set', 'fullnameOverride=foo', '-s', 'templates/service.yaml')
    assert.match(renamed.stdout, /^ {2}name: foo$/m)
})

const chartYaml = 'version: 0.3.0\nappVersion: "1.4.2"\n'
const registry = (answers) => async (url) => ({ status: answers[url.includes('/charts/') ? 'chart' : 'image'] })

test('blog_ai_backend_onprem__ac_17 pushes only what is absent: both, neither, or only the missing chart', async () => {
    const both = await plan({ chartYaml, lookup: registry({ image: 404, chart: 404 }) })
    assert.deepEqual([both.publishImage, both.publishChart], [true, true])
    const none = await plan({ chartYaml, lookup: registry({ image: 200, chart: 200 }) })
    assert.deepEqual([none.publishImage, none.publishChart], [false, false])
    const partial = await plan({ chartYaml, lookup: registry({ image: 200, chart: 404 }) })
    assert.deepEqual([partial.publishImage, partial.publishChart], [false, true])
})

test('blog_ai_backend_onprem__ac_17 fails on a 401 or 5xx instead of publishing', async () => {
    for (const status of [401, 403, 500]) {
        await assert.rejects(plan({ chartYaml, lookup: registry({ image: status, chart: 404 }) }), new RegExp(String(status)))
        await assert.rejects(plan({ chartYaml, lookup: registry({ image: 404, chart: status }) }), new RegExp(String(status)))
    }
})

test('blog_ai_backend_onprem__ac_17 asks GHCR with a pull token for the repository and passes a refused token through', async () => {
    const calls = []
    const fetchFn = async (url, init) => {
        calls.push([String(url), init])
        return url.includes('/token') ? { status: 200, json: async () => ({ token: 't0k' }) } : { status: 404 }
    }
    const answer = await ghcrLookup({ user: 'u', password: 'p', fetchFn })('https://ghcr.io/v2/rst0070/charts/blog-ai-backend/manifests/0.3.0')
    assert.equal(answer.status, 404)
    assert.match(calls[0][0], /scope=repository:rst0070\/charts\/blog-ai-backend:pull/)
    assert.equal(calls[0][1].headers.Authorization, `Basic ${Buffer.from('u:p').toString('base64')}`)
    assert.equal(calls[1][1].headers.Authorization, 'Bearer t0k')
    const refused = await ghcrLookup({ user: 'u', password: 'bad', fetchFn: async () => ({ status: 401 }) })('https://ghcr.io/v2/rst0070/blog-ai-backend/manifests/1')
    assert.equal(refused.status, 401)
})
