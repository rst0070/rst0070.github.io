# ai-backend architecture

A Node server that answers chats about the site's content. There is no vector
index: the model searches and reads the published notes through tools, on any
OpenAI-compatible model server (`LLM_BASE_URL`). Plan and history: #20
(feature), #26 (this package), #52 (the move off Cloudflare).

Keep this document current when layers, rules or contracts change.

## HTTP API

| Endpoint | Request | Response |
|---|---|---|
| `POST /chat` | `{ messages: { role: 'user' \| 'assistant', content: string }[], scope?: 'page' \| 'site', page?: string }` | `{ message: { role: 'assistant', content: string }, citations: { slug, title, url }[] }`, or a stream with `Accept: text/event-stream` |
| `GET /healthz` | none | 200 `{ ok: true }` while the process runs |
| `GET /readyz` | none | 200 `{ ok: true }` once the catalog has loaded once, else 503 `{ error: 'not-ready' }` |

Anything else is 404 (`/admin/reindex*` is gone), a wrong method 405.

- The server keeps no conversation. The client holds it and sends it every turn.
- `system` is not an accepted role. The system prompt is always built on the server.
- Citations are not sent back. `[n]` in the answer is `citations[n - 1]`.
- `page` is the page the reader is on, sent whenever there is one. `scope` is `'site'` by default; `'page'` requires `page` (else 400) and limits the whole turn to that page. A `page` the catalog does not hold is 404 `no-source` in page scope and ignored in site scope. The old `slug` field is not read.
- `/chat` before the catalog has loaded is 503 `not-ready`.
- **Streaming.** With `Accept: text/event-stream`, `/chat` answers with server-sent events:
  - `status` `{ tool: 'search' | 'read' }`, once per tool call, at any point in the reply
  - `citations` `{ citations }`, the full list, before the first `delta` and again before the next one whenever a tool call grew it
  - `delta` `{ text }`, repeated, across every round
  - `done` `{}`; or `error` `{ error: code }` if generation fails after the stream has started
  - a `: ping` comment whenever nothing has been written for `HEARTBEAT_SECONDS` (15), so a cold model load or several tool rounds do not trip an idle timeout
  The response is committed by its first write (ping, status or citations). A turn refused before that (bad request, `ChatError`, a model refusing the call) is an ordinary JSON error. A client that disconnects aborts the model call.
- **CORS.** `/chat` answers preflights and adds `Access-Control-Allow-Origin` (errors included) for origins in `ALLOWED_ORIGINS`. It is not access control: non-browser clients ignore it.
- **Rate limit.** `/chat` allows 5 requests a minute per `CF-Connecting-IP` (`unknown` when absent), counted in process, before reading the body. Over that: 429 `too-many-requests`.
  - **Network exposure.** The header is only trustworthy because Cloudflare overwrites it. The pod must be reachable only through the Cloudflare tunnel and the ingress behind it. A caller that reaches the pod directly (another pod, a port-forward, an ingress host outside the tunnel) can send a new value on every request and is never limited. Restricting that exposure belongs to the deployment, not this package.
