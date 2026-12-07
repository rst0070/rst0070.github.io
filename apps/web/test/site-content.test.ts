// AC-1 of blog_ai_backend_onprem: the site build publishes dist/ai/content.json.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { findSiteContent } from '@rst0070/content/node'
import { afterAll, describe, expect, it } from 'vitest'
import { buildSite } from './build'
import { WEB_ROOT, walk } from './html'

const REPO_ROOT = path.resolve(WEB_ROOT, '../..')

const tmp = mkdtempSync(path.join(tmpdir(), 'site-content-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

function fixtureRoot(): string {
    const root = path.join(tmp, 'content')
    mkdirSync(path.join(root, 'notes', '24'), { recursive: true })
    writeFileSync(
        path.join(root, 'notes', '24', '06-24-hello.md'),
        '---\ndate: 2024-06-24\ntitle: "Hello note"\n---\n\n## Body\nHello world.\n',
    )
    writeFileSync(path.join(root, 'notes', '24', '_06-25-draft.md'), '---\ndate: 2024-06-25\ntitle: Draft\n---\n\nsecret\n')
    writeFileSync(path.join(root, 'portfolio.md'), '# Wonbin Kim\n\nEnglish portfolio.\n')
    writeFileSync(path.join(root, 'portfolio.ko.md'), '# 김원빈\n\n한국어 포트폴리오.\n')
    return root
}

describe('site content', () => {
    it('blog_ai_backend_onprem__ac_1_lists_notes_and_both_portfolios_without_drafts', () => {
        const content = findSiteContent(fixtureRoot())
        expect(content.version).toBe(1)
        expect(content.documents).toEqual([
            {
                slug: '24-06-24-hello',
                title: 'Hello note',
                url: '/notes/24-06-24-hello',
                date: '2024-06-24',
                markdown: '## Body\nHello world.',
            },
            { slug: 'portfolio', title: 'Wonbin Kim', url: '/portfolio', markdown: '# Wonbin Kim\n\nEnglish portfolio.\n' },
            { slug: 'portfolio-ko', title: '김원빈', url: '/ko/portfolio', markdown: '# 김원빈\n\n한국어 포트폴리오.\n' },
        ])
    })

    it('blog_ai_backend_onprem__ac_1_portfolio_title_ignores_headings_inside_code_fences', () => {
        const root = path.join(tmp, 'content-fenced')
        mkdirSync(path.join(root, 'notes', '24'), { recursive: true })
        writeFileSync(path.join(root, 'portfolio.md'), '```sh\n# not a title\n```\n\n# Real Title\n')
        writeFileSync(path.join(root, 'portfolio.ko.md'), '```sh\n# only a comment\n```\n\n본문\n')
        const titles = findSiteContent(root).documents.map((d) => d.title)
        expect(titles).toEqual(['Real Title', 'portfolio-ko'])
    })

    it('blog_ai_backend_onprem__ac_1_build_writes_dist_ai_content_json', () => {
        const outDir = path.join(tmp, 'dist')
        const built = buildSite(outDir, {})
        expect(built.ok, built.log).toBe(true)
        const file = path.join(outDir, 'ai', 'content.json')
        expect(existsSync(file), 'dist/ai/content.json was written').toBe(true)
        const content = JSON.parse(readFileSync(file, 'utf8'))
        const urls = Object.fromEntries(content.documents.map((d: { slug: string; url: string }) => [d.slug, d.url]))
        expect(urls.portfolio).toBe('/portfolio')
        expect(urls['portfolio-ko']).toBe('/ko/portfolio')

        // Expected slugs come from the real content dir, listed independently of the loader.
        const files = walk(path.join(REPO_ROOT, 'content', 'notes')).filter((f) => f.endsWith('.md'))
        const drafts = files.filter((f) => path.basename(f).startsWith('_'))
        expect(drafts.length, 'content/ has a "_" note, so the check below is not vacuous').toBeGreaterThan(0)
        const published = files
            .filter((f) => !path.basename(f).startsWith('_'))
            .map((f) => path.dirname(f) + '-' + path.basename(f, '.md'))
        expect(content.documents.map((d: { slug: string }) => d.slug).sort()).toEqual(
            [...published, 'portfolio', 'portfolio-ko'].sort(),
        )
    }, 300_000)
})
