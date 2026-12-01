# syntax=docker/dockerfile:1.6
# 多阶段构建：teacher-web (Vite + React 19 + Three.js)
FROM node:22-alpine AS deps
WORKDIR /app
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/teacher-web/package.json apps/teacher-web/package.json
COPY packages/shared-types/package.json packages/shared-types/package.json
COPY packages/game-engine/package.json packages/game-engine/package.json
COPY packages/game-renderer/package.json packages/game-renderer/package.json
COPY packages/territory-core/package.json packages/territory-core/package.json
RUN pnpm install --frozen-lockfile

FROM node:22-alpine AS builder
WORKDIR /app
RUN corepack enable
COPY --from=deps /app /app
COPY tsconfig.base.json ./
COPY packages/shared-types ./packages/shared-types
COPY packages/game-engine ./packages/game-engine
COPY packages/game-renderer ./packages/game-renderer
COPY packages/territory-core ./packages/territory-core
COPY apps/teacher-web ./apps/teacher-web

ARG VITE_API_URL=""
ENV VITE_API_URL=${VITE_API_URL}

RUN pnpm --filter @smart-classroom/teacher-web exec vite build

FROM nginx:1.27-alpine AS runner
COPY --from=builder /app/apps/teacher-web/dist /usr/share/nginx/html
COPY apps/teacher-web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
