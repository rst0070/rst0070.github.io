import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { decide, versionFromTag } from '../scripts/should-publish.mjs'

const ROOT = new URL('../../', import.meta.url).pathname
const ref = 'blog-ai-backend/v0.3.0'
const registry = (status) => async (url) => {
    registry.urls.push(url)
    return { status }
}
registry.urls = []

test('blog_ai_backend_onprem__ac_17 publishes the image and the chart when the tag version is not in the registry', async () => {
    const answer = await decide({ ref, lookup: registry(404) })
    assert.deepEqual(answer, {
        publish: true,
        version: '0.3.0',
        image: 'ghcr.io/rst0070/blog-ai-backend:0.3.0',
        chart: 'oci://ghcr.io/rst0070/charts/blog-ai-backend:0.3.0',
    })
    assert.match(registry.urls.at(-1), /charts\/blog-ai-backend\/manifests\/0\.3\.0$/)
})

test('blog_ai_backend_onprem__ac_17 publishes nothing when the tag version already exists', async () => {
    const answer = await decide({ ref, lookup: registry(200) })
    assert.equal(answer.publish, false)
})

test('blog_ai_backend_onprem__ac_17 refuses to decide on an unexpected registry answer', async () => {
    await assert.rejects(decide({ ref, lookup: registry(500) }), /500/)
})

test('the release version comes from a blog-ai-backend/vX.Y.Z tag', () => {
    assert.equal(versionFromTag('blog-ai-backend/v0.1.2'), '0.1.2')
    assert.equal(versionFromTag('blog-ai-backend/v1.10.0-rc.1'), '1.10.0-rc.1')
})

test('a tag that is not blog-ai-backend/v<semver> is refused before the registry is asked', async () => {
    for (const bad of ['v0.1.2', 'main', 'blog-ai-backend-v0.1.2', 'blog-ai-backend/0.1.2', 'blog-ai-backend/v0.1', 'blog-ai-backend/v01.2.3', 'blog-ai-backend/v0.1.2+build.1', 'other/blog-ai-backend/v0.1.2', '']) {
        assert.throws(() => versionFromTag(bad), /blog-ai-backend\/vX\.Y\.Z/, bad)
        await assert.rejects(decide({ ref: bad, lookup: () => assert.fail('registry asked') }), /blog-ai-backend\/vX\.Y\.Z/, bad)
    }
})

test('Chart.yaml holds only a placeholder version: the git tag sets the released one', () => {
    const chartYaml = readFileSync(`${ROOT}deploy/helm/blog-ai-backend/Chart.yaml`, 'utf-8')
    assert.match(chartYaml, /^version: 0\.0\.0-dev$/m)
    assert.match(chartYaml, /^appVersion: "0\.0\.0-dev"$/m)
})

test('the workflow publishes on a blog-ai-backend/v* tag only, at the tag version, from a commit on main', () => {
    const workflow = readFileSync(`${ROOT}.github/workflows/ai-backend.yaml`, 'utf-8')
    assert.match(workflow, /tags: \["blog-ai-backend\/v\*"\]/)
    const publish = workflow.slice(workflow.indexOf('\n  publish:'))
    assert.match(publish, /if: github\.ref_type == 'tag' && startsWith\(github\.ref_name, 'blog-ai-backend\/v'\)/)
    assert.match(publish, /git merge-base --is-ancestor "\$GITHUB_SHA" origin\/main/)
    assert.match(publish, /should-publish\.mjs "\$GITHUB_REF_NAME"/)
    assert.match(publish, /helm package \S+ --version "\$\{\{ steps\.decide\.outputs\.version \}\}" --app-version "\$\{\{ steps\.decide\.outputs\.version \}\}"/)
})
