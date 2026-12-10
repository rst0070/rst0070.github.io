import { describe, expect, it } from 'vitest'
import { Section } from '../entity/content'
import { ModelError } from '../error/model'
import { ChatUsecase } from '../usecase/chat'
import { FakeCatalog, ScriptedLlm, call, text, textThenCall } from './chat/fakes'

const ask = { messages: [{ role: 'user' as const, content: 'what is in the notes?' }], scope: 'site' as const }
const toolMessages = (llm: ScriptedLlm) => llm.calls.at(-1)?.messages.filter((m) => m.role === 'tool') ?? []

describe('chat turn details', () => {
    it('numbers documents in first-seen order, in the prompt and in tool results', async () => {
        const llm = new ScriptedLlm((i) => i === 0 ? call('c0', 'read', { slug: 'b' }) : text('answer'))

        const { citations } = await new ChatUsecase(new FakeCatalog(['a']), llm).reply(ask)

        expect(citations.map((c) => c.slug)).toEqual(['a', 'b'])
        expect(llm.calls[0]?.messages[0]?.content).toContain('### [1] Note A > Intro')
        expect(toolMessages(llm)[0]?.content).toContain('### [2] Note B > Intro')
    })

    it('answers from the first call when the model returns text with tools offered', async () => {
        const llm = new ScriptedLlm(() => text('direct'))

        const reply = await new ChatUsecase(new FakeCatalog(), llm).reply(ask)

        expect(llm.calls).toHaveLength(1)
        expect(llm.calls[0]?.tools).toBeDefined()
        expect(reply.message.content).toBe('direct')
    })

    it('rejects with ModelError unknown when the tool-free call asks for a tool', async () => {
        const llm = new ScriptedLlm((i) => call(`c${i}`, 'search', { query: 'x' }))

        await expect(new ChatUsecase(new FakeCatalog(), llm).reply(ask)).rejects.toEqual(new ModelError('unknown', 'The model called a tool when none were offered'))
    })

    it('returns bad arguments as a tool error', async () => {
        const llm = new ScriptedLlm((i) => i === 0 ? call('c0', 'search', {}) : text('ok'))

        await new ChatUsecase(new FakeCatalog(), llm).reply(ask)

        expect(toolMessages(llm)[0]?.content).toContain('Error: `query` must be a string')
    })

    it('runs only maxToolCallsPerRound calls a round and answers the rest with an error', async () => {
        const calls = [1, 2, 3, 4, 5].map((n) => ({ id: `c${n}`, name: 'search', arguments: { query: 'x' } }))
        const llm = new ScriptedLlm((i) => i === 0 ? { text: [], calls } : text('ok'))
        const tools: string[] = []

        await new ChatUsecase(new FakeCatalog(), llm).reply(ask, { onTool: (t) => tools.push(t) })

        expect(tools).toHaveLength(3)
        expect(toolMessages(llm).map((m) => m.content.startsWith('Error: too many tool calls'))).toEqual([false, false, false, true, true])
    })

    it('cuts a long read to maxToolResultTokens and lists the headings left', async () => {
        const big = (heading: string): Section => ({ slug: 'a', title: 'Note A', url: '/notes/a', heading, text: 'x'.repeat(6000) })
        class LongCatalog extends FakeCatalog {
            override read(): Section[] { return [big('H1'), big('H2'), big('H3')] }
        }
        const llm = new ScriptedLlm((i) => i === 0 ? call('c0', 'read', { slug: 'a' }) : text('ok'))

        await new ChatUsecase(new LongCatalog(), llm).reply(ask)

        const content = toolMessages(llm)[0]?.content ?? ''
        expect(content).toContain('Note A > H1')
        expect(content).not.toContain('Note A > H2 (')
        expect(content).toContain('Not shown, read by heading: a > H2 | a > H3')
    })

    it('offers no tools and does not mention them when the model cannot call tools', async () => {
        const llm = new ScriptedLlm(() => text('ok'))

        await new ChatUsecase(new FakeCatalog(), llm, { tools: false }).reply(ask)

        expect(llm.calls[0]?.tools).toBeUndefined()
        expect(llm.calls[0]?.messages[0]?.content).not.toContain('tools')
    })

    it('yields the separator once between two rounds that wrote text, and none before a tool-only round', async () => {
        const rounds = [textThenCall('Checking.', 'c0', 'search', { query: 'x' }), call('c1', 'search', { query: 'y' }), text('Done.')]
        const llm = new ScriptedLlm((i) => rounds[i]!)

        const { deltas } = await new ChatUsecase(new FakeCatalog(), llm).start(ask)
        const pieces: string[] = []
        for await (const delta of deltas) pieces.push(delta)

        expect(pieces).toEqual(['Checking.', '\n\n', 'Done.'])
        expect(llm.calls[1]?.messages.find((m) => m.role === 'assistant')).toMatchObject({ content: 'Checking.' })
    })

    it('counts a round with text and a tool call as a tool round', async () => {
        const llm = new ScriptedLlm((i, { tools }) => tools === undefined ? text('end') : textThenCall(`r${i}`, `c${i}`, 'search', { query: 'x' }))

        const reply = await new ChatUsecase(new FakeCatalog(), llm).reply(ask)

        expect(llm.calls.map((c) => c.tools !== undefined)).toEqual([true, true, true, false])
        expect(reply.message.content).toBe('r0\n\nr1\n\nr2\n\nend')
    })

    it('keeps the answer when the tool-free round also carries a stray tool call', async () => {
        const llm = new ScriptedLlm((i, { tools }) => tools === undefined ? textThenCall('end', 'stray', 'search', { query: 'x' }) : call(`c${i}`, 'search', { query: 'x' }))

        const reply = await new ChatUsecase(new FakeCatalog(), llm).reply(ask)

        expect(reply.message.content).toBe('end')
    })
})
