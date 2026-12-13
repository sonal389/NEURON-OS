"""Spotify Web API with your own login (Authorization Code + PKCE, so no client secret is needed).

Docs: https://developer.spotify.com/documentation/web-api
"""
import base64, hashlib, json, os, re, secrets, time
import urllib.error, urllib.parse, urllib.request

import system

API = "https://api.spotify.com/v1"
SCOPES = "user-read-playback-state user-modify-playback-state user-read-currently-playing user-read-recently-played user-top-read playlist-read-private user-library-read"


class Spotify:
    def __init__(self, store, ctx, problem, port):
        self.store, self.ctx, self.Problem = store, ctx, problem
        self.redirect = f"http://127.0.0.1:{port}/spotify/callback"
        self.pending = {}
        try:
            self.t = json.loads(store.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.t = {}

    def save(self):
        self.store.parent.mkdir(exist_ok=True)
        fd = os.open(str(self.store), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(self.t, f)

    # ───── login ─────
    def login(self, client_id):
        client_id = (client_id or self.t.get("client_id") or "").strip()
        if not re.fullmatch(r"[0-9a-f]{32}", client_id):
            raise self.Problem("A Spotify Client ID is 32 letters and numbers. Copy it from your app's page in the Spotify dashboard.")
        verifier, state = secrets.token_urlsafe(64), secrets.token_urlsafe(16)
        self.pending = {"state": state, "verifier": verifier, "client_id": client_id, "at": time.time()}
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        return {"url": "https://accounts.spotify.com/authorize?" + urllib.parse.urlencode({"client_id": client_id, "response_type": "code", "redirect_uri": self.redirect, "scope": SCOPES, "state": state, "code_challenge_method": "S256", "code_challenge": challenge})}

    def callback(self, q):
        p, self.pending = self.pending, {}
        if not p or q.get("state") != p["state"] or time.time() - p["at"] > 900:
            raise self.Problem("This login has expired. Press Connect again in NeuroOS.")
        if q.get("error"):
            raise self.Problem("Spotify login was cancelled.")
        self.token({"grant_type": "authorization_code", "code": q.get("code", ""), "redirect_uri": self.redirect, "client_id": p["client_id"], "code_verifier": p["verifier"]}, p["client_id"])
        return {"ok": True}

    def token(self, form, client_id):
        req = urllib.request.Request("https://accounts.spotify.com/api/token", urllib.parse.urlencode(form).encode(), {"content-type": "application/x-www-form-urlencoded"})
        try:
            with urllib.request.urlopen(req, timeout=20, context=self.ctx) as r:
                j = json.loads(r.read())
        except urllib.error.HTTPError as e:
            why = e.read(500).decode("utf-8", "replace")
            if "invalid_grant" in why and form["grant_type"] == "refresh_token":
                self.t = {"client_id": client_id}; self.save()
                raise self.Problem("Spotify signed you out. Press Connect again.")
            raise self.Problem("Spotify refused the login: " + (re.search(r'"error_description":"([^"]+)"', why) or [0, str(e.code)])[1])
        except OSError as e:
            raise self.Problem(f"Could not reach Spotify: {e}")
        self.t = {"client_id": client_id, "access": j["access_token"], "refresh": j.get("refresh_token") or self.t.get("refresh"), "until": time.time() + j.get("expires_in", 3600) - 60}
        self.save()

    def logout(self):
        self.t = {"client_id": self.t.get("client_id")}; self.save()
        return self.status()

    # ───── calls ─────
    def api(self, method, path, body=None, retry=True):
        if not self.t.get("refresh"):
            raise self.Problem("Connect Spotify first")
        if time.time() > self.t.get("until", 0):
            self.token({"grant_type": "refresh_token", "refresh_token": self.t["refresh"], "client_id": self.t["client_id"]}, self.t["client_id"])
        data = json.dumps(body).encode() if body is not None else (b"" if method != "GET" else None)
        req = urllib.request.Request(API + path, data, {"authorization": "Bearer " + self.t["access"], "content-type": "application/json"}, method=method)
        try:
            with urllib.request.urlopen(req, timeout=20, context=self.ctx) as r:
                raw = r.read()
                try:
                    return json.loads(raw) if raw.strip() else {}
                except ValueError:
                    return {}
        except urllib.error.HTTPError as e:
            why = e.read(800).decode("utf-8", "replace")
            if e.code == 401 and retry:
                self.t["until"] = 0
                return self.api(method, path, body, False)
            msg = (re.search(r'"message"\s*:\s*"([^"]+)"', why) or [0, why[:160]])[1]
            p = self.Problem({403: "Spotify said no: " + msg + ". The account that owns the app needs Premium.", 429: "Spotify’s request limit is reached. Try again in a little while."}.get(e.code, f"Spotify {e.code}: {msg}"))
            p.code = e.code
            raise p
        except OSError as e:
            raise self.Problem(f"Could not reach Spotify: {e}")

    def status(self):
        out = {"connected": bool(self.t.get("refresh")), "client_id": self.t.get("client_id") or "", "redirect": self.redirect}
        if out["connected"]:
            try:
                me = self.api("GET", "/me")
                out["name"] = me.get("display_name") or me.get("id")
            except self.Problem as e:
                out["error"] = str(e); out["connected"] = bool(self.t.get("refresh"))
        return out

    @staticmethod
    def pic(l):
        return (l[min(1, len(l) - 1)].get("url") if l else None)

    def track(self, t):
        return {"id": t["id"], "uri": t["uri"], "title": t["name"], "artist": ", ".join(a["name"] for a in t.get("artists", [])), "artist_id": (t.get("artists") or [{}])[0].get("id"), "album": (t.get("album") or {}).get("name", ""), "art": self.pic((t.get("album") or {}).get("images")), "secs": (t.get("duration_ms") or 0) // 1000}

    def search(self, q):
        j = self.api("GET", "/search?" + urllib.parse.urlencode({"q": q, "type": "track,artist,playlist", "limit": 10}))
        return {"tracks": [self.track(t) for t in (j.get("tracks") or {}).get("items", []) if t and t.get("id")],
                "artists": [{"id": a["id"], "uri": a["uri"], "name": a["name"], "art": self.pic(a.get("images"))} for a in (j.get("artists") or {}).get("items", [])[:4] if a],
                "playlists": [{"id": p["id"], "uri": p["uri"], "name": p["name"], "art": self.pic(p.get("images"))} for p in (j.get("playlists") or {}).get("items", [])[:4] if p]}

    def artist(self, aid):
        if not re.fullmatch(r"[A-Za-z0-9]{22}", aid or ""):
            raise self.Problem("Unknown artist")
        a = self.api("GET", "/artists/" + aid)
        found = self.api("GET", "/search?" + urllib.parse.urlencode({"q": f'artist:"{a["name"]}"', "type": "track", "limit": 10}))
        return {"id": a["id"], "uri": a["uri"], "name": a["name"], "art": self.pic(a.get("images")), "genres": a.get("genres") or [], "tracks": [self.track(t) for t in (found.get("tracks") or {}).get("items", []) if t and any(x["id"] == aid for x in t.get("artists", []))]}

    def library(self):
        return {"playlists": [{"id": p["id"], "uri": p["uri"], "name": p["name"], "art": self.pic(p.get("images"))} for p in self.api("GET", "/me/playlists?limit=20").get("items", []) if p]}

    def now(self):
        j = self.api("GET", "/me/player")
        if not j or not j.get("item"):
            return {"running": False}
        return {"running": True, "state": "playing" if j.get("is_playing") else "paused", "device": (j.get("device") or {}).get("name"), "at": (j.get("progress_ms") or 0) // 1000, **self.track(j["item"])} if j["item"].get("type") == "track" else {"running": True, "state": "playing" if j.get("is_playing") else "paused", "title": j["item"].get("name"), "artist": "Podcast"}

    def device(self):
        """Where to play: the device already in use, or the Spotify app on this computer, opened if needed."""
        for i in range(12):
            l = [d for d in self.api("GET", "/me/player/devices").get("devices", []) if d.get("id") and not d.get("is_restricted")]
            best = next((d for d in l if d.get("is_active")), None) or next((d for d in l if d.get("type") == "Computer"), None) or (l[0] if l else None)
            if best:
                return best["id"]
            if i == 0 and not system.open_app("Spotify"):
                raise self.Problem("Open Spotify on any of your devices, then press play again")
            time.sleep(1)
        raise self.Problem("Spotify is opening. Press play again in a moment")

    def play(self, uris):
        uris = [u for u in uris if re.fullmatch(r"spotify:(track|album|playlist|artist|episode|show):[A-Za-z0-9]{22}", u or "")][:50]
        if not uris:
            raise self.Problem("Nothing to play")
        body = {"uris": uris} if uris[0].split(":")[1] in ("track", "episode") else {"context_uri": uris[0]}
        self.api("PUT", "/me/player/play?device_id=" + self.device(), body)
        time.sleep(0.6)
        return self.now()

    def control(self, do):
        m, p = {"pause": ("PUT", "/me/player/pause"), "resume": ("PUT", "/me/player/play"), "next": ("POST", "/me/player/next"), "prev": ("POST", "/me/player/previous")}[do]
        self.api(m, p)
        time.sleep(0.4)
        return self.now()
