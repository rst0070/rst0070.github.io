import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const CHART = new URL('../helm/blog-ai-backend/', import.meta.url).pathname
const render = () => spawnSync('helm', ['template', CHART, '--set', 'ingress.enabled=true'], { encoding: 'utf-8' })

test('blog_ai_backend_onprem__ac_16 renders a 1-replica Deployment with probes, a Service and a streaming-safe Ingress that kubeconform accepts', () => {
    const result = render()
    assert.equal(result.status, 0, result.stderr)
    const docs = result.stdout.split(/^---$/m)
    const find = (kind) => docs.find((doc) => new RegExp(`^kind: ${kind}$`, 'm').test(doc)) ?? ''

    const deployment = find('Deployment')
    assert.match(deployment, /^ {2}name: blog-ai-backend$/m)
    assert.match(deployment, /^ {2}replicas: 1$/m)
    assert.match(deployment, /livenessProbe:\s+httpGet:\s+path: \/healthz/)
    assert.match(deployment, /readinessProbe:\s+httpGet:\s+path: \/readyz/)
    assert.match(deployment, /name: LLM_API_KEY\s+valueFrom:\s+secretKeyRef:\s+name: blog-ai-backend\s+key: LLM_API_KEY/)
    const grace = /terminationGracePeriodSeconds: (\d+)/.exec(deployment)
    assert.ok(grace && Number(grace[1]) >= 30, 'terminationGracePeriodSeconds must be at least 30')

    const appVersion = /^appVersion: "?([^"\n]+)"?$/m.exec(readFileSync(`${CHART}Chart.yaml`, 'utf-8'))?.[1]
    assert.ok(appVersion)
    assert.match(deployment, new RegExp(`image: "?ghcr\\.io/rst0070/blog-ai-backend:${appVersion.replaceAll('.', '\\.')}"?`))

    assert.match(find('Service'), /^ {2}name: blog-ai-backend$/m)
    const ingress = find('Ingress')
    assert.match(ingress, /nginx\.ingress\.kubernetes\.io\/proxy-buffering: "off"/)
    for (const key of ['proxy-read-timeout', 'proxy-send-timeout']) {
        const seconds = new RegExp(`nginx\\.ingress\\.kubernetes\\.io/${key}: "?(\\d+)"?`).exec(ingress)
        assert.ok(seconds && Number(seconds[1]) >= 300, `${key} must be at least 300`)
    }

    const lint = spawnSync('kubeconform', ['-strict', '-summary'], { input: result.stdout, encoding: 'utf-8' })
    assert.equal(lint.status, 0, lint.stdout + lint.stderr)
})

test('passes the reply length and reasoning budget from values to the server', () => {
    const env = (args) => {
        const result = spawnSync('helm', ['template', CHART, ...args], { encoding: 'utf-8' })
        assert.equal(result.status, 0, result.stderr)
        const value = (name) => new RegExp(`name: ${name}\\s+value: "(\\d+)"`).exec(result.stdout)?.[1]
        return [value('LLM_MAX_TOKENS'), value('LLM_REASONING_BUDGET')]
    }
    assert.deepEqual(env([]), ['1536', '512'])
    assert.deepEqual(env(['--set', 'llm.maxTokens=4096', '--set', 'llm.reasoningBudget=1024']), ['4096', '1024'])
})
