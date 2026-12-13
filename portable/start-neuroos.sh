#!/bin/bash
# Starts NeuroOS on a Mac or on Linux.
cd "$(dirname "$0")" || exit 1
page() { if command -v open >/dev/null && [ "$(uname)" = Darwin ]; then open "$1"; else xdg-open "$1" >/dev/null 2>&1 || true; fi; }
new_enough() { "$1" -e 'process.exit(Number(process.versions.node.split(".")[0])>=18?0:1)' 2>/dev/null; }
NODE=""
for n in "$(command -v node)" /opt/homebrew/bin/node /usr/local/bin/node "$HOME"/.nvm/versions/node/*/bin/node; do
  if [ -x "$n" ] && new_enough "$n"; then NODE="$n"; break; fi
done
if [ -z "$NODE" ]; then
  echo; echo "  NeuroOS needs Node.js 18 or newer. It is free. Opening the download page: https://nodejs.org"
  echo "  Install it, then start NeuroOS again."; echo
  page https://nodejs.org; read -r -p "  Press Enter to close. " _; exit 1
fi
PY=""
for p in python3 /opt/homebrew/bin/python3 /usr/local/bin/python3; do
  if command -v "$p" >/dev/null && "$p" -c 'import sys;sys.exit(sys.version_info<(3,9))' 2>/dev/null; then PY="$p"; break; fi
done
[ -z "$PY" ] && { echo; echo "  Python 3.9 or newer was not found. NeuroOS opens, but reading files, search, music and pictures need it: https://www.python.org/downloads/"; }
exec "$NODE" start.mjs "$@"
