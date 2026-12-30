#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FRONTEND_DIR="$ROOT_DIR/frontend"
BACKEND_DIR="$ROOT_DIR/backend"
WEB_DIR="$BACKEND_DIR/cmd/server/web"
OUTPUT_DIR="${OUTPUT_DIR:-$ROOT_DIR/dist}"
OUTPUT_NAME="${OUTPUT_NAME:-zhijian}"

if ! command -v pnpm >/dev/null 2>&1; then
  echo "pnpm is required to build the frontend" >&2
  exit 1
fi
if ! command -v go >/dev/null 2>&1; then
  echo "Go is required to build the backend" >&2
  exit 1
fi

echo "Building frontend..."
pnpm --dir "$FRONTEND_DIR" install --frozen-lockfile
pnpm --dir "$FRONTEND_DIR" build

echo "Embedding frontend assets..."
rm -rf "$WEB_DIR"
mkdir -p "$WEB_DIR"
cp -R "$FRONTEND_DIR/dist/." "$WEB_DIR/"

echo "Building server..."
mkdir -p "$OUTPUT_DIR"
(
  cd "$BACKEND_DIR"
  go build -trimpath -ldflags='-s -w' -o "$OUTPUT_DIR/$OUTPUT_NAME" ./cmd/server
)

echo "Built: $OUTPUT_DIR/$OUTPUT_NAME"
