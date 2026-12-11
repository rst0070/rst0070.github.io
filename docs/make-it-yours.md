# Make it yours

Forking this repo gives you the site and the assistant. This page is the path from fork
to a running copy, and the list of every place my name is hardcoded. Budget an hour; the
model endpoint and the server's deployment are most of it.

## 1. Fork and rename

A GitHub *user site* must live in a repo named `<user>.github.io`. That is what keeps
Vite's `base` at its default `/` in `apps/web/vite.config.ts`. A project site
(`<user>.github.io/<repo>`) needs a `base`, every link in `apps/web/src/pages/` would need
the prefix, and so would every root-absolute asset path in `content/`.

```sh
gh repo fork rst0070/rst0070.github.io --clone --fork-name <user>.github.io
cd <user>.github.io
corepack enable && pnpm install
```

## 2. Have a model endpoint

The server needs one OpenAI-compatible Chat Completions endpoint that streams and supports
tool calling. It sends `Authorization: Bearer <LLM_API_KEY>` and the model name in
`LLM_MODEL`. A hosted API works as well as a self-hosted one. There is no embedding model
and no index to create.

`LLM_BASE_URL` is the base without `/v1` (the server appends `/v1/chat/completions`). Check
it before going further:

```sh
curl -sS <base-url>/v1/chat/completions -H "Authorization: Bearer <key>" \
  -H 'Content-Type: application/json' \
  -d '{"model":"<model>","messages":[{"role":"user","content":"hi"}]}'
```

The prompts and reply caps are tuned for a mid-size open model. `llm.maxTokens` and
`llm.reasoningBudget` in the chart are the knobs if yours reasons more or less.

## 3. Replace the identity

Each block is the current value and what to change. Search for `rst0070`, `Wonbin` and
`kwb0711` afterwards to catch anything this list misses.

Which site may call the server, and where it reads the content from:

```diff
 # deploy/helm/blog-ai-backend/values.yaml
 content:
-  url: https://rst0070.github.io/ai/content.json
+  url: https://<user>.github.io/ai/content.json
 allowedOrigins:
-  - https://rst0070.github.io
+  - https://<user>.github.io
```

The same defaults live in `apps/ai-backend/src/runtimeConfig.ts` (`CONTENT_URL`,
`ALLOWED_ORIGINS`) for runs outside the chart. The chart's image and chart repository
(`ghcr.io/rst0070/...`) are in `values.yaml` and in `.github/workflows/ai-backend.yaml`.

What the model is told it is answering about:

```diff
 # apps/ai-backend/src/core/service/prompt.ts
-        'You answer questions about rst0070.github.io, the personal site of Wonbin Kim (rst0070): its notes and the portfolio.',
+        'You answer questions about <user>.github.io, the personal site of <Name> (<user>): its notes and the portfolio.',
```

The site's name, description, canonical URL, and title template:

```diff
 # apps/web/src/head.ts
-export const baseUrl = 'https://rst0070.github.io'
-export const siteName = 'rst0070 - notes'
+export const baseUrl = 'https://<user>.github.io'
+export const siteName = '<user> - notes'
 ...
-    return `${title} | rst0070`
+    return `${title} | <user>`
```

The author name in the notes' JSON-LD, the header and footer:

```diff
 # apps/web/src/routes.ts, apps/web/src/pages/Layout.tsx, apps/web/src/pages/Home.tsx
-rst0070
+<user>
```

Analytics, in the document template every page is written into:

```diff
 # apps/web/index.html
-    <script async src="https://www.googletagmanager.com/gtag/js?id=G-CDVVPEEMR0"></script>
+    <script async src="https://www.googletagmanager.com/gtag/js?id=G-XXXXXXXXXX"></script>
 ...
-gtag('config', 'G-CDVVPEEMR0');
+gtag('config', 'G-XXXXXXXXXX');   // or remove both gtag scripts
```

The portfolio page carries a `Person` JSON-LD block and its own metadata. Rewrite the
constants at the top of the file, and the download name:

```diff
 # apps/web/src/pages/Portfolio.tsx
-const title = 'Wonbin Kim - AI Engineer | Portfolio'
-const description = 'Portfolio of Wonbin Kim — ...'
-const jsonLd = { '@type': 'Person', name: 'Wonbin Kim', ... }
+const title = '<Name> - <Role> | Portfolio'
+const description = '...'
+const jsonLd = { '@type': 'Person', name: '<Name>', ... }
 ...
-              download="Wonbin-Kim-Portfolio.pdf"
+              download="<Name>-Portfolio.pdf"
```

