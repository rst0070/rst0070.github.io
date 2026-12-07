import { Section } from '../entity/content'
import { ToolCall, ToolSpec } from '../entity/llm'
import { CatalogError } from '../error/catalog'
import { ContentCatalog } from '../port/contentCatalog'
import { ChatPolicy } from '../config'
import { estimateTokens } from './chunking'
import { CitationLog } from './citationLog'
import { formatSections } from './prompt'

export const TOOLS: ToolSpec[] = [
    {
        name: 'search',
        description: 'Search the notes by keyword; returns the best sections.',
        parameters: {
            type: 'object',
            properties: {
                query: { type: 'string' },
                slug: { type: 'string' },
            },
            required: ['query'],
        },
    },
    {
        name: 'read',
        description: 'Read a document, or just the section under one heading.',
        parameters: {
            type: 'object',
            properties: { slug: { type: 'string' }, heading: { type: 'string' } },
            required: ['slug'],
        },
    },
]

/**
 * Runs one call and returns the tool result text, errors included. The
 * sections that fit `maxToolResultTokens` are shown and join `log`; the
 * headings of the rest are listed, so the model can `read` them.
 */
export function runTool(call: ToolCall, catalog: ContentCatalog, log: CitationLog, policy: Pick<ChatPolicy, 'topK' | 'maxToolResultTokens'>): string {
    const args = (typeof call.arguments === 'object' && call.arguments !== null ? call.arguments : {}) as Record<string, unknown>
    const optional = (value: unknown) => typeof value === 'string' && value !== '' ? value : undefined
    let sections: Section[]
    try {
        if (call.name === 'search') {
            if (typeof args.query !== 'string') return 'Error: `query` must be a string'
            sections = catalog.search(args.query, { slug: optional(args.slug), limit: policy.topK })
        } else if (call.name === 'read') {
            if (typeof args.slug !== 'string') return 'Error: `slug` must be a string'
            sections = catalog.read(args.slug, optional(args.heading))
        } else {
            return `Error: unknown tool "${call.name}"`
        }
    } catch (error) {
        if (error instanceof CatalogError) return `Error: ${error.code}`
        throw error
    }
    let tokens = 0
    const shown = sections.filter((section, i) => (tokens += estimateTokens(section.text)) <= policy.maxToolResultTokens || i === 0)
    const cut = sections.slice(shown.length)
    log.add(shown)
    const note = cut.length === 0 ? '' : `\n\n(Cut to fit. Not shown, read by heading: ${cut.map((s) => `${s.slug} > ${s.heading}`).join(' | ')})`
    return formatSections(shown, (slug) => log.number(slug)) + note
}
