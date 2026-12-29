#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "Note: ffmpeg not found. Video merging, MP3 conversion, trim, compress, and GIF export need ffmpeg."
fi

PORT="${PORT:-8080}"
HOST="${HOST:-0.0.0.0}"

echo "Starting ClipVault on http://localhost:${PORT} ..."
exec python3 -m uvicorn backend.main:app --host "$HOST" --port "$PORT"
