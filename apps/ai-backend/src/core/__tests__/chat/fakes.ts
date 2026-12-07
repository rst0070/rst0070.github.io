import { DocumentSummary, Section } from '../../entity/content'
import { CompletionParams, ToolCall } from '../../entity/llm'
import { CatalogError } from '../../error/catalog'
import { ContentCatalog } from '../../port/contentCatalog'
import { LlmPort } from '../../port/llm'

const section = (slug: string, heading: string, text: string): Section => ({
    slug, title: `Note ${slug.toUpperCase()}`, url: `/notes/${slug}`, heading, text,
})

export const SECTIONS: Section[] = [
    section('a', 'Intro', 'alpha text'),
    section('b', 'Intro', 'beta text'),
    section('c', 'Intro', 'gamma text'),
]

/** Three documents; `search` returns every section (of one document when `slug` is given). */
export class FakeCatalog implements ContentCatalog {
    readonly searches: { query: string, slug?: string }[] = []

    constructor(private readonly preSearch: string[] = ['a', 'b', 'c']) {}

    documents(): DocumentSummary[] {
        return SECTIONS.map(({ slug, title, url }) => ({ slug, title, url, date: '2024-01-01', headings: ['Intro'] }))
    }

    search(query: string, options: { slug?: string, limit: number }): Section[] {
        this.searches.push({ query, slug: options.slug })
        return SECTIONS.filter((s) => options.slug === undefined ? this.preSearch.includes(s.slug) : s.slug === options.slug)
    }

    read(slug: string, heading?: string): Section[] {
        const found = SECTIONS.filter((s) => s.slug === slug)
        if (found.length === 0) throw new CatalogError('unknown-document')
        const wanted = found.filter((s) => heading === undefined || s.heading === heading)
        if (wanted.length === 0) throw new CatalogError('unknown-section')
        return wanted
    }

    isReady(): boolean {
        return true
    }
}

type Step = { kind: 'tool-calls', calls: ToolCall[] } | { kind: 'text', deltas: string[] }

/** Answers each call from `script(callIndex, params)`, and records the calls. */
export class ScriptedLlm implements LlmPort {
    readonly calls: CompletionParams[] = []
    /** True once any answer text has been pulled. */
    consumed = false

    constructor(private readonly script: (index: number, params: CompletionParams) => Step) {}

    async stream(params: CompletionParams) {
        const step = this.script(this.calls.length, params)
        this.calls.push({ ...params, messages: [...params.messages] })
        if (step.kind === 'tool-calls') return step
        const markConsumed = () => { this.consumed = true }
        return { kind: 'text' as const, deltas: (async function* () {
            markConsumed()
            yield* step.deltas
        })() }
    }
}

export const call = (id: string, name: string, args: unknown): Step => ({ kind: 'tool-calls', calls: [{ id, name, arguments: args }] })
export const text = (...deltas: string[]): Step => ({ kind: 'text', deltas })
