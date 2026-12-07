import { DocumentSummary, Section } from '../entity/content'

/** Sections as the model reads them, each headed with its document's citation number. */
export function formatSections(sections: Section[], numberOf: (slug: string) => number): string {
    if (sections.length === 0) return '(no matching sections)'
    return sections
        .map((s) => `### [${numberOf(s.slug)}] ${s.title} > ${s.heading} (${s.url}, slug: ${s.slug})\n\n${s.text}`)
        .join('\n\n---\n\n')
}

/** The turn's only system message: document list and pre-search results. */
export function buildSystemPrompt(
    documents: DocumentSummary[],
    preSearch: Section[],
    numberOf: (slug: string) => number,
    scope: { slug?: string, tools: boolean },
): string {
    const rules = [
        'You answer questions about rst0070.github.io, the personal site of Wonbin Kim (rst0070): its notes and the portfolio.',
        'Rules:',
        `- Answer only from the site's content${scope.tools ? ', using the search and read tools to find more of it' : ''}. If it does not cover the question, say so plainly instead of guessing.`,
        '- Reply in the language of the user\'s latest message.',
        '- Cite sources by the number in their heading, like [1], right after the statement they support.',
        '- Keep answers concise.',
    ]
    const current = documents.find((doc) => doc.slug === scope.slug)
    if (current !== undefined) {
        rules.push(`- The reader is on the page "${current.title}" (${current.url}), slug ${current.slug}. "This note" or "this post" means that page.`)
    }
    const list = documents.map((doc) =>
        `- ${doc.slug}: ${doc.title}${doc.date === undefined ? '' : ` (${doc.date})`} [${doc.headings.join(' | ')}]`)
    return [...rules, '', 'Documents:', ...list, '', 'Sections found for the question:', '', formatSections(preSearch, numberOf)].join('\n')
}
