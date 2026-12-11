# How the chat assistant works

A reader opens the chat on any page and asks a question. The answer is generated from the
site's own notes and portfolio, streams in as it is written, and ends with links to the
notes it came from. This page shows the whole loop, what bounds it, and why it is built
this way. The server's exact contract lives in
[apps/ai-backend/ARCHITECTURE.md](../apps/ai-backend/ARCHITECTURE.md).

## One question, end to end

```mermaid
sequenceDiagram
    participant R as Reader
    participant W as Chat widget, apps/web
    participant K as Node server, apps/ai-backend
    participant C as Catalog, in memory
    participant L as Model, OpenAI-compatible
    R->>W: "What are the key takeaways?"
    W->>K: POST /chat with messages, scope and page, Accept text/event-stream
    K->>K: not ready? rate limit, validate, keep the last 6 messages
    K->>C: pre-search(user messages), or read(page) in page scope
    K-->>W: ": ping" while nothing else is written
    loop at most 3 rounds
        K->>L: chat(system prompt, messages, tools)
        L-->>K: tool calls: search or read
        K-->>W: event: status { tool }
        K->>C: search(query, slug?) or read(slug, heading?)
    end
    K->>L: final chat, no tools, stream
    K-->>W: event: citations [{slug,title,url}]
    L-->>K: text deltas
    K-->>W: event: delta { text } ... then done
    W-->>R: Markdown answer, [1] linked to its source
```

The server keeps no session and no chat history. The browser sends the conversation so far
on every turn, and the server searches again every turn. The only state that outlives a
request is the catalog and the per-IP request counts.

## Content: how the notes reach the server

The site build publishes every published note, the English portfolio and the Korean
portfolio as one file, `https://rst0070.github.io/ai/content.json`. The server loads it at
startup and again every `CONTENT_REFRESH_SECONDS` (300), so a content change needs no
backend deploy.

```text
startup
  catalog.refresh()                 # GET content.json, split into sections, build the keyword index
  until the first success: retry every 10 s    # /readyz is 503, and /chat answers 503 not-ready
every CONTENT_REFRESH_SECONDS
  catalog.refresh()                 # a bad status or bad JSON keeps the last good copy
```

There is no embedding model and no vector index. With about 80 documents, a document list
in the prompt plus keyword search is enough, and the only model to run is the chat model.

## Tools

The model can call two tools, at most 3 rounds per turn. Both reach only the published
documents; nothing fetches a URL.

```text
search { query, slug? }   -> ranked sections (slug, title, heading, text)
read   { slug, heading? } -> that document's sections, or that one section
bad arguments, unknown slug or heading -> an error text the model reads; the turn goes on
```

A server-side search on the question runs first and its results go into the prompt, so a
simple question costs one model call. In page scope there is no pre-search: the page itself
goes into the prompt, `search` sees only that page, and `read` of another page is an
error.

## The prompt

The pre-search results and the document list go into the single system message. The
reader's messages reach the model unchanged.

```text
You answer questions about rst0070.github.io, the personal site of Wonbin Kim ...

Rules:
- Answer only from the site's content, using the search and read tools to find more of it.
- Reply in the language of the user's latest message.
- Cite sources by the number in their heading, like [1].
- Keep answers concise.
- The reader is on the page "<title>" (<url>), slug <slug>.    # whenever a page is sent

Documents:
- <slug>: <title> (<date>) [<heading> | <heading> | ...]

Sections found for the question:      # "The page:" in page scope

### [1] <title> > <heading> (<url>, slug: <slug>)
<section text>
```

Citations are the documents whose sections the model was shown, in first-seen order, sent
once before the first word of the answer. `[n]` in the answer is citation `n - 1`. The
widget turns each marker into a link. Answer text streams only from the call made without
tools, so text from a tool round never reaches the reader.

## The widget

```tsx
<Layout> (apps/web/src/pages/Layout.tsx)  # prerendered; emits the "chat" island marker
  <ChatWidget> (apps/web/src/islands/chat/chat-widget.tsx, mounted by entry-client)
    location.pathname -> pageSlugFromPath()  # /notes/<slug> or /portfolio, else undefined
    useChat(API_URL, pageSlug)               # turns saved to sessionStorage, so they survive page loads
    <ChatPanel> (lazy, loaded on first open)
      <ReactMarkdown> with citation markers linked, each question labelled with its scope
      <ol class="chat-sources">              # the cited sources, captioned
      scope toggle above the input: "This page" | "Whole site"   # only on a page with a slug
```

