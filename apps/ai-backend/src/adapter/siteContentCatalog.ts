import { CatalogError } from '../core/error/catalog'
import { DocumentSummary, Section, SiteContent, SiteDocument } from '../core/entity/content'
import { ContentCatalog } from '../core/port/contentCatalog'

export interface SiteContentCatalogOptions {
    /** Where the site publishes content.json. */
    url: string
    /** Estimated tokens allowed in one section's text. */
    maxSectionTokens: number
    /** Give up on a fetch after this long. */
    timeoutMs?: number
}

interface IndexedSection extends Section {
    /** Lower-cased heading and text, searched as one string. */
    haystack: string
    headingHaystack: string
}

interface Snapshot {
    documents: DocumentSummary[]
    sections: IndexedSection[]
}

/**
 * ContentCatalog over the site's content.json, kept in memory with a keyword
 * index. `refresh` replaces the whole snapshot at once and keeps the previous
 * one when the fetch or the payload is bad, so readers never see a mix.
 */
export class SiteContentCatalog implements ContentCatalog {
    private snapshot: Snapshot | undefined

    constructor(private readonly options: SiteContentCatalogOptions) {}

    /** Never rejects: a failed refresh leaves the last good copy in place. */
    async refresh(): Promise<void> {
        try {
            const response = await fetch(this.options.url, {
                signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
            })
            if (response.status !== 200) return
            const content: unknown = await response.json()
            if (!isSiteContent(content)) return
            this.snapshot = buildSnapshot(content.documents, this.options.maxSectionTokens)
        } catch {
            // Network failure or invalid JSON: keep serving the last good copy.
        }
    }

    isReady(): boolean {
        return this.snapshot !== undefined
    }

    documents(): DocumentSummary[] {
        return this.snapshot?.documents ?? []
    }

    search(query: string, options: { slug?: string, limit: number }): Section[] {
        const words = [...new Set(query.toLowerCase().split(NON_WORD).filter(Boolean))]
        if (words.length === 0) return []
        const ranked: { section: IndexedSection, score: number }[] = []
        for (const section of this.snapshot?.sections ?? []) {
            if (options.slug !== undefined && section.slug !== options.slug) continue
            const score = scoreOf(section, words)
            if (score > 0) ranked.push({ section, score })
        }
        // Array.sort is stable, so ties keep document order.
        ranked.sort((a, b) => b.score - a.score)
        return ranked.slice(0, options.limit).map(({ section }) => toSection(section))
    }

    read(slug: string, heading?: string): Section[] {
        const inDocument = (this.snapshot?.sections ?? []).filter((section) => section.slug === slug)
        if (!this.snapshot?.documents.some((document) => document.slug === slug)) {
            throw new CatalogError('unknown-document', `No document "${slug}"`)
        }
        if (heading === undefined) return inDocument.map(toSection)
        const matches = inDocument.filter((section) => section.heading === heading)
        if (matches.length === 0) throw new CatalogError('unknown-section', `No section "${heading}" in "${slug}"`)
        return matches.map(toSection)
    }
}

const NON_WORD = /[^\p{L}\p{N}]+/u
const HEADING = /^#{1,6}\s+(.+?)\s*#*\s*$/
const FENCE = /^\s*(```|~~~)/

/** Distinct query words found, weighted above plain repeats, with heading hits counting extra. */
function scoreOf(section: IndexedSection, words: string[]): number {
    let score = 0
    for (const word of words) {
        const occurrences = section.haystack.split(word).length - 1
        if (occurrences > 0) score += 10 + Math.min(occurrences, 10)
        if (section.headingHaystack.includes(word)) score += 5
    }
    return score
}

function toSection({ slug, title, url, heading, text }: IndexedSection): Section {
    return { slug, title, url, heading, text }
}

function buildSnapshot(documents: SiteDocument[], maxSectionTokens: number): Snapshot {
    const sections = documents.flatMap((document) => splitSections(document, maxSectionTokens))
    return {
        sections,
        documents: documents.map(({ slug, title, url, date }) => ({
            slug,
            title,
            url,
            ...(date === undefined ? {} : { date }),
            headings: sections.filter((section) => section.slug === slug).map((section) => section.heading),
        })),
    }
}

/** Splits at markdown headings outside fenced code. Text before the first heading belongs to the title. */
function splitSections(document: SiteDocument, maxSectionTokens: number): IndexedSection[] {
    const raw: { heading: string, lines: string[] }[] = [{ heading: document.title, lines: [] }]
    let fenced = false
    for (const line of document.markdown.split('\n')) {
        if (FENCE.test(line)) fenced = !fenced
        const heading = fenced ? null : HEADING.exec(line)
        if (heading) raw.push({ heading: heading[1], lines: [] })
        else raw[raw.length - 1].lines.push(line)
    }
    const sections: IndexedSection[] = []
    for (const { heading, lines } of raw) {
        const text = capTokens(lines.join('\n').trim(), maxSectionTokens)
        if (text === '') continue
        sections.push({
            slug: document.slug,
            title: document.title,
            url: document.url,
            heading,
            text,
            haystack: `${heading}\n${text}`.toLowerCase(),
            headingHaystack: heading.toLowerCase(),
        })
    }
    return sections
}

/** Keeps the longest prefix within the budget: about 4 ASCII characters, or 1 other character, per token. */
function capTokens(text: string, maxTokens: number): string {
    let tokens = 0
    let end = 0
    for (const char of text) {
        tokens += char.charCodeAt(0) < 128 ? 0.25 : 1
        if (tokens > maxTokens) return text.slice(0, end).trimEnd()
        end += char.length
    }
    return text
}

function isSiteContent(value: unknown): value is SiteContent {
    if (typeof value !== 'object' || value === null) return false
    const { version, documents } = value as Record<string, unknown>
    return version === 1 && Array.isArray(documents) && documents.every((document) => {
        if (typeof document !== 'object' || document === null) return false
        const { slug, title, url, date, markdown } = document as Record<string, unknown>
        return typeof slug === 'string' && typeof title === 'string' && typeof url === 'string'
            && typeof markdown === 'string' && (date === undefined || typeof date === 'string')
    })
}
