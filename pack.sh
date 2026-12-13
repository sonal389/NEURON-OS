#!/bin/bash
# Makes the zips for other computers, in dist/. They never contain your brain, your files or your keys.
set -e
cd "$(dirname "$0")"
OUT="$PWD/dist"; TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
mkdir -p "$OUT"; rm -f "$OUT"/NeuroOS-*.zip
make() {   # name, then the start files it needs
  local dir="$TMP/$1/NeuroOS"; mkdir -p "$dir"; local name="$1"; shift
  cp -R ui py skills scripts docs media server.mjs mcp.mjs terminal.mjs start.mjs README.md .env.example "$dir/"
  find "$dir" \( -name __pycache__ -o -name .DS_Store \) -prune -exec rm -rf {} +
  for f in "$@"; do cp -p "$f" "$dir/"; done
  mkdir "$dir/mac"; cp mac/*.swift mac/*.icns mac/build.sh neuron.py "$dir/mac/"; mv "$dir/mac/neuron.py" "$dir/"
  for bad in .env database uploads; do [ ! -e "$dir/$bad" ] || { echo "Stopped: $bad must not be in the zip"; exit 1; }; done
  if grep -rElI '(sk-|gsk_|hf_|ghp_)[A-Za-z0-9]{20,}' "$dir"; then echo "Stopped: that looks like a key"; exit 1; fi
  (cd "$TMP/$name" && zip -qry -X "$OUT/$name.zip" NeuroOS)
  echo "$OUT/$name.zip  $(du -h "$OUT/$name.zip" | cut -f1)"
}
# Windows gets one .exe with Node and Python inside
node windows/build.mjs; mkdir -p "$TMP/w/NeuroOS"; cp dist/NeuroOS.exe "$TMP/w/NeuroOS/"; perl -pe 's/\r?\n/\r\n/' "portable/READ ME FIRST.txt" > "$TMP/w/NeuroOS/READ ME FIRST.txt"
(cd "$TMP/w" && zip -qr -X "$OUT/NeuroOS-Windows.zip" NeuroOS); echo "$OUT/NeuroOS-Windows.zip  $(du -h "$OUT/NeuroOS-Windows.zip" | cut -f1)"
make NeuroOS-Mac-Linux "portable/Start NeuroOS.command" portable/start-neuroos.sh "portable/READ ME FIRST.txt"
