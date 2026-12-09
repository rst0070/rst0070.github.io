import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TurnView } from '../chat-panel';
import { applyDelta, applyStatus, AssistantTurn, Turn } from '../use-chat';

const LINE = 'Searching the site…';
const render = (turn: Turn) => renderToStaticMarkup(createElement(TurnView, { turn, scopedToPage: false }));

describe('widget status line', () => {
    it('chat_live_stream__ac_10 shows Searching the site after the text until the next delta', () => {
        const turn: AssistantTurn = { id: 1, role: 'assistant', content: 'Let me check.', citations: [], status: 'streaming' };
        const searching: AssistantTurn = { ...turn, ...applyStatus() };

        const html = render(searching);
        expect(html).toContain(LINE);
        expect(html.indexOf('Let me check.')).toBeLessThan(html.indexOf(LINE));
        expect(html.split(LINE)).toHaveLength(2);

        const answered: AssistantTurn = { ...searching, ...applyDelta(searching, 'Answer.') };
        expect(answered.content).toBe('Let me check.Answer.');
        expect(render(answered)).not.toContain(LINE);
    });
});
