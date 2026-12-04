# syntax=docker/dockerfile:1
# 빌드 컨텍스트는 저장소 루트다. web을 함께 빌드해 한 이미지에서 서빙한다.

FROM node:22-slim AS build
WORKDIR /app
# 워크스페이스 정의가 모두 있어야 lockfile과 맞는다. e2e는 설치하지 않는다.
COPY package.json package-lock.json ./
COPY signaling/package.json signaling/
COPY web/package.json web/
COPY e2e/package.json e2e/
RUN npm ci --workspace signaling --workspace web --include-workspace-root
COPY tsconfig.base.json ./
COPY signaling signaling
COPY web web
RUN npm run build --workspace signaling --workspace web

FROM node:22-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY signaling/package.json signaling/
COPY web/package.json web/
COPY e2e/package.json e2e/
RUN npm ci --omit=dev --workspace signaling && npm cache clean --force
COPY --from=build /app/signaling/dist signaling/dist
COPY --from=build /app/web/dist web/dist
ENV PORT=8080 \
    WEB_ROOT=/app/web/dist
EXPOSE 8080
USER node
HEALTHCHECK --interval=5s --timeout=3s --start-period=5s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "signaling/dist/index.js"]
