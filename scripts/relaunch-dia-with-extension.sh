#!/bin/sh
set -eu

PROJECT_ROOT="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
EXTENSION_ROOT="$PROJECT_ROOT/.output/chrome-mv3"

if [ ! -d "$EXTENSION_ROOT" ]; then
  echo "Extension build output not found: $EXTENSION_ROOT" >&2
  echo "Run: pnpm build" >&2
  exit 1
fi

pkill -f '/Applications/Dia.app/Contents/MacOS/Dia' || true
sleep 1

open -na '/Applications/Dia.app' --args --load-extension="$EXTENSION_ROOT"

echo "Dia relaunched with unpacked extension:"
echo "  $EXTENSION_ROOT"
