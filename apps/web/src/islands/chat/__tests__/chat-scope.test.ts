import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatRequest } from '../chat-api';
import { ChatPanel, TurnView } from '../chat-panel';
import { resumeOn } from '../persisted-chat';
import { Chat, requestFor, Turn, useChat } from '../use-chat';

// A minimal hook runner (the unit tests run without a DOM): while `harness.active`,
// the hooks useChat uses keep their state in `harness.slots`; otherwise they are React's.
const harness = vi.hoisted(() => ({
    active: false,
    slots: [] as { value?: unknown; deps?: unknown[] }[],
    index: 0,
}));

vi.mock('react', async (importOriginal) => {
    const actual = await importOriginal<typeof import('react')>();
    const slot = () => (harness.slots[harness.index] ??= {});
    const changed = (held: unknown[] | undefined, deps: unknown[]) => held === undefined || deps.some((dep, i) => !Object.is(dep, held[i]));
    const memo = <T>(make: () => T, deps: unknown[]): T => {
        const held = slot();
        if (changed(held.deps, deps)) {
            held.value = make();
            held.deps = deps;
        }
        harness.index++;
        return held.value as T;
    };
    return {
        ...actual,
        useState: (initial: unknown) => {
            if (!harness.active) return actual.useState(initial);
            const held = slot();
            if (!('value' in held)) held.value = typeof initial === 'function' ? (initial as () => unknown)() : initial;
            harness.index++;
            return [held.value, (next: unknown) => (held.value = typeof next === 'function' ? (next as (v: unknown) => unknown)(held.value) : next)];
        },
        useRef: (initial: unknown) => {
            if (!harness.active) return actual.useRef(initial);
            const held = slot();
            held.value ??= { current: initial };
            harness.index++;
            return held.value;
        },
        useCallback: (fn: unknown, deps: unknown[]) => (harness.active ? memo(() => fn, deps) : actual.useCallback(fn as () => void, deps)),
        useMemo: (make: () => unknown, deps: unknown[]) => (harness.active ? memo(make, deps) : actual.useMemo(make, deps)),
        useEffect: (effect: () => void, deps: unknown[]) => {
            if (!harness.active) return actual.useEffect(effect, deps);
            harness.index++;
        },
    };
});

/** Mounts useChat; calling the result renders it again and returns the latest Chat. */
function mountChat(page: string | undefined): () => Chat {
    harness.active = true;
    harness.slots = [];
    return () => {
        harness.index = 0;
        return useChat('https://ai.example', page);
    };
}

const done = (): Response => new Response('event: done\ndata: {}\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
const bodies = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string));

afterEach(() => {
    harness.active = false;
    vi.unstubAllGlobals();
});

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
    it('chat_scope_citations__ac_7 switching to Whole site keeps both turns and the next request is site with page a', async () => {
        const fetchMock = vi.fn(async () => done());
        vi.stubGlobal('fetch', fetchMock);
        const chat = mountChat('a');

        for (const question of ['first question', 'second question']) {
            chat().send(question, 'page');
            await vi.waitFor(() => expect(chat().streaming).toBe(false));
        }
        // The reader switches the toggle to Whole site, and asks again.
        chat().send('third question', 'site');
        await vi.waitFor(() => expect(chat().streaming).toBe(false));

        const turns = chat().turns;
        expect(turns.filter((turn) => turn.role === 'user').map((turn) => turn.content)).toEqual(['first question', 'second question', 'third question']);
        expect(bodies(fetchMock).map(({ scope, page }) => ({ scope, page }))).toEqual([
            { scope: 'page', page: 'a' },
            { scope: 'page', page: 'a' },
            { scope: 'site', page: 'a' },
        ]);

        const html = panel(turns, 'a', 'site');
        for (const text of ['first question', 'second question', 'third question']) expect(html).toContain(text);
        // The toggle sits between the log and the input.
        const toggleAt = html.indexOf('Search scope');
        expect(toggleAt).toBeGreaterThan(html.indexOf('third question'));
        expect(toggleAt).toBeLessThan(html.indexOf('aria-label="Question"'));
    });

    it('chat_scope_citations__ac_8 a retried turn keeps the label This page and its scope page', async () => {
        const fetchMock = vi.fn(async () => (fetchMock.mock.calls.length === 1 ? new Response('{"error":"no-source"}', { status: 404 }) : done()));
        vi.stubGlobal('fetch', fetchMock);
        const chat = mountChat('a');

        chat().send('q', 'page');
        await vi.waitFor(() => expect(chat().turns.at(-1)).toMatchObject({ status: 'error', errorCode: 'no-source' }));
        // The reader switched to Whole site; the retry still goes out with the turn's scope.
        chat().retry('site');
        await vi.waitFor(() => expect(chat().turns.at(-1)).toMatchObject({ status: 'done' }));

        expect(bodies(fetchMock).map(({ scope, page }) => ({ scope, page }))).toEqual([
            { scope: 'page', page: 'a' },
            { scope: 'page', page: 'a' },
        ]);
        const user = chat().turns[0];
        expect(renderToStaticMarkup(createElement(TurnView, { turn: user, scopedToPage: false }))).toContain('This page');

        // The error under a page turn describes the page, whatever the toggle says.
        const failed: Turn[] = [{ id: 0, role: 'user', content: 'q', scope: 'page' }, answer(1, '', 'error')];
        failed[1] = { ...(failed[1] as Extract<Turn, { role: 'assistant' }>), errorCode: 'no-source' };
        expect(panel(failed, 'a', 'site')).toContain('Nothing on this page matched');

        // A turn saved before scopes existed has no label and takes the legacy scope.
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

    it('chat_scope_citations__ac_9 a saved chat in the old slug shape resumes with scope page when the current page has a slug, else site', () => {
        const turns: Turn[] = [{ id: 0, role: 'user', content: 'q' }];
        const old = { slug: 'a', open: false, turns } as never;
        expect(resumeOn(old, 'a')?.scope).toBe('page');
        // The spec: page whenever the current page has a slug, even another note.
        expect(resumeOn(old, 'b')?.scope).toBe('page');
        expect(resumeOn({ slug: undefined, open: false, turns } as never, 'b')?.scope).toBe('page');
        expect(resumeOn(old, undefined)?.scope).toBe('site');
    });
});
