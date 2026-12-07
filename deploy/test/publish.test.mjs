import assert from 'node:assert/strict'
import test from 'node:test'
import { decide } from '../scripts/should-publish.mjs'

const chartYaml = 'apiVersion: v2\nname: blog-ai-backend\nversion: 0.3.0\nappVersion: "1.4.2"\n'
const registry = (status) => async (url) => {
    registry.urls.push(url)
    return { status }
}
registry.urls = []

test('blog_ai_backend_onprem__ac_17 publishes the image and the chart when the chart version is not in the registry', async () => {
    const answer = await decide({ chartYaml, lookup: registry(404) })
    assert.deepEqual(answer, {
        publish: true,
        version: '0.3.0',
        appVersion: '1.4.2',
        image: 'ghcr.io/rst0070/blog-ai-backend:1.4.2',
        chart: 'oci://ghcr.io/rst0070/charts/blog-ai-backend:0.3.0',
    })
    assert.match(registry.urls.at(-1), /charts\/blog-ai-backend\/manifests\/0\.3\.0$/)
})

test('blog_ai_backend_onprem__ac_17 publishes nothing when the chart version already exists', async () => {
    const answer = await decide({ chartYaml, lookup: registry(200) })
    assert.equal(answer.publish, false)
})

test('blog_ai_backend_onprem__ac_17 refuses to decide on an unexpected registry answer', async () => {
    await assert.rejects(decide({ chartYaml, lookup: registry(500) }), /500/)
})