- **Body size.** A `/chat` body is at most 512 KiB (`MAX_BODY_BYTES` in `route/chat.ts`, the only limit). The Node adapter buffers at most that plus one byte and the route answers 413 `body-too-large` with CORS headers. A failure of the adapter itself (a request that `Request` refuses) is a 500 without CORS.
- **Client disconnect.** The request's `signal` aborts when the client goes away, which cancels the model call. On the JSON path nothing is answered or logged as a model failure (the 499 is never read).
- Errors are `{ error: code }` with these statuses:
  - Request shape: 400.
  - `ChatError`: 400, except `no-source`, which is 404 (page scope with a page the catalog does not hold).
  - `ModelError`: `rate-limited` is 429 (the model server's 429), `unknown` is 502 (unreachable, 5xx, a bad stream). `quota-exhausted` is never produced.
  - Not ready: 503 `not-ready`. Rate limit: 429. Unknown path: 404. Wrong method: 405. Anything else: 500.

## Process lifecycle

- `pnpm build` bundles `src/server.ts` with esbuild into `dist/server.js` (Node 22, ESM, dependencies included, gitignored). `pnpm start` runs it with plain `node`, so production needs no `tsx` and no dev dependencies. `pnpm dev` runs the sources under `tsx watch`.
- On `SIGTERM` or `SIGINT` the process stops accepting connections and stops refreshing the catalog, lets requests in flight (event streams included) finish for up to 25 seconds (under Kubernetes' 30 second grace period), then cuts what is left and exits.

## Runtime configuration

Read by `server.ts` from the environment (`runtimeConfig.ts`).

| Env | Meaning | Default |
|---|---|---|
| `PORT` | listen port | `8080` |
| `ALLOWED_ORIGINS` | comma-separated CORS origins | `https://rst0070.github.io` |
| `LLM_BASE_URL` | OpenAI-compatible base, an http(s) URL without `/v1` (trailing slashes are stripped, a trailing `/v1` fails startup) | required |
| `LLM_MODEL` | model name sent to the model server | `gemma-4-26b-a4b-qat-gguf` |
| `LLM_API_KEY` | bearer key for the model server (secret) | required |
| `LLM_MAX_TOKENS` | most tokens one reply may generate, reasoning included | `LLM_PRESETS.chat.maxTokens` (1536) |
| `LLM_REASONING_BUDGET` | most of those the model may spend reasoning (`thinking_budget_tokens`), below `LLM_MAX_TOKENS` | `LLM_PRESETS.chat.reasoningBudget` (512) |
| `CONTENT_URL` | the site's `content.json` | `https://rst0070.github.io/ai/content.json` |
| `CONTENT_REFRESH_SECONDS` | catalog refresh period | `300` |

## Layers

Ports and adapters. Business logic in `src/core` is pure. Everything that
touches the outside is delivered to it through constructors.

```
server.ts         Node entry: process.env → catalog + rate limiter (process-wide) → DiContainer per request → route
  ↓
http/             routing, CORS, rate limit, parsing, event streams, Node adapter, status mapping (consumes usecases only)
  ↓ usecase instances, received as deps
core/             entity, port, usecase, service, error, config (pure)
  ↓ interfaces (core/port)
adapter/          LlmPort over an OpenAI-compatible server, ContentCatalog over the site's content.json
```

```
src/
  server.ts                Node entry, startServer(env, options)
  runtimeConfig.ts         env → settings, defaults, required values and URL checks
  refreshLoop.ts           catalog refresh schedule
  diContainer.ts           the only module naming concrete adapters
  core/
    entity/                chat (Message, ChatInput, ChatReply, Citation), content, llm
    port/                  LlmPort, ContentCatalog
    error/                 ChatError, ModelError, CatalogError
    usecase/               ChatUsecase (+ assertChattable, contextWindow, retrievalQuery)
    service/               prompt, tools, citationLog, citationMarkers, tokens (estimateTokens)
    config.ts              CHAT_POLICY, LLM_PRESETS
  adapter/                 OpenAiCompatibleLlmAdapter, SiteContentCatalog, sse
  http/                    router, cors, request, respond, rateLimiter, eventStream, nodeAdapter, route/{chat,health}
script/                    Node entry points run with tsx: ask.ts
```

## Layer rules

1. **Core imports nothing but core and pure packages.** Core may import other `core/` files and `@rst0070/content` (the pure entry; nothing uses it today). Anything else is banned, including `@rst0070/content/node`. Enforced by ESLint as an allowlist.
2. **Core uses ECMAScript only.** No `fetch`, `Request`, `crypto`, `TextEncoder`, `console`, `process` or `AbortSignal` (core's `CancelSignal` is the part it needs). `tsconfig.core.json` (`lib: ["ES2022"]`, `types: []`) enforces this as an allowlist, even though the package as a whole has Node types.
3. **Ports wrap the outside world.** The model server and the site's content are ports.
4. **Vendor details stop at the adapter.** Request and response shapes, stream parsing and error codes live in `adapter/`.
5. **Core throws core's types.** Adapters map platform failures to `ModelError` and `CatalogError`. `http/respond.ts` maps core errors to statuses.
6. **Adapters import only `core/entity`, `core/port` and `core/error`.**
7. **`http/` consumes usecases only**, plus core entities and errors. It never imports adapters, ports or services. Each route declares a `*Deps` interface, and `DiContainer` implements them all. HTTP-only concerns (the rate limiter, allowed origins, the heartbeat) are declared in `http/` too and handed through the container; core never sees them.
8. **Usecases are classes whose dependencies arrive in the constructor.** Dep-free policy is a module-level export beside its usecase.
9. **Dependencies are delivered, never fetched.** Only `server.ts` reads the environment, as `process.env` or `import { env } from 'node:process'`.
10. **`script/` is its own entry.** It may import `core/entity` and `core/service`. Its HTTP calls are plain `fetch`.
11. **One container per request; process-wide state is created by `server.ts` and handed in.** The container, and so the usecase and the model adapter, is rebuilt per request. Only two things outlive a request: the catalog (written only by its own load and refresh, every read sees one consistent copy) and the rate limiter. There is no other module-level mutable state.
12. **`diContainer.ts` is imported only by `server.ts`** and its own test.

Enforcement:
- ESLint (`eslint.config.js`) enforces rules 1, 6, 7, 9, 10 and 12, using `import-x/no-restricted-paths` zones, `no-restricted-imports` and `no-restricted-properties`.
- `tsconfig.core.json` enforces rule 2.
- A `__tests__` directory obeys the zone of the layer it lives in. The exception is `src/__tests__/`, which may import anything but is the only place that imports the container besides `server.ts`.

## Chat turn

`ChatUsecase.start`, with values from `CHAT_POLICY` and `LLM_PRESETS`:

1. **Validate** with `assertChattable`: at least one message, the last a non-blank user message, every message ≤ `maxMessageLength`.
2. **Take the context window** with `contextWindow`: the last 6 messages, starting at a user message.
3. **Context.** Citation markers (`[1]`, `[1, 2]`, `【1†…】`, `[Source 1]`) are stripped from earlier assistant messages. Scope `site`: pre-search the catalog with `retrievalQuery` (the window's user messages, newest first). Scope `page`: read the page itself (sections that exceed `maxPageContextTokens` are named by heading), or `no-source` if the catalog lacks it.
4. **Build the system prompt** with `buildSystemPrompt`: the rules, the document list (slug, title, date, headings), the sections in context, and the current page when `page` is given. In page scope the list holds only that page and the model is told to say the page does not cover a question rather than answer from elsewhere.
5. **Tool loop.** Call the model with `search` and `read`. Its text streams live; when the round ends, any tool calls run (`onTool` fires once per call, which becomes a `status` event) and the call repeats, at most `maxToolRounds` (3) rounds, a round with text and calls included. The assistant message sent back carries the round's text. The next call carries no tools. Text a round writes after its first tool call is dropped. In page scope `search` is pinned to the page and `read` of another slug returns `Error: out-of-scope`. A tool error (bad arguments, unknown slug or heading, out of scope) goes back to the model as the result text.
6. **Answer.** `deltas` is the text of every round, in order, with `\n\n` between two rounds that wrote text. `start` resolves once the model has accepted the first call, so that refusal happens before any text; the rest of the turn (tools, later rounds) runs as `deltas` is read, and a later failure is an `error` event. `citations` (documents whose sections the model was shown, first-seen order, append-only) is the list so far; the event stream reads it before each delta.
7. **Reply.** `/chat` streams the text as events, or `ChatUsecase.reply` collects it into one message.

`TurnOptions.signal` is passed to every `LlmPort.stream` call, so a disconnect cancels a model call in flight, a cold model load included.

## Content catalog

`SiteContentCatalog` fetches the site's `content.json`, splits documents into heading-delimited sections of at most `maxSectionTokens`, and keeps a keyword index in memory. `server.ts` loads it at startup and `refreshLoop.ts` refreshes it every `CONTENT_REFRESH_SECONDS` (and every 10 seconds until the first load succeeds). A failed refresh keeps the last good copy; `isReady()` stays true once any load has succeeded.

## Running

Every run, from `apps/ai-backend`:

```sh
LLM_BASE_URL=http://<model-host> LLM_API_KEY=... pnpm dev       # tsx watch; also reads .env if present
pnpm ask script/questions.example.json                          # run conversations against /chat (AI_BACKEND_URL, default http://localhost:8080)
```

To try the site's chat widget against it, start the server with
`ALLOWED_ORIGINS=http://localhost:3000` and run the site with the server's URL
(the widget is not rendered without it):

```sh
VITE_AI_API_URL=http://localhost:8080 pnpm --filter @rst0070/web dev
```

Checks: `pnpm typecheck`, `pnpm lint` and `pnpm test`.

## Releasing

A git tag is the release, and the only place the version is written:

```sh
git switch main && git pull
git tag blog-ai-backend/v0.1.2
git push origin blog-ai-backend/v0.1.2
```

The `ai-backend` workflow runs the checks on the tag, verifies the tagged commit is on
`main`, then publishes `ghcr.io/rst0070/blog-ai-backend:0.1.2` and
`oci://ghcr.io/rst0070/charts/blog-ai-backend:0.1.2` (chart `version` and `appVersion`
both set from the tag by `helm package`). Each is pushed only if that version is absent,
so re-running a failed release finishes it and nothing is ever overwritten. Pushes to
`main` only run the checks.

`Chart.yaml` holds `0.0.0-dev` as a placeholder; do not bump it. Rendering the chart from
source therefore points at a nonexistent image: pass `--set image.tag=<version>`.
