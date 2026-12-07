/// <reference types="node" />
import { createServer, Server } from 'node:http'
import { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { SiteContentCatalog } from '../siteContentCatalog'

const content = {
    version: 1,
    documents: [
        {
            slug: 'cats',
            title: 'Cats',
            url: '/notes/cats',
            date: '2026-01-02',
            markdown: '# Cats\n\nIntro about pets.\n\n## Feeding\n\nCats eat tuna twice a day.\n\n## Sleeping\n\n' + 'zzz '.repeat(400),
        },
        {
            slug: 'rust',
            title: 'Rust',
            url: '/notes/rust',
            markdown: '## Borrowing\n\nThe borrow checker enforces ownership rules.\n',
        },
    ],
}

let server: Server | undefined
let respond: (status: number, body: string) => void = () => {}

async function serve(): Promise<string> {
    let status = 200
    let body = JSON.stringify(content)
    respond = (s, b) => { status = s; body = b }
    server = createServer((_req, res) => { res.statusCode = status; res.end(body) })
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/ai/content.json`
}

afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
    server = undefined
})

describe('SiteContentCatalog', () => {
    it('blog_ai_backend_onprem__ac_2 search ranks the matching section first and read returns exactly one capped section', async () => {
        const catalog = new SiteContentCatalog({ url: await serve(), maxSectionTokens: 50 })
        await catalog.refresh()

        const hits = catalog.search('borrow checker ownership', { limit: 5 })
        expect(hits[0]).toMatchObject({ slug: 'rust', heading: 'Borrowing', url: '/notes/rust' })

        const tuna = catalog.search('tuna', { slug: 'cats', limit: 5 })
        expect(tuna[0]?.heading).toBe('Feeding')

        const feeding = catalog.read('cats', 'Feeding')
        expect(feeding).toEqual([
            { slug: 'cats', title: 'Cats', url: '/notes/cats', heading: 'Feeding', text: 'Cats eat tuna twice a day.' },
        ])

        const [sleeping] = catalog.read('cats', 'Sleeping')
        expect(sleeping.text.startsWith('zzz zzz')).toBe(true)
        expect(sleeping.text.length).toBeLessThanOrEqual(50 * 4)
        expect(() => catalog.read('cats', 'Nope')).toThrowError(expect.objectContaining({ code: 'unknown-section' }))
        expect(() => catalog.read('nope')).toThrowError(expect.objectContaining({ code: 'unknown-document' }))
    })

    it('blog_ai_backend_onprem__ac_3 a failed refresh keeps the last good copy and readiness', async () => {
        const catalog = new SiteContentCatalog({ url: await serve(), maxSectionTokens: 50 })
        await catalog.refresh()
        expect(catalog.isReady()).toBe(true)

        respond(500, 'boom')
        await catalog.refresh()
        expect(catalog.isReady()).toBe(true)
        expect(catalog.search('tuna', { limit: 5 })[0]?.slug).toBe('cats')

        respond(200, '{ not json')
        await catalog.refresh()
        expect(catalog.isReady()).toBe(true)
        expect(catalog.search('borrow', { limit: 5 })[0]?.slug).toBe('rust')
    })
})
