# Build context is the repo root (pnpm workspace):
#   docker build -f apps/ai-backend/Dockerfile -t blog-ai-backend .
# Base images are pinned by digest (tag: 22-slim). Bump both together.
FROM node:22-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo
# Manifests first so the install layer is cached until a dependency changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/ai-backend/package.json apps/ai-backend/
COPY apps/web/package.json apps/web/
COPY packages/content/package.json packages/content/
RUN pnpm install --frozen-lockfile --filter @rst0070/ai-backend...
# Only what the bundle needs: no local node_modules or dist can leak in.
COPY packages/content/src packages/content/src
COPY apps/ai-backend/tsconfig.json apps/ai-backend/
COPY apps/ai-backend/src apps/ai-backend/src
RUN pnpm --filter @rst0070/ai-backend build

# The esbuild bundle has no external imports, so the runtime needs no node_modules.
FROM node:22-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb
LABEL org.opencontainers.image.source=https://github.com/rst0070/rst0070.github.io
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=build /repo/apps/ai-backend/dist/server.js ./dist/server.js
# Numeric, so Kubernetes runAsNonRoot can verify it.
USER 1000:1000
EXPOSE 8080
CMD ["node", "dist/server.js"]
