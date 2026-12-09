import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { chatRequest } from '../chat-api';
import { ChatPanel, TurnView } from '../chat-panel';
import { resumeOn } from '../persisted-chat';
import { Chat, requestFor, Turn } from '../use-chat';

const answer = (id: number, content: string, status: 'done' | 'error' = 'done'): Turn => ({
    id,
    role: 'assistant',
    content,
    citations: [],
    status,
});

const panel = (turns: Turn[], pageSlug: string | undefined, scope: 'page' | 'site') => {
    const chat: Chat = { turns, streaming: false, send: () => {}, retry: () => {}, stop: () => {}, reset: () => {}, restore: () => {} };
    return renderToStaticMarkup(
        createElement(ChatPanel, { chat, scopedToPage: scope === 'page' && pageSlug !== undefined, pageSlug, scope, onScopeChange: () => {}, open: true, onClose: () => {} }),
    );
};

describe('chat scope per message', () => {
    it('chat_scope_citations__ac_7 switching to Whole site keeps both turns and the next request is site with page a', () => {
        const turns: Turn[] = [
            { id: 0, role: 'user', content: 'first question', scope: 'page' },
            answer(1, 'first answer'),
            { id: 2, role: 'user', content: 'second question', scope: 'page' },
            answer(3, 'second answer'),
        ];
        const html = panel(turns, 'a', 'site');

        for (const text of ['first question', 'first answer', 'second question', 'second answer']) expect(html).toContain(text);
        // The toggle sits between the log and the input.
        const toggleAt = html.indexOf('Search scope');
        expect(toggleAt).toBeGreaterThan(html.indexOf('second answer'));
        expect(toggleAt).toBeLessThan(html.indexOf('aria-label="Question"'));
        expect(chatRequest('site', 'a')).toEqual({ scope: 'site', page: 'a' });
    });

    it('chat_scope_citations__ac_8 a retried turn keeps the label This page and its scope page', () => {
        const failed: Turn = { id: 0, role: 'user', content: 'q', scope: 'page' };

        expect(renderToStaticMarkup(createElement(TurnView, { turn: failed, scopedToPage: false }))).toContain('This page');
        expect(requestFor([failed], 'a', 'site')).toEqual({ scope: 'page', page: 'a' });
        // A turn saved before scopes existed has no label and takes the toggle.
        const old: Turn = { id: 0, role: 'user', content: 'q' };
        expect(renderToStaticMarkup(createElement(TurnView, { turn: old, scopedToPage: false }))).not.toContain('This page');
        expect(requestFor([old], 'a', 'site')).toEqual({ scope: 'site', page: 'a' });
    });

    it('chat_scope_citations__ac_9 a chat saved on note a resumes on the notes list without a toggle, scope site, no page', () => {
        const turns: Turn[] = [{ id: 0, role: 'user', content: 'q', scope: 'page' }, answer(1, 'a')];
        const resumed = resumeOn({ scope: 'page', open: true, turns }, undefined);

        expect(resumed?.turns).toEqual(turns);
        const html = panel(turns, undefined, resumed?.scope ?? 'site');
        expect(html).toContain('>q<');
        expect(html).not.toContain('Search scope');
        const request = chatRequest(resumed?.scope ?? 'site', undefined);
        expect(request).toEqual({ scope: 'site' });
        expect('page' in request).toBe(false);
        expect(requestFor(turns.slice(0, 1), undefined, 'page')).toEqual({ scope: 'site' });
    });

    it('chat_scope_citations__ac_9 a saved chat in the old slug shape resumes with scope page on its page, else site', () => {
        const turns: Turn[] = [{ id: 0, role: 'user', content: 'q' }];
        const old = { slug: 'a', open: false, turns } as never;
        expect(resumeOn(old, 'a')?.scope).toBe('page');
        expect(resumeOn(old, undefined)?.scope).toBe('site');
    });
});
