import { DocumentSummary, Section } from '../entity/content'

/**
 * The published documents, split into sections and searchable by keyword.
 * Reads see one consistent copy; only the implementation's own load/refresh
 * writes it.
 */
export interface ContentCatalog {
    documents(): DocumentSummary[]
    /** Ranked best first, possibly empty. Limited to one document when `slug` is given. */
    search(query: string, options: { slug?: string, limit: number }): Section[]
    /** A document's sections, or the one named by `heading`. Throws CatalogError. */
    read(slug: string, heading?: string): Section[]
    /** True once a first load has succeeded. */
    isReady(): boolean
}