The reader picks the scope; it starts on "This page". Every request sends the page the
reader is on, so the prompt names it and "this post" means what the reader expects even in
site scope. Where there is no page (home, the notes list) the toggle is hidden and every
question goes out site-wide.

```text
on a page load in the same tab (sessionStorage key "chat")
  if the chat is empty: nothing to do
  otherwise: carry the conversation on, with the scope the toggle was left on
             # "This page" now means the new page
```

The widget is not rendered at all unless `VITE_AI_API_URL` was set at build time,
so a checkout without a backend still builds a working site.

## What bounds it

The model is self-hosted, so there is no per-token bill. The limits protect one model
server that answers one request at a time, not a budget.

| Limit | Value | Where it is set |
|---|---|---|
| Requests per reader | 5 a minute per `CF-Connecting-IP`, in process | `http/rateLimiter.ts` |
| Messages the model sees | last 6 | `CHAT_POLICY.contextWindow` |
| Sections pre-searched | 5 | `CHAT_POLICY.topK` |
| Tool rounds | 3, then an answer without tools | `CHAT_POLICY.maxToolRounds` |
| Reply length | 1536 tokens, of which at most 512 reasoning (`thinking_budget_tokens`) | Chart `llm.maxTokens`, `llm.reasoningBudget` (`LLM_MAX_TOKENS`, `LLM_REASONING_BUDGET`); defaults in `LLM_PRESETS.chat` |
| Section size | 500 tokens | `CHAT_POLICY.maxSectionTokens` |
| Idle time on a stream | a `: ping` every 15 s | `HEARTBEAT_SECONDS` |

The rate limit trusts `CF-Connecting-IP`, which Cloudflare overwrites. So the pod must be
reachable only through the tunnel and the ingress behind it; anyone who reaches it
directly can send any value and skip the limit. A second visitor waits behind the first;
there is no queue and no busy code. The model is
named by `LLM_MODEL` (default `gemma-4-26b-a4b-qat-gguf`), behind `LLM_BASE_URL`.

## Why it is built this way

- **The site stays static.** No server renders pages, so hosting is free and the only
  moving part is one backend that can fail without taking the site down.
- **The client holds the history.** No store to run, nothing to expire, no personal data
  at rest. The server keeps only the last six messages anyway.
- **Tools instead of vectors.** No embedding model to host beside the chat model and no
  index to keep in step with the notes; a listed catalog plus keyword search is enough for
  a site this size.
- **Status and pings.** A cold model load or several tool rounds can outlast an idle
  timeout, so the stream says it is alive. The widget ignores both.
- **Everything outside is behind an interface.** `src/core` is plain TypeScript with no
  `fetch`, no `crypto`, no `console`. ESLint and a second `tsconfig` enforce it, so the
  turn logic is unit-tested with fakes.

## Where to look

```text
apps/ai-backend/src/
├── server.ts                # Node entry: env -> catalog, limiter -> container -> router
├── core/
│   ├── config.ts            # CHAT_POLICY, LLM_PRESETS
│   ├── usecase/chat.ts      # the turn: validate, window, pre-search, tool loop, stream
│   └── service/             # prompt.ts, tools.ts, citationLog.ts, tokens.ts
├── adapter/                 # OpenAI-compatible LLM, site content catalog
└── http/                    # routes, CORS, rate limit, SSE, Node adapter
apps/ai-backend/script/
└── ask.ts                   # run a question file against /chat, for eval
apps/web/src/islands/chat/   # the widget
```

## Running it locally

```sh
# terminal 1: the server, against an OpenAI-compatible endpoint you can reach
LLM_BASE_URL=http://<model-host> LLM_MODEL=<model> LLM_API_KEY=... \
  ALLOWED_ORIGINS=http://localhost:3000 pnpm --filter @rst0070/ai-backend dev

# terminal 2: the site with the widget pointed at the server
VITE_AI_API_URL=http://localhost:8080 pnpm --filter @rst0070/web dev
```

To judge answers without the UI, write a question file and run it:

```sh
pnpm --filter @rst0070/ai-backend ask script/questions.example.json > answers.md
```

In production the server runs as plain `node dist/server.js` (`pnpm build`, then `pnpm
start`). On SIGTERM it stops accepting connections and lets answers in flight finish for
up to 25 seconds before exiting, so a rollout does not cut a chat mid-answer.

If the model server loads models on demand, the first answer after a quiet spell waits
for that load; the pings keep the stream open meanwhile.
