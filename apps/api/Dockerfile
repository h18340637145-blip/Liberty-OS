FROM node:22-alpine AS base
RUN npm install -g pnpm@10.33.0 --registry=https://mirrors.cloud.tencent.com/npm/ && \
    pnpm config set registry https://mirrors.cloud.tencent.com/npm/
WORKDIR /app

FROM base AS build
COPY package.json pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY apps/api/package.json ./apps/api/package.json
RUN pnpm install --frozen-lockfile=false

COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
COPY cloudbase/migrations ./cloudbase/migrations
RUN pnpm --filter @liberty/shared build && pnpm --filter @liberty/api build

FROM node:22-alpine AS runner
RUN sed -i 's/dl-cdn.alpinelinux.org/mirrors.cloud.tencent.com/g' /etc/apk/repositories && \
    apk add --no-cache ffmpeg
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
COPY --from=build /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared ./packages/shared
COPY --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --from=build /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/cloudbase/migrations ./cloudbase/migrations

EXPOSE 3001
CMD ["node", "apps/api/dist/server.js"]
