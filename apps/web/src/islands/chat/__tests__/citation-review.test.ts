import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TurnView } from '../chat-panel';
import { renderCitations } from '../citations';
import type { Turn } from '../use-chat';

const cite = (slug: string) => ({ slug, title: `Note ${slug.toUpperCase()}`, url: `/notes/${slug}` });
const [a, b] = [cite('a'), cite('b')];

describe('renderCitations protects what is already markup', () => {
    it('leaves reference-style links and their definitions alone', () => {
        const text = 'See [the docs][1] and [Note][2].\n\n[1]: https://x.example\n  [2]: https://y.example';

        expect(renderCitations(text, [a, b], true).markdown).toBe(text);
    });

    it('leaves double-backtick code spans alone and accepts [source n]', () => {
        const out = renderCitations('``x[1] `y` [1]`` then [source 2]', [a, b], true);

        expect(out.markdown).toBe('``x[1] `y` [1]`` then [\\[1\\]](/notes/b "Note B")');
        expect(out.sources).toEqual([b]);
    });

    it('links a source once when its marker repeats', () => {
        const out = renderCitations('Yes [1][1] and [1, 1].', [a], true);

        expect(out.markdown).toBe('Yes [\\[1\\]](/notes/a "Note A") and [\\[1\\]](/notes/a "Note A").');
        expect(out.sources).toEqual([a]);
    });

    it('drops the space before a removed marker only ahead of punctuation or a line end', () => {
        expect(renderCitations('a [7]b, c [8].\nd [9]\ne', [a], true).markdown).toBe('a b, c.\nd\ne');
    });
});

describe('TurnView sources', () => {
    it('puts the tooltip title and the Sources label in the markup', () => {
        const turn: Turn = { id: 1, role: 'assistant', content: 'Yes [1].', citations: [a], status: 'done' };
        const html = renderToStaticMarkup(createElement(TurnView, { turn, scopedToPage: false }));

        expect(html).toContain('title="Note A"');
        expect(html).toContain('aria-label="Sources"');
        expect(html).toContain('<p class="chat-status">Sources</p>');
    });

    it('shows a Searched caption and list for a stopped answer without markers', () => {
        const turn: Turn = { id: 1, role: 'assistant', content: 'Partial answer', citations: [a, b], status: 'stopped' };
        const html = renderToStaticMarkup(createElement(TurnView, { turn, scopedToPage: false }));

        expect(html).toContain('<p class="chat-status">Searched</p>');
        expect(html).toContain('aria-label="Searched"');
        expect(html).toContain('Note B');
    });
});
