import { afterEach, describe, expect, it } from 'vitest'
import { FakeCatalog } from '../core/__tests__/chat/fakes'
import { RunningServer, startServer } from '../server'
import { LlmStub } from './support/llmStub'

let llm: LlmStub | undefined
let server: RunningServer | undefined

afterEach(async () => {
    await server?.close()
    await llm?.close()
    server = llm = undefined
})

async function post(body: unknown) {
    llm = new LlmStub(() => ({ text: ['ok'] }))
    const llmPort = await llm.listen()
    server = await startServer(
        { PORT: '0', LLM_BASE_URL: `http://127.0.0.1:${llmPort}`, LLM_API_KEY: 'key' },
        { catalog: Object.assign(new FakeCatalog(['a']), { refresh: async () => true }) },
    )
    return fetch(`http://127.0.0.1:${server.port}/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
}
const messages = [{ role: 'user', content: 'What is a?' }]

describe('chat_scope_citations POST /chat', () => {
    it('chat_scope_citations__ac_4_page_scope_on_an_unknown_page_is_404_and_never_calls_the_model', async () => {
        const response = await post({ messages, scope: 'page', page: 'nope' })

        expect(response.status).toBe(404)
        expect(await response.json()).toMatchObject({ error: 'no-source' })
        expect(llm?.requests).toHaveLength(0)
    })

    it('rejects a scope that is neither page nor site with 400', async () => {
        expect((await post({ messages, scope: 'everything' })).status).toBe(400)
    })

    it('rejects page scope without a page with 400', async () => {
        expect((await post({ messages, scope: 'page' })).status).toBe(400)
    })

    it('ignores the old slug field: site scope, no error', async () => {
        expect((await post({ messages, slug: 'nope' })).status).toBe(200)
    })
})
