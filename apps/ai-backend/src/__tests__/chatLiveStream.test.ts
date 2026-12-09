import { afterEach, describe, expect, it } from 'vitest'
import { FakeCatalog } from '../core/__tests__/chat/fakes'
import { RunningServer, startServer } from '../server'
import { LlmStub, Reply } from './support/llmStub'

// The real server and adapter against a fake llama-swap (see support/llmStub.ts).

const ASK = { messages: [{ role: 'user', content: 'What is a?' }] }
const search = { name: 'search', args: { query: 'alpha' } }
const read = { name: 'read', args: { slug: 'b' } }
const checking: Reply = { text: ['Let me ', 'check.'], tool: search }
const checkingThenReading: Reply = { text: ['Let me ', 'check.'], tool: read }
const answering: Reply = { text: ['Ans', 'wer.'] }

let llm: LlmStub | undefined
let server: RunningServer | undefined

afterEach(async () => {
    await server?.close()
    await llm?.close()
    server = llm = undefined
})

async function boot(script: (index: number) => Reply) {
    llm = new LlmStub(script)
    const llmPort = await llm.listen()
    server = await startServer(
        { PORT: '0', LLM_BASE_URL: `http://127.0.0.1:${llmPort}`, LLM_API_KEY: 'key' },
        { catalog: Object.assign(new FakeCatalog(['a']), { refresh: async () => true }) },
    )
    const base = `http://127.0.0.1:${server.port}`
    const post = (headers: Record<string, string>) => fetch(`${base}/chat`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(ASK) })
    return { stream: () => post({ accept: 'text/event-stream' }), json: () => post({}) }
}

interface Event { event: string, data: Record<string, unknown> }

/** The `event:` / `data:` pairs of an event stream, in order; anything else (a ping, a JSON body) is skipped. */
function parseEvents(text: string): Event[] {
    return [...text.matchAll(/^event: (\w+)\ndata: (.*)$/gm)].map((m) => ({ event: m[1], data: JSON.parse(m[2]) as Record<string, unknown> }))
}
const names = (events: Event[]) => events.map((e) => e.event)
const deltaText = (events: Event[]) => events.filter((e) => e.event === 'delta').map((e) => e.data.text).join('')
const slugs = (event: Event) => (event.data.citations as { slug: string }[]).map((c) => c.slug)

/** Reads the response until its first `delta` event; how many rounds llama-swap had ended by then, and everything read. */
async function untilFirstDelta(response: Response): Promise<{ roundsEnded: number, seen: string, rest: () => Promise<string> }> {
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    let seen = ''
    while (!seen.includes('event: delta')) {
        const { done, value } = await reader.read()
        if (done) break
        seen += decoder.decode(value, { stream: true })
    }
    const roundsEnded = llm!.roundEnds.length
    const rest = async () => {
        for (;;) {
            const { done, value } = await reader.read()
            if (done) return seen
            seen += decoder.decode(value, { stream: true })
        }
    }
    return { roundsEnded, seen, rest }
}

