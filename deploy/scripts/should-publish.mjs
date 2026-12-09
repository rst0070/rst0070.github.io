// Decides what the release workflow must publish. The version comes from the
// git tag (blog-ai-backend/vX.Y.Z); Chart.yaml holds only a placeholder. A
// published artifact is never overwritten: the image and the chart are each
// pushed only if that version is absent from GHCR, so a re-run after a partial
// failure finishes the missing piece and a re-pushed tag publishes nothing.
//
//   node deploy/scripts/should-publish.mjs blog-ai-backend/v0.1.2
//
// Prints the decision as JSON and, under GitHub Actions, as step outputs.
import { appendFileSync } from 'node:fs'

const OWNER = 'rst0070'
const IMAGE_REPO = `${OWNER}/blog-ai-backend`
const CHART_REPO = `${OWNER}/charts/blog-ai-backend`
const TAG_PREFIX = 'blog-ai-backend/v'
// Strict semver with an optional pre-release; no build metadata, since "+" is
// not allowed in an image tag.
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/

export function versionFromTag(ref) {
    const version = ref?.startsWith(TAG_PREFIX) ? ref.slice(TAG_PREFIX.length) : undefined
    if (!version || !SEMVER.test(version)) throw new Error(`release tag must be ${TAG_PREFIX}X.Y.Z, got "${ref}"`)
    return version
}

// lookup(url) answers { status } for a manifest URL. Only 200 (present) and
// 404 (absent) are answers; anything else, a 401 from broken auth included, throws.
async function exists(lookup, repo, tag) {
    const url = `https://ghcr.io/v2/${repo}/manifests/${tag}`
    const { status } = await lookup(url)
    if (status !== 200 && status !== 404) throw new Error(`unexpected registry answer ${status} for ${url}`)
    return status === 200
}

export async function plan({ ref, lookup }) {
    const version = versionFromTag(ref)
    const publishImage = !(await exists(lookup, IMAGE_REPO, version))
    const publishChart = !(await exists(lookup, CHART_REPO, version))
    return {
        publishImage,
        publishChart,
        version,
        image: `ghcr.io/${IMAGE_REPO}:${version}`,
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
    const answer = await plan({ ref: process.argv[2], lookup })
    console.log(JSON.stringify(answer))
    if (process.env.GITHUB_OUTPUT) {
        appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(answer).map(([key, value]) => `${key}=${value}\n`).join(''))
    }
}
