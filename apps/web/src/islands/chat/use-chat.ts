import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { chatRequest, ChatMessage, ChatTarget, ChatRequestError, Citation, streamChat } from './chat-api';
import type { Scope } from './page-scope';

export type Turn =
    | { id: number; role: 'user'; content: string; /** What the question was sent with; absent on turns saved before scopes. */ scope?: Scope }
    | {
        id: number;
        role: 'assistant';
        content: string;
        citations: Citation[];
        status: 'streaming' | 'done' | 'stopped' | 'error';
        /** A tool is running since the last delta (shown as "Searching the site…"). */
        searching?: boolean;
        /** ChatRequestError code when status is `error`. */
        errorCode?: string;
    };

/** The scope and page a request carries: the scope the last question was sent with, else `legacyScope` (a question saved before scopes). */
export function requestFor(history: Turn[], page: string | undefined, legacyScope: Scope): ChatTarget {
    const asked = history.findLast((turn) => turn.role === 'user')?.scope;
    return chatRequest(asked ?? legacyScope, page);
}

export type AssistantTurn = Extract<Turn, { role: 'assistant' }>;

/** A text piece arrived: it is appended, and any running tool has finished. */
export const applyDelta = (last: AssistantTurn, text: string): Partial<AssistantTurn> => ({ content: last.content + text, searching: false });

/** A tool started: the status line shows until the next delta. */
export const applyStatus = (): Partial<AssistantTurn> => ({ searching: true });

// The Worker keeps only the last few messages and accepts at most 50; sending
// a bounded tail keeps long chats valid without duplicating its window policy.
const MAX_SENT_MESSAGES = 20;

/**
 * A chat held in memory. Every turn sends the conversation so far. The widget
 * stores it per tab (see persisted-chat.ts) and hands it back with `restore`
 * after a page load. `page` is the indexed page the reader is on, if any; each
 * question carries its own scope.
 */
export function useChat(apiUrl: string, page: string | undefined): Chat {
    const [turns, setTurns] = useState<Turn[]>([]);
    const controller = useRef<AbortController | null>(null);
    const nextId = useRef(0);

    useEffect(() => () => controller.current?.abort(), []);

    const updateLast = useCallback((update: (turn: AssistantTurn) => Partial<AssistantTurn>) => {
        setTurns((previous) => {
            const last = previous.at(-1);
            if (last === undefined || last.role !== 'assistant') return previous;
            return [...previous.slice(0, -1), { ...last, ...update(last) } as Turn];
        });
    }, []);

    const run = useCallback(async (history: Turn[], legacyScope: Scope) => {
        controller.current?.abort();
        const current = new AbortController();
        controller.current = current;

        const reply: Turn = { id: nextId.current++, role: 'assistant', content: '', citations: [], status: 'streaming' };
        setTurns([...history, reply]);

        try {
            await streamChat({
                apiUrl,
                messages: toMessages(history),
                target: requestFor(history, page, legacyScope),
                signal: current.signal,
                onCitations: (citations) => updateLast(() => ({ citations })),
                onDelta: (text) => updateLast((last) => applyDelta(last, text)),
                onStatus: () => updateLast(applyStatus),
            });
            updateLast(() => ({ status: 'done', searching: false }));
        } catch (error) {
            if (current.signal.aborted) {
                updateLast(() => ({ status: 'stopped' }));
            } else {
                const errorCode = error instanceof ChatRequestError ? error.code : 'unknown';
                updateLast(() => ({ status: 'error', errorCode }));
            }
        } finally {
            if (controller.current === current) controller.current = null;
        }
    }, [apiUrl, page, updateLast]);

    /** Asks a question, limited to `scope` (the toggle); the turn keeps the scope it was sent with. */
    const send = useCallback((text: string, scope: Scope) => {
        const content = text.trim();
        if (content === '') return;
        const sent = chatRequest(scope, page).scope;
        void run([...settled(turns), { id: nextId.current++, role: 'user', content, scope: sent }], sent);
    }, [run, turns, page]);

    /** Asks the last question again with the scope it had, replacing its failed or stopped answer. */
    const retry = useCallback((legacyScope: Scope) => {
        const history = settled(turns);
        if (history.at(-1)?.role === 'assistant') history.pop();
        if (history.at(-1)?.role === 'user') void run(history, legacyScope);
    }, [run, turns]);

    const stop = useCallback(() => controller.current?.abort(), []);

    const reset = useCallback(() => {
        controller.current?.abort();
        setTurns([]);
    }, []);

    /** Replaces the conversation with one saved earlier, e.g. on the previous page. */
    const restore = useCallback((saved: Turn[]) => {
        controller.current?.abort();
        nextId.current = saved.reduce((max, turn) => Math.max(max, turn.id + 1), 0);
        setTurns(saved);
    }, []);

    const last = turns.at(-1);
    const streaming = last?.role === 'assistant' && last.status === 'streaming';
    return useMemo(
        () => ({ turns, streaming, send, retry, stop, reset, restore }),
        [turns, streaming, send, retry, stop, reset, restore],
    );
}

export interface Chat {
    turns: Turn[];
    /** An answer is being generated. */
    streaming: boolean;
    send: (text: string, scope: Scope) => void;
    /** `legacyScope` applies only to a question saved before scopes existed. */
    retry: (legacyScope: Scope) => void;
    stop: () => void;
    reset: () => void;
    restore: (turns: Turn[]) => void;
}

/** The conversation without an answer still being generated. */
function settled(turns: Turn[]): Turn[] {
    return turns.filter((turn) => turn.role === 'user' || turn.status !== 'streaming');
}

/** What the Worker sees: questions, and answers that produced text. */
function toMessages(turns: Turn[]): ChatMessage[] {
    return turns
        .filter((turn) => turn.role === 'user' || turn.content.trim() !== '')
        .map((turn) => ({ role: turn.role, content: turn.content }))
        .slice(-MAX_SENT_MESSAGES);
}
