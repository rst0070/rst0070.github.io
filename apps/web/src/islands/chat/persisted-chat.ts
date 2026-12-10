import type { Scope } from './page-scope';
import type { Turn } from './use-chat';

// Every page is a full load, so the chat is kept in sessionStorage: it lives
// as long as the tab, and never reaches another tab or the server.

const STORAGE_KEY = 'chat';

export interface PersistedChat {
    /** The scope the toggle was on. */
    scope: Scope;
    open: boolean;
    turns: Turn[];
}

export function loadChat(): PersistedChat | null {
    try {
        const raw = sessionStorage.getItem(STORAGE_KEY);
        if (raw === null) return null;
        const saved = JSON.parse(raw) as PersistedChat;
        return Array.isArray(saved.turns) ? saved : null;
    } catch {
        return null;
    }
}

export function saveChat(chat: PersistedChat): void {
    // An answer cut off by leaving the page is shown as stopped, with a retry.
    const turns = chat.turns.map((turn) =>
        turn.role === 'assistant' && turn.status === 'streaming' ? { ...turn, status: 'stopped' as const } : turn,
    );
    try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...chat, turns }));
    } catch {
        // Storage full or blocked: the chat still works on this page.
    }
}

/**
 * What a new page does with the saved chat: it always carries on, with the
 * scope it was left on. Where the page has no slug the toggle is hidden and
 * requests go out as site scope (see chatRequest).
 */
export function resumeOn(saved: PersistedChat | null, pageSlug: string | undefined): { scope: Scope; turns: Turn[]; open: boolean } | null {
    if (saved === null || saved.turns.length === 0) return null;
    // A chat saved before scopes carries `slug`: it was about that page, or the whole site.
    const old = saved as { slug?: string };
    const stored = (saved as { scope?: unknown }).scope;
    const scope: Scope = stored === 'page' || stored === 'site' ? stored : old.slug !== undefined && old.slug === pageSlug ? 'page' : 'site';
    return { scope, turns: saved.turns, open: saved.open };
}
