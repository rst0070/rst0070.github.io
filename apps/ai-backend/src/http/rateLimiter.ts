/** A counter per key over a fixed period. */
export interface RateLimiter {
    limit(options: { key: string }): Promise<{ success: boolean }>
}

// Past this many keys, windows that have ended are swept, so a stream of new
// keys cannot grow the map without bound.
const SWEEP_ABOVE_KEYS = 1000

/**
 * Allows `max` calls per key in each `windowMs` window, counted in this
 * process. One replica needs no shared store.
 */
export class InProcessRateLimiter implements RateLimiter {
    private readonly windows = new Map<string, { start: number, count: number }>()

    constructor(
        private readonly max = 5,
        private readonly windowMs = 60_000,
        private readonly now: () => number = Date.now,
    ) {}

    async limit({ key }: { key: string }): Promise<{ success: boolean }> {
        const now = this.now()
        if (this.windows.size > SWEEP_ABOVE_KEYS) this.sweep(now)
        let window = this.windows.get(key)
        if (window === undefined || now - window.start >= this.windowMs) {
            window = { start: now, count: 0 }
            this.windows.set(key, window)
        }
        window.count++
        return { success: window.count <= this.max }
    }

    private sweep(now: number): void {
        for (const [key, window] of this.windows) {
            if (now - window.start >= this.windowMs) this.windows.delete(key)
        }
    }
}