The PDF footer and the server URL the site falls back to when no variable is set:

```diff
 # apps/web/scripts/generate-pdf.mjs
-    <span>Wonbin Kim — Portfolio</span>
+    <span><Name> — Portfolio</span>
```

```diff
 # .github/workflows/deploy-web.yaml
-          VITE_AI_API_URL: ${{ vars.AI_BACKEND_URL || 'https://rst0070-ai-backend.kwb0711.workers.dev' }}
+          VITE_AI_API_URL: ${{ vars.AI_BACKEND_URL }}
```

The empty-state suggestions in the widget mention my topics:

```diff
 # apps/web/src/islands/chat/chat-panel.tsx
-const SITE_SUGGESTIONS = ['What does the author work on?', 'Which notes are about Kubernetes?'];
+const SITE_SUGGESTIONS = ['What does the author work on?', 'Which notes are about <topic>?'];
```

Files to delete, not edit. They verify *my* ownership with Google, Naver, and AdSense:

```diff
 apps/web/public/
-├── ads.txt
-├── google46bad5644771cd27.html
-├── naver1e2feb11078d7ad32b6f3b4e53609e3c.html
 ├── icon.jpg                    # replace: the favicon
├── og-image.jpg                # replace with yours, 1254×1254 is what src/head.ts declares
└── assets/                     # my note images and portfolio media, replace with yours
```

And the content itself:

```diff
 content/
-├── notes/20 ... 26/            # my notes
-└── portfolio.md                # my portfolio
+├── notes/<yy>/<mm-dd-slug>.md  # see writing.md for the format
+└── portfolio.md                # any markdown, no frontmatter
```

`LICENSE` covers the code. Add your own notice for your content.

## 4. Wire GitHub

| Kind | Name | Value |
|---|---|---|
| Repository variable | `AI_BACKEND_URL` | The server's public URL, e.g. `https://ai.<your-domain>`. The site build inlines it into the widget as `VITE_AI_API_URL` |

Then Settings → Pages → Source: **GitHub Actions**. The Pages workflow uploads its own
artifact and needs no branch. Publishing the image and chart to GHCR uses the workflow's
own `GITHUB_TOKEN`; nothing else is needed.

## 5. Release the server

A tag is the release. It publishes `ghcr.io/<user>/blog-ai-backend:<version>` and the chart
`oci://ghcr.io/<user>/charts/blog-ai-backend:<version>` (see
[ARCHITECTURE.md](../apps/ai-backend/ARCHITECTURE.md#releasing)):

```sh
git tag blog-ai-backend/v0.1.0
git push origin blog-ai-backend/v0.1.0
```

## 6. Deploy it

Any Kubernetes cluster that can reach the model endpoint will do. The key goes in a Secret,
the rest in values:

```sh
kubectl create secret generic blog-ai-backend --from-literal=LLM_API_KEY=<key>
helm install blog-ai-backend oci://ghcr.io/<user>/charts/blog-ai-backend --version 0.1.0 \
  --set llm.baseUrl=<base-url> --set llm.model=<model> \
  --set ingress.enabled=true --set ingress.host=ai.<your-domain>
```

The rate limit counts requests per `CF-Connecting-IP`, so put the server behind Cloudflare
(a tunnel to the ingress, for example) and nothing else. A caller that reaches it directly
can send any value and is never limited. See [ai-chat.md](ai-chat.md#what-bounds-it).

Without Kubernetes, the server is one Node process: `pnpm --filter @rst0070/ai-backend build`,
then `LLM_BASE_URL=... LLM_MODEL=... LLM_API_KEY=... node dist/server.js` (or the image).

## 7. First deploy and check

```text
push to main
  deploy-web.yaml
    build + deploy        # publishes the site and /ai/content.json, widget pointed at AI_BACKEND_URL
  ai-backend.yaml
    check                 # typecheck, lint, test, image smoke test, chart render
the server
  loads content.json      # /readyz is 503 until it has, then 200
```

After that, a content push needs nothing from the backend: the server picks up the new
`content.json` within `content.refreshSeconds` (5 minutes). Only a code change to the
server needs a new tag.

```sh
curl -sS https://ai.<your-domain>/readyz
curl -sS https://ai.<your-domain>/chat \
  -H 'Content-Type: application/json' \
  -d '{"messages":[{"role":"user","content":"What is this site about?"}]}'
```

A JSON answer with `citations` means the catalog is loaded and the model is reachable.
`not-ready` means the server has not loaded `content.json` yet (check `content.url`), and
a 502 `unknown` means it cannot reach the model. Open the site and the launcher button
should be in the bottom corner.