describe('chat_live_stream', () => {
    it('chat_live_stream__ac_1 sends the first delta before llama-swap ends the round, tools offered', async () => {
        const { stream } = await boot(() => ({ text: ['Hel', 'lo'], holdMs: 400 }))

        const first = await untilFirstDelta(await stream())
        const all = await first.rest()

        expect(first.roundsEnded).toBe(0)
        expect(deltaText(parseEvents(all))).toBe('Hello')
    })

    it('chat_live_stream__ac_2 a round of only a tool call sends no text, and the next round streams alone after the status', async () => {
        const { stream } = await boot((i) => i === 0 ? { tool: search } : answering)

        const events = parseEvents(await (await stream()).text())

        expect(names(events).indexOf('status')).toBeGreaterThanOrEqual(0)
        expect(names(events).indexOf('status')).toBeLessThan(names(events).indexOf('delta'))
        expect(deltaText(events)).toBe('Answer.')
    })

    it('chat_live_stream__b1_later_round_live streams a later round before llama-swap ends it', async () => {
        const { stream } = await boot((i) => i === 0 ? { tool: search } : { ...answering, holdMs: 300 })

        const first = await untilFirstDelta(await stream())
        await first.rest()

        expect(first.roundsEnded).toBe(1) // round 2 was still open when its first delta arrived
    })

    it('chat_live_stream__ac_3 keeps the text before a tool call and appends the next round after a blank line', async () => {
        const { stream } = await boot((i) => i === 0 ? checking : answering)

        const events = parseEvents(await (await stream()).text())

        expect(deltaText(events)).toBe('Let me check.\n\nAnswer.')
        const order = events.map((e) => e.event === 'delta' ? e.data.text : e.event)
        expect(order.indexOf('status')).toBeGreaterThan(order.indexOf('check.'))
        expect(order.indexOf('status')).toBeLessThan(order.indexOf('Ans'))
        expect(events.at(-1)?.event).toBe('done')
    })

    it('chat_live_stream__ac_4 sends the round text with its tool call back to the model, then the tool result', async () => {
        const { json } = await boot((i) => i === 0 ? { text: ['Let me check.'], tool: search } : answering)

        await (await json()).json()

        const messages = (llm!.requests[1] as { messages: Record<string, unknown>[] }).messages
        expect(messages.slice(-2)).toMatchObject([
            { role: 'assistant', content: 'Let me check.', tool_calls: [{ id: 'call_1', function: { name: 'search' } }] },
            { role: 'tool', tool_call_id: 'call_1' },
        ])
    })

    it('chat_live_stream__ac_5 reports the citations again before the next delta once a tool call grew them', async () => {
        const { stream } = await boot((i) => i === 0 ? checkingThenReading : answering)

        const events = parseEvents(await (await stream()).text())

        const kinds = names(events)
        expect(events.filter((e) => e.event === 'citations').map(slugs)).toEqual([['a'], ['a', 'b']])
        expect(kinds.indexOf('citations')).toBeLessThan(kinds.indexOf('delta'))
        expect(kinds.lastIndexOf('citations')).toBeGreaterThan(kinds.indexOf('status'))
        expect(kinds.lastIndexOf('citations')).toBeLessThan(kinds.indexOf('delta', kinds.indexOf('status')))
    })

    it('chat_live_stream__ac_6 ends with an error event and no done when a later round is refused after text was streamed', async () => {
        const { stream } = await boot((i) => i === 0 ? checking : { status: 503 })

        const response = await stream()
        const events = parseEvents(await response.text())

        expect(response.status).toBe(200)
        expect(deltaText(events)).toBe('Let me check.')
        expect(events.at(-1)).toEqual({ event: 'error', data: { error: 'unknown' } })
        expect(names(events)).not.toContain('done')
    })

    it('chat_live_stream__ac_7 drops text a round writes after its tool call and still runs the call', async () => {
        const { json } = await boot((i) => i === 0 ? { tool: search, textAfterTool: ['after'] } : { text: ['Answer.'] })

        const reply = await (await json()).json() as { message: { content: string } }

        expect(reply.message.content).toBe('Answer.')
        expect(reply.message.content).not.toContain('after')
        expect(llm!.requests).toHaveLength(2)
        const sent = (llm!.requests[1] as { messages: { role: string, tool_call_id?: string }[] }).messages
        expect(sent.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'call_1' })
    })

    it('chat_live_stream__ac_8 answers the text of every round, and the final citations, as JSON', async () => {
        const { json } = await boot((i) => i === 0 ? checking : answering)

        const reply = await (await json()).json()

        expect(reply).toEqual({
            message: { role: 'assistant', content: 'Let me check.\n\nAnswer.' },
            citations: [{ slug: 'a', title: 'Note A', url: '/notes/a' }],
        })
    })
})
