// Decides what the workflow must publish. A published artifact is never
// overwritten: the image is pushed only if its tag is absent from GHCR, and the
// chart only if its version is absent. A re-run after a partial failure
// therefore finishes the missing piece.
//
//   node deploy/scripts/should-publish.mjs deploy/helm/blog-ai-backend/Chart.yaml
//
// Prints the decision as JSON and, under GitHub Actions, as step outputs.
import { appendFileSync, readFileSync } from 'node:fs'

const OWNER = 'rst0070'
const IMAGE_REPO = `${OWNER}/blog-ai-backend`
const CHART_REPO = `${OWNER}/charts/blog-ai-backend`
const field = (yaml, key) => new RegExp(`^${key}:\\s*"?([^"\\s#]+)"?`, 'm').exec(yaml)?.[1]

// lookup(url) answers { status } for a manifest URL. Only 200 (present) and
// 404 (absent) are answers; anything else, a 401 from broken auth included, throws.
async function exists(lookup, repo, tag) {
    const url = `https://ghcr.io/v2/${repo}/manifests/${tag}`
    const { status } = await lookup(url)
    if (status !== 200 && status !== 404) throw new Error(`unexpected registry answer ${status} for ${url}`)
    return status === 200
}

export async function plan({ chartYaml, lookup }) {
    const version = field(chartYaml, 'version')
    const appVersion = field(chartYaml, 'appVersion')
    if (!version || !appVersion) throw new Error('Chart.yaml needs version and appVersion')

    const publishImage = !(await exists(lookup, IMAGE_REPO, appVersion))
    const publishChart = !(await exists(lookup, CHART_REPO, version))
    return {
        publishImage,
        publishChart,
        version,
        appVersion,
        image: `ghcr.io/${IMAGE_REPO}:${appVersion}`,
        chart: `oci://ghcr.io/${CHART_REPO}:${version}`,
    }
}

export async function decide(input) {
    const { publishImage, publishChart, ...rest } = await plan(input)
    return { publish: publishImage || publishChart, ...rest }
}

// A lookup that asks GHCR with a pull token per repository.
export function ghcrLookup({ user, password, fetchFn = fetch }) {
    return async (url) => {
        const repo = new URL(url).pathname.slice('/v2/'.length).split('/manifests/')[0]
        const auth = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`
        const tokenResponse = await fetchFn(`https://ghcr.io/token?service=ghcr.io&scope=repository:${repo}:pull`, { headers: { Authorization: auth } })
        if (tokenResponse.status !== 200) return { status: tokenResponse.status }
        const { token } = await tokenResponse.json()
        const accept = 'application/vnd.oci.image.manifest.v1+json, application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.v2+json'
        return fetchFn(url, { method: 'HEAD', headers: { Authorization: `Bearer ${token}`, Accept: accept } })
    }
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
    const lookup = ghcrLookup({ user: process.env.GITHUB_ACTOR ?? OWNER, password: process.env.GITHUB_TOKEN ?? '' })
    const answer = await plan({ chartYaml: readFileSync(process.argv[2], 'utf-8'), lookup })
    console.log(JSON.stringify(answer))
    if (process.env.GITHUB_OUTPUT) {
        appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(answer).map(([key, value]) => `${key}=${value}\n`).join(''))
    }
}
