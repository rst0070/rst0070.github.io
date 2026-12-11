# rst0070.github.io

Personal notes and portfolio, published at [rst0070.github.io](https://rst0070.github.io/),
with a chat assistant that answers questions from the site's own content and cites the
notes it used.

- **The site is static.** Vite and a prerender script write plain HTML at build time and
  GitHub Pages serves it. Only small islands (theme, TOC, chat) run in the browser.
- **The assistant is one small Node server** with no database and no sessions. The browser
  holds the conversation and sends it back every turn.
- **No vector index.** The site build publishes its notes as one `content.json`; the server
  loads it, refreshes it every few minutes, and the model searches and reads it through
  tools. Push a note and the assistant sees it once the site is deployed.
- **Any OpenAI-compatible model.** The server talks to a chat endpoint with tool calling,
  named by `LLM_BASE_URL` and `LLM_MODEL`. For the model, I serve Gemma on my own GPU.

```mermaid
flowchart LR
    md["content/*.md"] -->|"vite build + prerender"| pages[GitHub Pages]
    pages -->|"/ai/content.json"| server[ai-backend]
    pages -->|"POST /chat"| server
    server -->|"chat + tools"| llm[OpenAI-compatible model]
    server -->|"SSE stream + citations"| pages
```

## Repository map

```text
content/                 # the writing: notes/<yy>/<mm-dd-slug>.md and portfolio.md
apps/
├── web/                 # the site: React pages prerendered by Vite, renders content/ and hosts the chat widget
└── ai-backend/          # Node server: /chat, answered from the site's content through tools
packages/
└── content/             # note types, slug rules and loaders shared by the site and the server
docs/                    # explainers and guides (start with ai-chat.md)
.github/workflows/       # deploy-web.yaml builds and publishes the site; ai-backend.yaml checks the chat server; a blog-ai-backend/vX.Y.Z tag publishes its image and chart
deploy/helm/             # the Helm chart for the chat server
```

## Quick start

Node 24 and pnpm 11 (the version is pinned in `package.json`, so `corepack enable` is enough).

```sh
pnpm install
pnpm dev            # the site at http://localhost:3000, without the chat widget
```

The widget renders only when it knows where the chat server is. To run the whole thing locally,
follow [Running the assistant locally](docs/ai-chat.md#running-it-locally). To deploy your
own copy, follow [Make it yours](docs/make-it-yours.md).

## Documentation

| Read this | To learn |
|---|---|
| [docs/ai-chat.md](docs/ai-chat.md) | How the assistant works end to end, what it costs, and the decisions behind it |
| [docs/make-it-yours.md](docs/make-it-yours.md) | Forking the repo: the model endpoint, deploying the server, GitHub settings, and every hardcoded value to replace |
| [docs/writing.md](docs/writing.md) | Writing a note: frontmatter, drafts, slugs, images, and what a push triggers |
| [apps/web/README.md](apps/web/README.md) | The site: features of a note page, the PDF build, environment variables |
| [apps/ai-backend/ARCHITECTURE.md](apps/ai-backend/ARCHITECTURE.md) | The server's contract: HTTP API, configuration, layer rules, the content catalog, releasing |

## License

The code is [MIT](LICENSE). The writing under `content/` and the images under
`apps/web/public/assets/` are © Wonbin Kim and are not covered by it. Fork the code and
bring your own content.
