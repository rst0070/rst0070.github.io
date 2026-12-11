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
 * The server numbers sources so that `[n]` is `citations[n - 1]`; the reader
 * sees them renumbered by first use, and only cited sources are listed.
 * Handles `[1]`, `[1, 2]`, `[Source 1]` and the `【1†source】` form gpt-oss
 * sometimes uses. Numbers with no citation are removed. Code spans and fenced
 * code (single or double backticks) are left alone, as are `[n](...)`, `[text][n]` and `[n]: url`, which are already links.
 */
export function renderCitations(markdown: string, citations: Citation[], finished: boolean): RenderedCitations {
    const cited: Citation[] = [];
    const linked = markdown
        .split(PROTECTED)
        .map((part, i) => (i % 2 === 1 ? part : linkMarkersInText(part, citations, cited)))
        .join('');

    if (cited.length > 0) return { markdown: linked, sources: cited, label: 'Sources' };
    return { markdown: linked, sources: finished ? citations : [], label: finished ? 'Searched' : 'Sources' };
}

// Text that must pass through untouched: fenced code (also an unfinished fence
// while it streams), code spans, reference-style links and their definitions.
const PROTECTED = /(```[\s\S]*?(?:```|(?![\s\S]))|``[^\n]*?``|`[^`\n]*`|\[(?![\d\s,]+\])[^[\]\n]+\]\[\d+\]|(?<=^|\n) {0,3}\[[^\]\n]+\]:[^\n]*)/;

const MARKER = /([ \t]?)(?:\[(?:[Ss]ource\s+)?(\d+(?:\s*,\s*\d+)*)\](?!\()|【(\d+(?:\s*,\s*\d+)*)(?:†[^】]*)?】)/g;
const REPEATED_LINK = /(\[\\\[\d+\\\]\]\([^\n]*?"\))\1+/g;

function linkMarkersInText(text: string, citations: Citation[], cited: Citation[]): string {
    return text
        .replace(MARKER, (marker: string, space: string, bracketed: string | undefined, lenticular: string | undefined, offset: number) => {
            const known = (bracketed ?? lenticular ?? '')
                .split(',')
                .map((n) => citations[Number(n.trim()) - 1])
                .filter((citation, i, all): citation is Citation => citation !== undefined && all.findIndex((c) => c?.slug === citation.slug) === i);
            if (known.length === 0) {
                // The space before a removed marker goes only before punctuation or at a line end.
                const next = text[offset + marker.length];
                return next !== undefined && !/[\n.,;:!?)\]]/.test(next) ? space : '';
            }

            const links = known.map((citation) => {
                if (!cited.some((c) => c.slug === citation.slug)) cited.push(citation);
                const title = citation.title.replace(/["\\]/g, '\\$&');
                return `[\\[${cited.findIndex((c) => c.slug === citation.slug) + 1}\\]](${encodeURI(citation.url)} "${title}")`;
            });
            return space + links.join('');
        })
        .replace(REPEATED_LINK, '$1');
}
