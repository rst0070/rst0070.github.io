import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { streamChat } from '../chat-api';
import { TurnView } from '../chat-panel';
import type { Turn } from '../use-chat';

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('widget status line', () => {
    it('chat_live_stream__ac_9 reports a status once, between the deltas', async () => {
        const body = [['delta', { text: 'a' }], ['status', { tool: 'search' }], ['delta', { text: 'b' }], ['done', {}]]
            .map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
            .join('');
        vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })));
        const seen: string[] = [];
        await streamChat({
            apiUrl: 'https://ai.example',
            messages: [{ role: 'user', content: 'hi' }],
            signal: new AbortController().signal,
            onCitations: () => {},
            onDelta: (text) => seen.push(`delta:${text}`),
            onStatus: () => seen.push('status'),
        } as Parameters<typeof streamChat>[0]);
        expect(seen).toEqual(['delta:a', 'status', 'delta:b']);
    });

    it('chat_live_stream__ac_10 shows Searching the site after the text until the next delta', () => {
        const turn = { id: 1, role: 'assistant', content: 'Let me check.', citations: [], status: 'streaming' } as Turn;
        const render = (t: Turn) => renderToStaticMarkup(createElement(TurnView, { turn: t, scopedToPage: false }));

        const searching = render({ ...turn, searching: true } as Turn);
        expect(searching).toContain('Searching the site…');
        expect(searching.indexOf('Let me check.')).toBeLessThan(searching.indexOf('Searching the site…'));

        // The next delta arrives: the hook clears the flag and appends text.
        expect(render({ ...turn, content: 'Let me check.Answer.', searching: false } as Turn)).not.toContain('Searching the site…');
    });
});
