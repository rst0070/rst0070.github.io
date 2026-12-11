# Writing a note

A note is one markdown file. Its path decides its URL, its frontmatter decides its title
and date, and pushing it does the rest: the site rebuilds and the assistant learns it.

## Where it goes

```text
content/
├── notes/
│   ├── 26/
│   │   ├── 04-28-utilize-slm.md          # published
│   │   └── _07-30-draft-idea.md          # draft: ignored by the site and the assistant
│   └── 25/ ...
└── portfolio.md                          # one document, no frontmatter
apps/web/public/assets/notes/
└── 26/04-28/                              # images for that note, any layout works
```

The slug is the year folder joined to the file name. The site and the chat server share the rule
in `packages/content/src/note.ts`, so a note is the same document everywhere:

```text
content/notes/26/04-28-utilize-slm.md
  -> slug  26-04-28-utilize-slm
  -> url   /notes/26-04-28-utilize-slm
  -> on that page, the chat's "This page" scope is limited to this slug
```

Only the last two path segments matter, and nothing else in the path is parsed. A `_`
prefix on the file name makes it a draft.

## Frontmatter

```md
---
title: What a 0.8B Model Can't Do (and What It Actually Can)
date: 2026-04-28
lastmod: 2026-05-02
description: Five attempts at on-device knowledge extraction with Qwen 3.5 0.8B.
tags: llm, on-device, rag
---
```

| Field | Required | Used for |
|---|---|---|
| `title` | yes | Page title, notes list, the assistant's document list, citation text |
| `date` | yes | Sort order (newest first), prev/next links, `datePublished` |
| `lastmod` | no | `dateModified` and the sitemap; falls back to `date` |
| `description` | no | Meta description and social cards; falls back to a 160-character excerpt |
| `tags` | no | Comma-separated, becomes `keywords` in the page's JSON-LD |

The parser is deliberately simple: one `key: value` per line, quotes stripped, no nesting.

## What renders specially

````text
```python            -> Shiki highlighting, light and dark themes, a Copy button
```mermaid           -> a diagram rendered in the browser, with a fullscreen button
# Heading            -> an entry in the table of contents and an anchor
![alt](/assets/notes/26/04-28/plot.png)   -> root-absolute, from apps/web/public
````

Headings also decide where the assistant's sections break, so a note with a heading every
few paragraphs is found and read better than one long wall of text. A `#` inside a code
block is not a heading. A section longer than about 500 tokens is cut into parts at a line
break, so a very long code block can still span two parts.

## What a push does

```text
git push origin main (content/notes/26/04-28-utilize-slm.md)
  deploy-web.yaml
    build                  # vite build + prerender + portfolio.pdf + /ai/content.json, then publish to Pages
the chat server, within 5 minutes
  refresh content.json     # re-splits every document into sections, rebuilds the keyword index
```

Nothing runs on the backend for a content change. Renames, deletions and drafts work the
same way: the next `content.json` no longer holds the old slug, so the assistant stops
finding it at the next refresh.

## Checking before pushing

```sh
pnpm dev                                          # the site at http://localhost:3000
```

To ask the assistant about a note before publishing it, serve a local build and point the
server at its content (the rest is in [Running it locally](ai-chat.md#running-it-locally)):

```sh
pnpm --filter @rst0070/web build && npx serve -l 4173 apps/web/dist
CONTENT_URL=http://localhost:4173/ai/content.json LLM_BASE_URL=... LLM_API_KEY=... \
  pnpm --filter @rst0070/ai-backend dev
```

## The portfolio

`content/portfolio.md` is plain markdown with no frontmatter. It renders at `/portfolio`
with the same pipeline as a note, reaches the assistant under the slug `portfolio`, and is
rendered to `portfolio.pdf` by headless Chrome during the build (see
[apps/web/README.md](../apps/web/README.md)).
