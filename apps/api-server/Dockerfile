FROM node:22-alpine

WORKDIR /app
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api-server/package.json apps/api-server/package.json
COPY packages/shared-types/package.json packages/shared-types/package.json
COPY packages/game-engine/package.json packages/game-engine/package.json
RUN pnpm install --frozen-lockfile

COPY . .
EXPOSE 4000
CMD ["pnpm", "--filter", "@smart-classroom/api-server", "start"]
