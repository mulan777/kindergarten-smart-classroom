FROM node:22-alpine

WORKDIR /app
RUN corepack enable

# Optional dynamic TTS for custom kid names (all fixed prompts are already baked into assets/audio)
RUN apk add --no-cache python3 py3-pip && \
    pip3 install --break-system-packages --no-cache-dir edge-tts || true

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api-server/package.json apps/api-server/package.json
COPY packages/shared-types/package.json packages/shared-types/package.json
COPY packages/game-engine/package.json packages/game-engine/package.json
COPY packages/territory-core/package.json packages/territory-core/package.json
RUN pnpm install --frozen-lockfile

COPY tsconfig.base.json ./
COPY packages/shared-types ./packages/shared-types
COPY packages/game-engine ./packages/game-engine
COPY packages/territory-core ./packages/territory-core
COPY apps/api-server ./apps/api-server

EXPOSE 4000
CMD ["pnpm", "--filter", "@smart-classroom/api-server", "start"]
