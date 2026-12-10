import { describe, expect, it } from 'vitest'
import { ChatUsecase } from '../../usecase/chat'
import { FakeCatalog, ScriptedLlm, call, text } from './fakes'

const ask = { messages: [{ role: 'user' as const, content: 'what is in the notes?' }], scope: 'site' as const }

describe('agentic ChatUsecase', () => {
    it('blog_ai_backend_onprem__ac_4_three_tool_rounds_then_a_tool_free_answer', async () => {
        const llm = new ScriptedLlm((i, { tools }) => tools === undefined ? text('final ', 'answer') : call(`c${i}`, 'search', { query: 'x' }))
        const tools: string[] = []

        const reply = await new ChatUsecase(new FakeCatalog(), llm).reply(ask, { onTool: (tool) => tools.push(tool) })

        expect(llm.calls.map((c) => c.tools !== undefined)).toEqual([true, true, true, false])
        expect(tools).toEqual(['search', 'search', 'search'])
        expect(reply.message.content).toBe('final answer')
    })

    it('blog_ai_backend_onprem__ac_5_unknown_slug_is_a_tool_result_and_the_turn_answers', async () => {
        const llm = new ScriptedLlm((i) => i === 0 ? call('c0', 'read', { slug: 'nope' }) : text('still answered'))

        const reply = await new ChatUsecase(new FakeCatalog(), llm).reply(ask)

        const toolMessage = llm.calls[1]?.messages.at(-1)
        expect(toolMessage).toMatchObject({ role: 'tool', toolCallId: 'c0' })
        expect(toolMessage?.content).toContain('unknown-document')
        expect(reply.message.content).toBe('still answered')
    })

    it('blog_ai_backend_onprem__ac_6_citations_are_per_document_first_seen_and_grow_as_the_turn_is_read', async () => {
        const llm = new ScriptedLlm((i) => i === 0 ? call('c0', 'read', { slug: 'b' }) : text('answer'))

        const stream = await new ChatUsecase(new FakeCatalog(['a']), llm).start(ask)

        expect(stream.citations.map((c) => c.slug)).toEqual(['a'])
        expect(llm.consumed).toBe(false)
        for await (const delta of stream.deltas) void delta // the tool call runs while the turn is read
        expect(stream.citations.map((c) => c.slug)).toEqual(['a', 'b'])
    })

    it('blog_ai_backend_onprem__ac_7_site_scope_pre_searches_the_whole_site_and_names_the_page', async () => {
        const catalog = new FakeCatalog()
        const llm = new ScriptedLlm((i) => i === 0 ? call('c0', 'search', { query: 'beta' }) : text('answer'))

        await new ChatUsecase(catalog, llm).reply({ ...ask, page: 'a' })

        expect(catalog.searches.map((s) => s.slug)).toEqual([undefined, undefined])
        const system = llm.calls[0]?.messages[0]
        expect(system?.content).toContain('The reader is on the page "Note A" (/notes/a)')
        expect(llm.calls[1]?.messages.at(-1)?.content).toContain('beta text')
    })
})
