# Stage 1: Build React + Vite SPA
FROM node:22-bookworm-slim AS web-builder
WORKDIR /build
COPY data ./data
COPY web/package.json web/package-lock.json ./web/
RUN cd web && npm ci
COPY web ./web
RUN cd web && npm run build

# Stage 2: Build Rust Axum server with embedded web/dist
FROM rust:1.88-bookworm AS server-builder
WORKDIR /build
COPY data ./data
COPY --from=web-builder /build/web/dist ./web/dist
COPY server/Cargo.toml server/Cargo.lock ./server/
COPY server/migrations ./server/migrations
COPY server/src ./server/src
ARG APP_VERSION=1.0.0
ENV APP_VERSION=${APP_VERSION}
RUN cd server && cargo build --release --locked --bin time-viewer

# Stage 3: Minimal non-root runtime image (UID 10001)
FROM debian:bookworm-slim AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates tzdata curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -g 10001 timeviewer \
    && useradd -u 10001 -g 10001 -M -s /usr/sbin/nologin timeviewer \
    && mkdir -p /app /data \
    && chown -R 10001:10001 /app /data

WORKDIR /app
COPY --from=server-builder /build/server/target/release/time-viewer /app/time-viewer

ARG APP_VERSION=1.0.0
ENV APP_VERSION=${APP_VERSION} \
    APP_ENV=production \
    APP_HOST=0.0.0.0 \
    APP_PORT=8080 \
    DATA_DIR=/data \
    TZ=Asia/Shanghai

USER 10001:10001
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8080/api/v1/health >/dev/null || exit 1

ENTRYPOINT ["/app/time-viewer"]
