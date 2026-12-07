// Decides whether the workflow must publish the image and the chart.
// A chart version is published once: if GHCR already has it, nothing is pushed.
//
//   node deploy/scripts/should-publish.mjs deploy/helm/blog-ai-backend/Chart.yaml
//
// Prints the decision as JSON and, under GitHub Actions, as step outputs.
import { appendFileSync, readFileSync } from 'node:fs'

const OWNER = 'rst0070'
const field = (yaml, key) => new RegExp(`^${key}:\\s*"?([^"\\s#]+)"?`, 'm').exec(yaml)?.[1]

export async function decide({ chartYaml, lookup }) {
    const version = field(chartYaml, 'version')
    const appVersion = field(chartYaml, 'appVersion')
    if (!version || !appVersion) throw new Error('Chart.yaml needs version and appVersion')

    const url = `https://ghcr.io/v2/${OWNER}/charts/blog-ai-backend/manifests/${version}`
    const { status } = await lookup(url)
    if (status !== 200 && status !== 404) throw new Error(`unexpected registry answer ${status} for ${url}`)

    return {
        publish: status === 404,
        version,
        appVersion,
        image: `ghcr.io/${OWNER}/blog-ai-backend:${appVersion}`,
        chart: `oci://ghcr.io/${OWNER}/charts/blog-ai-backend:${version}`,
    }
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
    const token = Buffer.from(process.env.GITHUB_TOKEN ?? '').toString('base64')
    const lookup = (url) => fetch(url, { method: 'HEAD', headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.oci.image.manifest.v1+json, application/vnd.oci.image.index.v1+json' } })
    const answer = await decide({ chartYaml: readFileSync(process.argv[2], 'utf-8'), lookup })
    console.log(JSON.stringify(answer))
    if (process.env.GITHUB_OUTPUT) {
        appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(answer).map(([key, value]) => `${key}=${value}\n`).join(''))
    }
}
