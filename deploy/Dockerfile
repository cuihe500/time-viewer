# Stage 1: Build React 19 + Vite PWA static assets
FROM node:22-alpine AS web-builder
WORKDIR /src/web

COPY web/package.json web/package-lock.json ./
RUN npm ci

COPY docs/openapi.yaml /src/docs/openapi.yaml
COPY web/ ./
RUN npm run build

# Stage 2: Embed web/dist into a single static Go binary
FROM golang:1.25-alpine AS go-builder
WORKDIR /src/server

ARG APP_VERSION=0.1.0

COPY server/go.mod server/go.sum ./
RUN go mod download

COPY server/ ./
COPY --from=web-builder /src/web/dist ./internal/webui/dist

RUN CGO_ENABLED=0 GOOS=linux go build \
    -trimpath \
    -ldflags="-s -w -X main.Version=${APP_VERSION}" \
    -o /out/time-viewer \
    ./cmd/server

# Stage 3: Minimal single-container runtime
FROM alpine:3.21 AS runtime
RUN apk add --no-cache ca-certificates tzdata \
    && adduser -D -u 10001 timeviewer \
    && mkdir -p /data/uploads \
    && chown -R timeviewer:timeviewer /data

WORKDIR /app
COPY --from=go-builder /out/time-viewer /app/time-viewer

USER timeviewer

ENV APP_ENV=production \
    APP_PORT=8080 \
    STORAGE_DIR=/data/uploads \
    TZ=Asia/Shanghai

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -qO- http://127.0.0.1:${APP_PORT}/api/v1/health >/dev/null 2>&1 || exit 1

ENTRYPOINT ["/app/time-viewer"]
