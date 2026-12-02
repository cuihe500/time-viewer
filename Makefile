.PHONY: help dev-server dev-web api-gen sqlc-gen build-web build-server build test-server test-web check clean

help:
	@echo "time-viewer 常用研发命令："
	@echo "  make dev-server   启动 Go 后端开发服务 (默认 :8080)"
	@echo "  make dev-web      启动 Vite 前端开发服务 (默认 :5173，代理 /api 到 :8080)"
	@echo "  make api-gen      从 docs/openapi.yaml 生成前端强类型定义"
	@echo "  make sqlc-gen     从 server/internal/db 生成 sqlc 强类型代码"
	@echo "  make build        构建前端并嵌入单一 Go 二进制 (server/bin/time-viewer)"
	@echo "  make check        运行全量前后端自动化门禁 (go vet/test, tsc, vitest, vite build)"
	@echo "  make clean        清理本地构建产物"

dev-server:
	cd server && go run ./cmd/server

dev-web:
	cd web && npm run dev

api-gen:
	cd web && npm run api:gen

sqlc-gen:
	cd server/internal/db && (command -v sqlc >/dev/null 2>&1 && sqlc generate || go run github.com/sqlc-dev/sqlc/cmd/sqlc@v1.29.0 generate)

build-web:
	cd web && npm run build

embed-web: build-web
	rm -rf server/internal/webui/dist/*
	cp -R web/dist/. server/internal/webui/dist/
	touch server/internal/webui/dist/.gitkeep

build-server:
	cd server && mkdir -p bin && go build -trimpath -ldflags="-s -w" -o bin/time-viewer ./cmd/server

build: embed-web build-server

test-server:
	cd server && go vet ./... && go test -race ./...

test-web:
	cd web && npm run typecheck && npm run test && npm run build

check: test-server test-web

clean:
	rm -rf server/bin web/dist web/dev-dist
	find server/internal/webui/dist -mindepth 1 ! -name '.gitkeep' -delete
