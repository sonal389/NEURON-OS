"""Example automation: a short report on what is in your brain. Any .py or .sh file in this folder shows up in the Tools tab."""
import json
from pathlib import Path

root = Path(__file__).resolve().parent.parent
try:
    files = json.loads((root / "uploads" / "index.json").read_text())
except (OSError, ValueError):
    files = []
print(f"Files: {len(files)}   Words: {sum(f.get('words', 0) for f in files):,}   Size: {sum(f['size'] for f in files) / 1e6:.1f} MB")
for f in files[:15]:
    print(f"  {f['name']}  ({f.get('words', 0):,} words)")
