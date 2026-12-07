# Build context is the repo root (pnpm workspace):
#   docker build -f apps/ai-backend/Dockerfile -t blog-ai-backend .
FROM node:22-slim AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo
# Manifests first so the install layer is cached until a dependency changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/ai-backend/package.json apps/ai-backend/
COPY apps/web/package.json apps/web/
COPY packages/content/package.json packages/content/
RUN pnpm install --frozen-lockfile --filter @rst0070/ai-backend...
COPY packages/content packages/content
COPY apps/ai-backend/tsconfig.json apps/ai-backend/
COPY apps/ai-backend/src apps/ai-backend/src
RUN pnpm --filter @rst0070/ai-backend build

# The esbuild bundle has no external imports, so the runtime needs no node_modules.
FROM node:22-slim
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=build /repo/apps/ai-backend/dist/server.js ./dist/server.js
USER node
EXPOSE 8080
CMD ["node", "dist/server.js"]
