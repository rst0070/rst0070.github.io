import { ChatScope } from '../entity/chat'
import { DocumentSummary, Section } from '../entity/content'

/** Sections as the model reads them, each headed with its document's citation number. */
export function formatSections(sections: Section[], numberOf: (slug: string) => number): string {
    if (sections.length === 0) return '(no matching sections)'
    return sections
        .map((s) => `### [${numberOf(s.slug)}] ${s.title} > ${s.heading} (${s.url}, slug: ${s.slug})\n\n${s.text}`)
        .join('\n\n---\n\n')
}

/** Tells the model which sections were left out (`slug > heading`), so it can `read` them by heading. */
export function cutNote(cut: string[]): string {
    return cut.length === 0 ? '' : `\n\n(Cut to fit. Not shown, read by heading: ${cut.join(' | ')})`
}

/**
 * The turn's only system message: document list and the sections in context.
 * In page scope `documents` holds just the page and `sections` is the page
 * itself, with `notShown` naming the headings that did not fit.
 */
export function buildSystemPrompt(
    documents: DocumentSummary[],
    sections: Section[],
    numberOf: (slug: string) => number,
    options: { scope: ChatScope, page?: string, tools: boolean, notShown?: string[] },
): string {
    const pageScope = options.scope === 'page'
    const rules = [
        'You answer questions about rst0070.github.io, the personal site of Wonbin Kim (rst0070): its notes and the portfolio.',
        'Rules:',
        pageScope
            ? `- Answer only from the page below${options.tools ? ' (the search and read tools see only this page)' : ''}. If the page does not cover the question, say that this page does not cover it instead of answering from anywhere else.`
            : `- Answer only from the site's content${options.tools ? ', using the search and read tools to find more of it' : ''}. If it does not cover the question, say so plainly instead of guessing.`,
        '- Reply in the language of the user\'s latest message.',
        '- Cite sources with the number in their heading, like [1], one marker right after the statement it supports. Do not append a list of sources.',
        '- Keep answers concise.',
    ]
    const current = documents.find((doc) => doc.slug === options.page)
    if (current !== undefined) {
        rules.push(`- The reader is on the page "${current.title}" (${current.url}), slug ${current.slug}. "This note" or "this post" means that page.`)
    }
    const list = documents.map((doc) =>
        `- ${doc.slug}: ${doc.title}${doc.date === undefined ? '' : ` (${doc.date})`} [${doc.headings.join(' | ')}]`)
    return [
        ...rules, '', 'Documents:', ...list, '',
        pageScope ? 'The page:' : 'Sections found for the question:', '',
        formatSections(sections, numberOf) + cutNote(options.notShown ?? []),
    ].join('\n')
}
