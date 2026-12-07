/**
 * Refreshes `catalog` every `periodMs`, and every `retryMs` (when shorter)
 * until the first load has succeeded. `refresh` never rejects and a failed one
 * keeps the last good copy, so the loop only decides when to ask again.
 * Returns a function that stops it.
 */
export function startRefreshLoop(
    catalog: { refresh(): Promise<boolean>, isReady(): boolean },
    periodMs: number,
    retryMs = 10_000,
): () => void {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async (): Promise<void> => {
        await catalog.refresh().catch(() => false)
        if (stopped) return
        timer = setTimeout(() => void tick(), catalog.isReady() ? periodMs : Math.min(periodMs, retryMs))
    }
    void tick()
    return () => {
        stopped = true
        clearTimeout(timer)
    }
}
