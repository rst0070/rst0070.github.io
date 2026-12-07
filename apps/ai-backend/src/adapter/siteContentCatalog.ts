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
    /** Told why a refresh kept the old copy. Defaults to console.error. */
    onError?: (reason: string) => void
}

interface IndexedSection extends Section {
    /** Whole lower-cased words of the text and heading, with counts. */
    words: Map<string, number>
    headingWords: Set<string>
    /** Character bigrams of the Hangul words, for particle-tolerant Korean matching. */
    grams: Set<string>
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

    /**
     * Never rejects: a failed refresh leaves the last good copy in place, tells
     * `onError` why and returns false.
     */
    async refresh(): Promise<boolean> {
        try {
            const response = await fetch(this.options.url, {
                signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
            })
            if (response.status !== 200) return this.fail(`status ${response.status}`)
            const content: unknown = await response.json()
            if (!isSiteContent(content)) return this.fail('invalid content.json')
            this.snapshot = buildSnapshot(content.documents, this.options.maxSectionTokens)
            return true
        } catch (error) {
            return this.fail(error instanceof Error ? error.message : String(error))
        }
    }

    private fail(reason: string): false {
        const message = `content refresh from ${this.options.url} failed (${reason}); keeping the last good copy`
        ;(this.options.onError ?? console.error)(message)
        return false
    }

    isReady(): boolean {
        return this.snapshot !== undefined
    }

    documents(): DocumentSummary[] {
        return (this.snapshot?.documents ?? []).map((document) => ({ ...document, headings: [...document.headings] }))
    }

    search(query: string, options: { slug?: string, limit: number }): Section[] {
        const words = [...new Set(tokenize(query))]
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
        const match = inDocument.find((section) => section.heading === heading)
        if (!match) throw new CatalogError('unknown-section', `No section "${heading}" in "${slug}"`)
        return [toSection(match)]
    }
}

const NON_WORD = /[^\p{L}\p{N}]+/u
const HANGUL = /[\u3131-\u318e\uac00-\ud7a3]/
const HEADING = /^#{1,6}\s+(.+?)\s*#*\s*$/
const FENCE = /^\s*(```|~~~)/
const STOPWORDS = new Set(['the', 'is', 'are', 'was', 'of', 'to', 'in', 'on', 'and', 'or', 'an', 'it', 'do', 'what', 'how', 'this', 'that'])
/** A Hangul query word matches by bigrams when at least this share of them occur in the section. */
const MIN_GRAM_SHARE = 0.5

/** Lower-cased whole words, without one-character words and stopwords. */
function tokenize(text: string): string[] {
    return text.toLowerCase().split(NON_WORD).filter((word) => word.length > 1 && !STOPWORDS.has(word))
}

function bigrams(word: string): string[] {
    return Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2))
}

/** Per query word: whole-word hits (10 plus repeats), or the Hangul bigram share, plus a heading bonus. */
function scoreOf(section: IndexedSection, words: string[]): number {
    let score = 0
    for (const word of words) {
        const count = section.words.get(word) ?? 0
        if (count > 0) score += 10 + Math.min(count, 10)
        else if (HANGUL.test(word)) {
            const grams = bigrams(word)
            const share = grams.filter((gram) => section.grams.has(gram)).length / grams.length
            if (share >= MIN_GRAM_SHARE) score += 10 * share
        }
        if (section.headingWords.has(word)) score += 5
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
    const used = new Set<string>()
    for (const { heading, lines } of raw) {
        splitToCap(lines.join('\n').trim(), maxSectionTokens).forEach((text, part) => {
            const unique = uniqueHeading(part === 0 ? heading : `${heading} (${part + 1})`, used)
            const words = new Map<string, number>()
            for (const word of tokenize(`${unique}\n${text}`)) words.set(word, (words.get(word) ?? 0) + 1)
            sections.push({
                slug: document.slug,
                title: document.title,
                url: document.url,
                heading: unique,
                text,
                words,
                headingWords: new Set(tokenize(unique)),
                grams: new Set([...words.keys()].filter((word) => HANGUL.test(word)).flatMap(bigrams)),
            })
        })
    }
    return sections
}

/** `Name`, then `Name (2)`, `Name (3)`... so a heading names one section of its document. */
function uniqueHeading(heading: string, used: Set<string>): string {
    let candidate = heading
    for (let n = 2; used.has(candidate); n++) candidate = `${heading} (${n})`
    used.add(candidate)
    return candidate
}

/** Splits text into consecutive parts within the token budget, preferably at a line or word break. */
function splitToCap(text: string, maxTokens: number): string[] {
    const parts: string[] = []
    let rest = text
    while (rest !== '') {
        let tokens = 0
        let end = 0
        for (const char of rest) {
            tokens += char.charCodeAt(0) < 128 ? 0.25 : 1
            if (tokens > maxTokens) break
            end += char.length
        }
        if (end < rest.length) {
            const head = rest.slice(0, end)
            const cut = Math.max(head.lastIndexOf('\n'), head.lastIndexOf(' '))
            if (cut > end / 2) end = cut
        }
        if (end === 0) end = rest.codePointAt(0)! > 0xffff ? 2 : 1
        parts.push(rest.slice(0, end).trim())
        rest = rest.slice(end).trim()
    }
    return parts
}

function isSiteContent(value: unknown): value is SiteContent {
    if (typeof value !== 'object' || value === null) return false
    const { version, documents } = value as Record<string, unknown>
    const valid = version === 1 && Array.isArray(documents) && documents.length > 0 && documents.every((document) => {
        if (typeof document !== 'object' || document === null) return false
        const { slug, title, url, date, markdown } = document as Record<string, unknown>
        return typeof slug === 'string' && typeof title === 'string' && typeof url === 'string'
            && typeof markdown === 'string' && (date === undefined || typeof date === 'string')
    })
    // Duplicate slugs would merge two documents' sections in `read`.
    return valid && new Set((documents as SiteDocument[]).map((document) => document.slug)).size === documents.length
}
