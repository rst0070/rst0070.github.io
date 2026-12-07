import { json } from '../respond'

export interface HealthRouteDeps {
    /** True once the catalog has loaded at least once. */
    isReady(): boolean
}

/** Alive while the process answers; says nothing about the catalog. */
export async function handleHealthz(): Promise<Response> {
    return json({ ok: true })
}

export async function handleReadyz(_request: Request, deps: HealthRouteDeps): Promise<Response> {
    if (!deps.isReady()) return json({ error: 'not-ready' }, 503)
    return json({ ok: true })
}
