#!/usr/bin/env python3
"""Start NeuroOS.

  python3 neuron.py             start everything and open the Mac app (or your browser)
  python3 neuron.py --browser   always open in the browser
  python3 neuron.py --serve     start the server only (the Mac app uses this)
"""
import json, os, random, shutil, signal, subprocess, sys, time, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
APP = next((a for a in (Path("/Applications/NeuroOS.app"), Path.home() / "Applications/NeuroOS.app") if a.exists()), ROOT / "NeuroOS.app")
TTY = sys.stdout.isatty()
c = lambda code, s: f"\033[{code}m{s}\033[0m" if TTY else s
VIOLET, BLUE, GREEN, DIM, BOLD = "38;5;141", "38;5;111", "38;5;79", "2", "1"


def port():
    try:
        for line in (ROOT / ".env").read_text().splitlines():
            if line.startswith("PORT="):
                return int(line.split("=", 1)[1].split("#")[0].strip())
    except (OSError, ValueError):
        pass
    return 5757


URL = f"http://127.0.0.1:{port()}"


def up():
    try:
        with urllib.request.urlopen(URL + "/api/config", timeout=2.5) as r:
            return json.loads(r.read())
    except (OSError, ValueError):
        return None




def stop_old():
    """An older NeuroOS is still running: stop it, after checking it really is ours."""
    pids = subprocess.run(["lsof", "-ti", f"tcp:{port()}", "-sTCP:LISTEN"], capture_output=True, text=True).stdout.split()
    for pid in pids:
        cmd = subprocess.run(["ps", "-p", pid, "-o", "command="], capture_output=True, text=True).stdout
        if "server.mjs" not in cmd:
            sys.exit(f"Port {port()} is used by another program. Change PORT in .env.")
        os.kill(int(pid), signal.SIGTERM)
    time.sleep(0.6)


def start():
    node = shutil.which("node") or next((p for p in ("/opt/homebrew/bin/node", "/usr/local/bin/node") if os.path.exists(p)), None)
    if not node:
        sys.exit("NeuroOS needs Node.js 18 or newer: https://nodejs.org")
    (ROOT / "database").mkdir(exist_ok=True)
    log = open(ROOT / "database" / "server.log", "w")
    p = subprocess.Popen([node, str(ROOT / "server.mjs")], cwd=ROOT, stdout=log, stderr=log, env={**os.environ, "NEURON_PYTHON": sys.executable})
    for _ in range(60):
        if up():
            return p
        if p.poll() is not None:
            sys.exit((ROOT / "database" / "server.log").read_text())
        time.sleep(0.15)
    sys.exit("The server did not start. See database/server.log")


def terminal_intro():
    """The boot sequence, in the terminal: 50 files coming online."""
    sys.path.insert(0, str(ROOT / "py"))
    sys.dont_write_bytecode = True
    from service import boot_files
    files = boot_files()
    print("\n  " + c(VIOLET, "◉") + c(BOLD, "  N E U R O O S") + c(DIM, "   waking up\n"))
    for i, f in enumerate(files, 1):
        bar = "█" * (i * 28 // len(files))
        print(f"\r\033[K  {c(GREEN, '✓')} {f['name'][:38]:<38} {c(DIM, str(max(1, f['size'] // 1024)).rjust(5) + ' KB')}  {c(GREEN, 'READY')}")
        print(f"  {c(VIOLET, bar)}{c(DIM, '·' * (28 - len(bar)))} {i}/{len(files)}", end="", flush=True)
        time.sleep(random.uniform(0.012, 0.04))
    print("\r\033[K\n  " + c(GREEN, f"All {len(files)} files ready."))


def main():
    args = set(sys.argv[1:])
    was_up = up()
    if was_up and was_up.get("version", 0) < 14:
        print("  Replacing the older NeuroOS that was still running…")
        stop_old(); was_up = None
    server = None if was_up else start()
    if "--serve" not in args:
        if TTY:
            terminal_intro()
        cfg = up() or {}
        ai = next((p for p in cfg.get("providers", []) if p["id"] == cfg.get("defaultProvider")), {})
        print(f"  {'AI':<8}{ai.get('name', '?')} · {ai.get('model') or 'auto'}" + ("" if ai.get("configured") else c("38;5;215", f"   needs {ai.get('needs')} in .env")))
        print(f"  {'Open':<8}{URL}\n")
        if APP.exists() and "--browser" not in args:
            subprocess.run(["open", str(APP)])
        else:
            subprocess.run(["open", URL])
    if not server:
        return
    signal.signal(signal.SIGTERM, lambda *_: (server.terminate(), sys.exit(0)))
    try:
        server.wait()
    except KeyboardInterrupt:
        server.terminate()
        print("\n  NeuroOS stopped.")


if __name__ == "__main__":
    main()
