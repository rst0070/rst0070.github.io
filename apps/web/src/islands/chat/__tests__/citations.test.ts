import { describe, expect, it } from 'vitest';
import { renderCitations } from '../citations';

const cite = (slug: string) => ({ slug, title: `Note ${slug.toUpperCase()}`, url: `/notes/${slug}` });
const [a, b, c] = [cite('a'), cite('b'), cite('c')];
const link = (n: number, target: typeof a) => `[\\[${n}\\]](${target.url} "${target.title}")`;

describe('renderCitations', () => {
    it('chat_scope_citations__ac_10 renumbers markers by first use and lists only cited sources', () => {
        const out = renderCitations('X [3]. Y [1]. Z [3].', [a, b, c], true);

        expect(out.markdown).toBe(`X ${link(1, c)}. Y ${link(2, a)}. Z ${link(1, c)}.`);
        expect(out.sources).toEqual([c, a]);
        expect(out.label).toBe('Sources');
    });

    it('chat_scope_citations__ac_11 lists everything searched when a finished answer cites nothing', () => {
        const out = renderCitations('No markers here.', [a, b], true);

        expect(out.markdown).toBe('No markers here.');
        expect(out.sources).toEqual([a, b]);
        expect(out.label).toBe('Searched');
    });

    it('chat_scope_citations__ac_12 links every marker form, drops unknown numbers, leaves code and links alone', () => {
        const text = 'P [1][2]. Q [Source 2]. R 【1†source】. S [7]. `xs[1]` [1](https://x.example)';
        const out = renderCitations(text, [a, b], true);

        expect(out.markdown).toBe(
            `P ${link(1, a)}${link(2, b)}. Q ${link(2, b)}. R ${link(1, a)}. S. \`xs[1]\` [1](https://x.example)`,
        );
        expect(out.sources).toEqual([a, b]);
    });

    it('lists no sources while an answer without markers is still streaming', () => {
        expect(renderCitations('Partial', [a, b], false).sources).toEqual([]);
    });

    it('leaves fenced code and an unfinished fence alone', () => {
        const out = renderCitations('Before [1]\n```py\nx = y[1]', [a], false);

        expect(out.markdown).toBe(`Before ${link(1, a)}\n\`\`\`py\nx = y[1]`);
    });
});
