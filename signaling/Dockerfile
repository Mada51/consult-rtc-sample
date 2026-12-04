# syntax=docker/dockerfile:1
# 빌드 컨텍스트는 저장소 루트다. web을 함께 빌드해 한 이미지에서 서빙한다.

FROM node:22-slim AS build
WORKDIR /app
# 워크스페이스 정의가 모두 있어야 lockfile과 맞는다. e2e는 설치하지 않는다.
COPY package.json package-lock.json ./
COPY signaling/package.json signaling/
COPY web/package.json web/
COPY e2e/package.json e2e/
# proxy_ca는 TLS를 다시 종단하는 프록시 뒤(클라우드 세션)에서만 넘기는 CA 묶음이다.
# secret이라 이 RUN이 도는 동안에만 보이고 이미지 레이어와 환경변수에 남지 않는다.
# 넘기지 않으면(로컬, CI) 파일이 없어 npm ci만 실행한다.
RUN --mount=type=secret,id=proxy_ca \
    if [ -s /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi && \
    npm ci --workspace signaling --workspace web --include-workspace-root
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
RUN --mount=type=secret,id=proxy_ca \
    if [ -s /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi && \
    npm ci --omit=dev --workspace signaling && npm cache clean --force
COPY --from=build /app/signaling/dist signaling/dist
COPY --from=build /app/web/dist web/dist
ENV PORT=8080 \
    WEB_ROOT=/app/web/dist
EXPOSE 8080
USER node
HEALTHCHECK --interval=5s --timeout=3s --start-period=5s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "signaling/dist/index.js"]
