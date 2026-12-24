.PHONY: dev-server dev-web test-server test-web build-web build-server check

dev-server:
	cd server && cargo run

dev-web:
	cd web && npm run dev

test-server:
	cd server && cargo test

test-web:
	cd web && npm test

build-web:
	cd web && npm run build && touch dist/.gitkeep

build-server: build-web
	cd server && cargo build --release

check: test-web build-web test-server
	@echo "All Time Viewer 1.0 checks passed."
