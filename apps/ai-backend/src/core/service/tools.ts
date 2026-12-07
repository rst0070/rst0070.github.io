import { Section } from '../entity/content'
import { ToolCall, ToolSpec } from '../entity/llm'
import { CatalogError } from '../error/catalog'
import { ContentCatalog } from '../port/contentCatalog'
import { formatSections } from './prompt'

export type ToolName = 'search' | 'read'

export const TOOLS: ToolSpec[] = [
    {
        name: 'search',
        description: 'Search the site\'s notes by keyword. Returns the best-matching sections.',
        parameters: {
            type: 'object',
            properties: {
                query: { type: 'string' },
                slug: { type: 'string', description: 'Limit the search to this document.' },
            },
            required: ['query'],
        },
    },
    {
        name: 'read',
        description: 'Read a document\'s sections, or just the section under one heading.',
        parameters: {
            type: 'object',
            properties: { slug: { type: 'string' }, heading: { type: 'string' } },
            required: ['slug'],
        },
    },
]

export interface ToolOutcome {
    /** The tool result text the model receives; an error is text too. */
    content: string
    /** The sections the model received, for citations. */
    sections: Section[]
}

export function runTool(call: ToolCall, catalog: ContentCatalog, searchLimit: number): ToolOutcome {
    const args = (typeof call.arguments === 'object' && call.arguments !== null ? call.arguments : {}) as Record<string, unknown>
    const failure = (reason: string): ToolOutcome => ({ content: `Error: ${reason}`, sections: [] })
    const optional = (value: unknown) => typeof value === 'string' && value !== '' ? value : undefined
    try {
        if (call.name === 'search') {
            if (typeof args.query !== 'string') return failure('`query` must be a string')
            const sections = catalog.search(args.query, { slug: optional(args.slug), limit: searchLimit })
            return { content: formatSections(sections), sections }
        }
        if (call.name === 'read') {
            if (typeof args.slug !== 'string') return failure('`slug` must be a string')
            const sections = catalog.read(args.slug, optional(args.heading))
            return { content: formatSections(sections), sections }
        }
        return failure(`unknown tool "${call.name}"`)
    } catch (error) {
        if (error instanceof CatalogError) return failure(error.code)
        throw error
    }
}
