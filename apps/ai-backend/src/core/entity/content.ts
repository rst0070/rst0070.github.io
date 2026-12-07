/** One published page as the site's content.json lists it. */
export interface SiteDocument {
    slug: string
    title: string
    /** Site-relative, like "/notes/<slug>" or "/portfolio". */
    url: string
    /** YYYY-MM-DD, notes only. */
    date?: string
    /** The body, frontmatter stripped. */
    markdown: string
}

export interface SiteContent {
    version: 1
    documents: SiteDocument[]
}

export interface DocumentSummary {
    slug: string
    title: string
    url: string
    date?: string
    headings: string[]
}

/** A heading-delimited part of a document. */
export interface Section {
    slug: string
    title: string
    url: string
    heading: string
    text: string
}
