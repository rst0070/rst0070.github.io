import { Section } from '../entity/content'
import { ToolCall, ToolSpec } from '../entity/llm'
import { CatalogError } from '../error/catalog'
import { ContentCatalog } from '../port/contentCatalog'
import { ChatPolicy } from '../config'
import { estimateTokens } from './tokens'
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
export function runTool(call: ToolCall, catalog: ContentCatalog, log: CitationLog, policy: Pick<ChatPolicy, 'topK' | 'maxToolResultTokens'>, pinnedPage?: string): string {
    const args = (typeof call.arguments === 'object' && call.arguments !== null ? call.arguments : {}) as Record<string, unknown>
    const optional = (value: unknown) => typeof value === 'string' && value !== '' ? value : undefined
    let sections: Section[]
    try {
        if (call.name === 'search') {
            if (typeof args.query !== 'string') return 'Error: `query` must be a string'
            sections = catalog.search(args.query, { slug: pinnedPage ?? optional(args.slug), limit: policy.topK })
        } else if (call.name === 'read') {
            if (typeof args.slug !== 'string') return 'Error: `slug` must be a string'
            if (pinnedPage !== undefined && args.slug !== pinnedPage) return `Error: out-of-scope, only "${pinnedPage}" can be read`
            sections = catalog.read(args.slug, optional(args.heading))
        } else {
            return `Error: unknown tool "${call.name}"`
        }
    } catch (error) {
        if (error instanceof CatalogError) return `Error: ${error.code}`
        throw error
    }
    const { shown, cut } = fitSections(sections, policy.maxToolResultTokens)
    log.add(shown)
    const note = cut.length === 0 ? '' : `\n\n(Cut to fit. Not shown, read by heading: ${cut.join(' | ')})`
    return formatSections(shown, (slug) => log.number(slug)) + note
}

/** The leading sections that fit `maxTokens` (the first always), and `slug > heading` of the rest. */
export function fitSections(sections: Section[], maxTokens: number): { shown: Section[], cut: string[] } {
    let tokens = 0
    const shown = sections.filter((section, i) => (tokens += estimateTokens(section.text)) <= maxTokens || i === 0)
    return { shown, cut: sections.slice(shown.length).map((s) => `${s.slug} > ${s.heading}`) }
}
