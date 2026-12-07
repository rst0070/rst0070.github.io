import { ContentCatalog } from '../core/port/contentCatalog'
import { DocumentSummary, Section } from '../core/entity/content'

export interface SiteContentCatalogOptions {
    url: string
    maxSectionTokens: number
}

export class SiteContentCatalog implements ContentCatalog {
    constructor(readonly options: SiteContentCatalogOptions) {}

    async refresh(): Promise<void> {}

    documents(): DocumentSummary[] {
        return []
    }

    search(query: string, options: { slug?: string, limit: number }): Section[] {
        void [query, options]
        return []
    }

    read(slug: string, heading?: string): Section[] {
        void [slug, heading]
        return []
    }

    isReady(): boolean {
        return false
    }
}
