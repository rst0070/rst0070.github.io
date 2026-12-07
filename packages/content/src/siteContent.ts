import { findAllNotes, readPortfolio } from './node'

export type SiteDocument = { slug: string; title: string; url: string; date?: string; markdown: string }
export type SiteContent = { version: 1; documents: SiteDocument[] }

function firstHeading(markdown: string, fallback: string): string {
    return /^#\s+(.+)$/m.exec(markdown)?.[1].trim() ?? fallback
}

/**
 * The documents the chat backend may read (published as /ai/content.json):
 * every published note, then the English and Korean portfolios. Same set of
 * pages the site renders, so a `_` draft is never in it.
 */
export function findSiteContent(contentRoot: string): SiteContent {
    const notes: SiteDocument[] = findAllNotes(contentRoot)
        .map((note) => ({
            slug: note.slug,
            title: note.metadata.title,
            url: `/notes/${note.slug}`,
            date: note.metadata.date,
            markdown: note.content,
        }))
        .sort((a, b) => a.slug.localeCompare(b.slug))
    const portfolios: [string, string, string][] = [
        ['portfolio', 'en', '/portfolio'],
        ['portfolio-ko', 'ko', '/ko/portfolio'],
    ]
    const documents = portfolios.map(([slug, lang, url]) => {
        const markdown = readPortfolio(contentRoot, lang)
        return { slug, title: firstHeading(markdown, slug), url, markdown }
    })
    return { version: 1, documents: [...notes, ...documents] }
}
