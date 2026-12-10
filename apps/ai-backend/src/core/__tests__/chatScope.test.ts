import { describe, expect, it } from 'vitest'
import { ChatUsecase } from '../usecase/chat'
import { FakeCatalog, ScriptedLlm, call, text } from './chat/fakes'

const question = (content: string) => ({ role: 'user' as const, content })
const page = (content: string) => ({ messages: [question(content)], scope: 'page' as const, page: 'a' })
const systemOf = (llm: ScriptedLlm) => llm.calls[0]?.messages[0]?.content ?? ''

describe('chat_scope_citations core', () => {
    it('chat_scope_citations__ac_1_page_scope_puts_the_page_in_context_without_a_keyword_match', async () => {
        const llm = new ScriptedLlm(() => text('ok'))

        await new ChatUsecase(new FakeCatalog(['b']), llm).reply(page('Summarize this page'))

        expect(systemOf(llm)).toContain('alpha text')
        expect(systemOf(llm)).not.toContain('beta text')
    })

    it('chat_scope_citations__ac_2_page_scope_pins_search_and_refuses_reading_another_page', async () => {
        const llm = new ScriptedLlm((i) => i === 0
            ? call('c0', 'search', { query: 'beta', slug: 'b' })
            : i === 1 ? call('c1', 'read', { slug: 'b' }) : text('done'))

        const { citations } = await new ChatUsecase(new FakeCatalog(['b']), llm).reply(page('what about b?'))

        const tools = llm.calls.at(-1)?.messages.filter((m) => m.role === 'tool') ?? []
        expect(tools[0]?.content).toContain('alpha text')
        expect(tools[0]?.content).not.toContain('beta text')
        expect(tools[1]?.content.startsWith('Error: out-of-scope')).toBe(true)
        expect(citations.map((c) => c.slug)).toEqual(['a'])
    })

    it('chat_scope_citations__ac_3_page_scope_lists_only_the_page_and_says_when_it_does_not_cover', async () => {
        const llm = new ScriptedLlm(() => text('ok'))

        await new ChatUsecase(new FakeCatalog(), llm).reply(page('anything'))

        expect(systemOf(llm)).toContain('- a: Note A')
        expect(systemOf(llm)).not.toContain('- b: Note B')
        expect(systemOf(llm)).not.toContain('- c: Note C')
        expect(systemOf(llm)).toContain('does not cover')
    })

    it('chat_scope_citations__ac_5_site_scope_names_the_page_and_lists_every_document', async () => {
        const llm = new ScriptedLlm(() => text('ok'))

        await new ChatUsecase(new FakeCatalog(), llm).reply({ messages: [question('hi')], scope: 'site', page: 'a' })

        expect(systemOf(llm)).toContain('The reader is on the page "Note A"')
        for (const slug of ['a', 'b', 'c']) expect(systemOf(llm)).toContain(`- ${slug}: Note ${slug.toUpperCase()}`)
    })

    it('chat_scope_citations__ac_6_citation_markers_are_stripped_from_earlier_assistant_messages', async () => {
        const llm = new ScriptedLlm(() => text('ok'))
        const history = [question('Where does K3s run?'), { role: 'assistant' as const, content: 'K3s runs here [1] and 【2†source】 [Source 3].' }, question('And Argo?')]

        await new ChatUsecase(new FakeCatalog(), llm).reply({ messages: history, scope: 'site' })

        const sent = llm.calls[0]?.messages.slice(1)
        expect(sent?.[0]).toEqual(history[0])
        expect(sent?.[2]).toEqual(history[2])
        const assistant = sent?.[1]?.content ?? ''
        expect(assistant).toContain('K3s runs here')
        expect(assistant).not.toMatch(/\[\d\]|【|\[Source/)
    })
})
