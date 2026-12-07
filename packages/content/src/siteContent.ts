export type SiteDocument = { slug: string; title: string; url: string; date?: string; markdown: string }
export type SiteContent = { version: 1; documents: SiteDocument[] }

export function findSiteContent(_contentRoot: string): SiteContent {
    return { version: 1, documents: [] }
}
