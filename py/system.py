"""The parts that differ between Windows, Mac and Linux: opening links and apps, and the Spotify app."""
import os, re, shutil, subprocess, sys, time
from pathlib import Path

WIN, MAC = sys.platform == "win32", sys.platform == "darwin"
quiet = {"creationflags": 0x08000000} if WIN else {}          # no black window flashing up on Windows


def run(args, **kw):
    return subprocess.run(args, capture_output=True, text=True, encoding="utf-8", errors="replace", **{"timeout": 20, **quiet, **kw})


def open_link(target):
    """A web page or a spotify: link, in whatever program handles it."""
    if WIN:
        os.startfile(target)
    elif MAC:
        run(["open", target])
    else:
        subprocess.Popen(["xdg-open", target], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def open_app(name):
    """True if an app with this name was found and opened."""
    if MAC:
        return run(["open", "-a", name]).returncode == 0
    want = re.sub(r"\W+", "", name.lower())
    if WIN:
        menus = [Path(os.environ[v], r"Microsoft\Windows\Start Menu\Programs") for v in ("APPDATA", "PROGRAMDATA") if os.environ.get(v)]
        ends = ("*.lnk", "*.url", "*.appref-ms")
    else:
        menus = [Path("/usr/share/applications"), Path.home() / ".local/share/applications", Path("/var/lib/flatpak/exports/share/applications"), Path("/var/lib/snapd/desktop/applications")]
        ends = ("*.desktop",)
    found = [p for m in menus if m.exists() for e in ends for p in m.rglob(e) if want and want in re.sub(r"\W+", "", p.stem.lower()) and "uninstall" not in p.stem.lower()]
    if not found:
        return False
    best = min(found, key=lambda p: len(p.stem))
    if WIN:
        os.startfile(str(best))
    else:
        subprocess.Popen(["gtk-launch", best.stem], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return True


# ── Spotify on this computer ──
def spotify_installed():
    if MAC:
        return Path("/Applications/Spotify.app").exists() or (Path.home() / "Applications/Spotify.app").exists()
    if WIN:
        import winreg
        for root, key in ((winreg.HKEY_CURRENT_USER, r"Software\Classes\spotify"), (winreg.HKEY_CLASSES_ROOT, "spotify")):
            try:
                winreg.CloseKey(winreg.OpenKey(root, key))
                return True
            except OSError:
                pass
        return False
    return bool(shutil.which("spotify")) or run(["sh", "-c", "flatpak info com.spotify.Client >/dev/null 2>&1 && echo yes"]).stdout.strip() == "yes"


def spotify_title():
    """Windows: what the Spotify window says. 'Artist - Song' while playing, 'Spotify …' when paused, None when closed."""
    import ctypes
    from ctypes import wintypes
    user, kernel, found = ctypes.windll.user32, ctypes.windll.kernel32, []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def each(hwnd, _):
        n = user.GetWindowTextLengthW(hwnd)
        if n and user.IsWindowVisible(hwnd):
            pid = wintypes.DWORD(); user.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            h = kernel.OpenProcess(0x1000, False, pid.value)
            if h:
                b, size = ctypes.create_unicode_buffer(1024), wintypes.DWORD(1024)
                if kernel.QueryFullProcessImageNameW(h, 0, b, ctypes.byref(size)) and b.value.lower().endswith("\\spotify.exe"):
                    t = ctypes.create_unicode_buffer(n + 1); user.GetWindowTextW(hwnd, t, n + 1); found.append(t.value)
                kernel.CloseHandle(h)
        return True

    user.EnumWindows(each, 0)
    return next((t for t in found if " - " in t), found[0] if found else None)


def spotify_now():
    """What is playing on Windows or Linux."""
    if WIN:
        t = spotify_title()
        if t is None:
            return {"running": False}
        if " - " not in t:
            return {"running": True, "state": "paused", "title": "", "artist": "", "art": ""}
        artist, title = t.split(" - ", 1)
        return {"running": True, "state": "playing", "title": title, "artist": artist, "art": ""}
    if not shutil.which("playerctl"):
        return {"running": False}
    r = run(["playerctl", "-p", "spotify", "metadata", "--format", "{{lc(status)}}\n{{title}}\n{{artist}}\n{{mpris:artUrl}}"])
    if r.returncode:
        return {"running": False}
    l = (r.stdout.split("\n") + [""] * 4)[:4]
    return {"running": True, "state": l[0], "title": l[1], "artist": l[2], "art": l[3]}


def spotify_press(do):
    """play, pause, playpause, next track, previous track. Returns False when it cannot."""
    if WIN:
        playing = spotify_now().get("state") == "playing"
        if (do == "pause" and not playing) or (do == "play" and playing):
            return True
        import ctypes
        key = {"next track": 0xB0, "previous track": 0xB1}.get(do, 0xB3)              # the media keys on a keyboard
        ctypes.windll.user32.keybd_event(key, 0, 1, 0); ctypes.windll.user32.keybd_event(key, 0, 3, 0)
        time.sleep(0.5)
        return True
    if not shutil.which("playerctl"):
        return False
    return run(["playerctl", "-p", "spotify", {"playpause": "play-pause", "next track": "next", "previous track": "previous"}.get(do, do)]).returncode == 0
