ARG BUN_VERSION=1.4.5
FROM oven/bun:${BUN_VERSION} AS build
WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .

# Vite embeds these public client settings in the bundle.
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG VITE_ADMIN_GITHUB_USERNAME
RUN bun run build:docker

FROM oven/bun:${BUN_VERSION}-distroless
WORKDIR /app
ENV NODE_ENV=production

COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/src/service-status.ts ./src/

USER 65532:65532
EXPOSE 3001
CMD ["server/index.ts"]
