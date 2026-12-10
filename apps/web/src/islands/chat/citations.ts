import { Citation } from './chat-api';

export interface RenderedCitations {
    /** The answer with every source marker turned into a link to the cited page. */
    markdown: string;
    /** The sources to list under the answer, in the order the answer first cites them. */
    sources: Citation[];
    /** `Searched` when the finished answer cites nothing, so the list is what was looked at. */
    label: 'Sources' | 'Searched';
}

/**
 * Turns source markers in an answer into Markdown links to the cited page.
 * The Worker numbers sources so that `[n]` is `citations[n - 1]`; the reader
 * sees them renumbered by first use, and only cited sources are listed.
 * Handles `[1]`, `[1, 2]`, `[Source 1]` and the `【1†source】` form gpt-oss
 * sometimes uses. Numbers with no citation are removed. Code spans and fenced
 * code are left alone, as is `[n](...)`, which is already a link.
 */
export function renderCitations(markdown: string, citations: Citation[], finished: boolean): RenderedCitations {
    const cited: Citation[] = [];
    const linked = markdown
        .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
        .map((part, i) => (i % 2 === 1 ? part : linkMarkersInText(part, citations, cited)))
        .join('');

    if (cited.length > 0) return { markdown: linked, sources: cited, label: 'Sources' };
    return { markdown: linked, sources: finished ? citations : [], label: finished ? 'Searched' : 'Sources' };
}

const MARKER = /([ \t]?)(?:\[(?:Source\s+)?(\d+(?:\s*,\s*\d+)*)\](?!\()|【(\d+(?:\s*,\s*\d+)*)(?:†[^】]*)?】)/g;

function linkMarkersInText(text: string, citations: Citation[], cited: Citation[]): string {
    return text.replace(MARKER, (_marker: string, space: string, bracketed?: string, lenticular?: string) => {
        const known = (bracketed ?? lenticular ?? '')
            .split(',')
            .map((n) => citations[Number(n.trim()) - 1])
            .filter((citation): citation is Citation => citation !== undefined);
        if (known.length === 0) return '';

        const links = known.map((citation) => {
            if (!cited.includes(citation)) cited.push(citation);
            const title = citation.title.replace(/["\\]/g, '\\$&');
            return `[\\[${cited.indexOf(citation) + 1}\\]](${encodeURI(citation.url)} "${title}")`;
        });
        return space + links.join('');
    });
}
