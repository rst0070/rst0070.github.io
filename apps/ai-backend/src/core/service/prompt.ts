import { DocumentSummary, Section } from '../entity/content'

/** Sections as the model reads them: in the system prompt and in tool results. */
export function formatSections(sections: Section[]): string {
    if (sections.length === 0) return '(no matching sections)'
    return sections
        .map((s) => `### ${s.title} > ${s.heading} (${s.url}, slug: ${s.slug})\n\n${s.text}`)
        .join('\n\n---\n\n')
}

/**
 * The only system message of a chat turn. The document list and the
 * pre-search results go here, so the client's messages reach the model
 * unchanged.
 */
export function buildSystemPrompt(documents: DocumentSummary[], preSearch: Section[], scope: { slug?: string }): string {
    const rules = [
        'You answer questions about rst0070.github.io, the personal site of Wonbin Kim (rst0070): its notes and the portfolio.',
        '',
        'Rules:',
        '- Answer only from the site\'s content. Use the search and read tools to find more of it. If it does not cover the question, say so plainly instead of guessing.',
        '- Reply in the language of the user\'s latest message.',
        '- Name the note you draw on by its title.',
        '- Keep answers concise.',
    ]
    const current = documents.find((doc) => doc.slug === scope.slug)
    if (current !== undefined) {
        rules.push(`- The reader is on the page "${current.title}" (${current.url}), slug ${current.slug}. "This note" or "this post" means that page.`)
    }
    const list = documents.map((doc) =>
        `- ${doc.slug}: ${doc.title}${doc.date === undefined ? '' : ` (${doc.date})`} [${doc.headings.join(' | ')}]`)
    return [...rules, '', 'Documents:', ...list, '', 'Sections found for the question:', '', formatSections(preSearch)].join('\n')
}
