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

const errors: string[] = []
const options = (url: string) => ({ url, maxSectionTokens: 500, onError: (reason: string) => { errors.push(reason) } })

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

        // 1600 characters at 50 tokens (200 characters) a part: split, not truncated.
        const sections = catalog.read('cats').filter((section) => section.heading.startsWith('Sleeping'))
        expect(sections.length).toBeGreaterThan(1)
        expect(sections.map((section) => section.heading).slice(0, 2)).toEqual(['Sleeping', 'Sleeping (2)'])
        for (const section of sections) expect(section.text.length).toBeLessThanOrEqual(50 * 4)
        expect(sections.map((section) => section.text).join(' ')).toBe('zzz '.repeat(400).trim())
        expect(catalog.read('cats', 'Sleeping (2)')).toEqual([sections[1]])
        expect(catalog.documents()[0].headings).toContain('Sleeping (2)')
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

        respond(200, JSON.stringify({ version: 1, documents: [] }))
        expect(await catalog.refresh()).toBe(false)
        expect(catalog.isReady()).toBe(true)
        expect(catalog.search('borrow', { limit: 5 })[0]?.slug).toBe('rust')
    })

    it('is not ready before a load, and stays not ready when the first load fails', async () => {
        const catalog = new SiteContentCatalog(options(await serve()))
        expect(catalog.isReady()).toBe(false)
        expect(catalog.documents()).toEqual([])
        respond(503, '')
        expect(await catalog.refresh()).toBe(false)
        expect(catalog.isReady()).toBe(false)
        expect(errors.at(-1)).toContain('status 503')
    })

    it('splits at headings outside fences, keeps the preamble, drops empty sections and makes headings unique', async () => {
        const url = await serve()
        respond(200, JSON.stringify({ version: 1, documents: [{
            slug: 'd', title: 'Doc', url: '/d',
            markdown: 'Preamble text.\n\n# Empty\n\n## Example\n\nfirst\n\n```sh\n# not a heading\n```\n\n## Example\n\nsecond\n',
        }] }))
        const catalog = new SiteContentCatalog(options(url))
        await catalog.refresh()

        expect(catalog.documents()[0].headings).toEqual(['Doc', 'Example', 'Example (2)'])
        expect(catalog.read('d', 'Doc')[0].text).toBe('Preamble text.')
        expect(catalog.read('d', 'Example')[0].text).toContain('# not a heading')
        expect(catalog.read('d', 'Example (2)')).toHaveLength(1)
        const copy = catalog.documents()
        copy[0].headings.push('x')
        expect(catalog.documents()[0].headings).toHaveLength(3)
    })

    it('matches whole words, ignoring stopwords, and Korean words with particles', async () => {
        const url = await serve()
        respond(200, JSON.stringify({ version: 1, documents: [
            { slug: 'en', title: 'En', url: '/en', markdown: 'The data is in this other place.' },
            { slug: 'ko', title: '포트폴리오', url: '/ko', markdown: '## 경력\n\n포트폴리오 프로젝트 목록' },
        ] }))
        const catalog = new SiteContentCatalog(options(url))
        await catalog.refresh()

        expect(catalog.search('what is the a', { limit: 5 })).toEqual([])
        expect(catalog.search('the place', { limit: 5 }).map((section) => section.slug)).toEqual(['en'])
        expect(catalog.search('포트폴리오에서', { limit: 5 })[0]?.slug).toBe('ko')
    })
})
