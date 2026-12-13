#!/usr/bin/env python3
"""Neuron's Python service. Standard library only, everything here is free and has no API key.

server.mjs starts this for you and proxies /api/py/* to it. It listens on 127.0.0.1 only and
refuses any call without the one-time token server.mjs gives it.

  extract    the text inside Word, Excel, PowerPoint, PDF, EPUB and web files
  search     meaning + keyword search over your files and memories
  classify   picks (or invents) a domain, tags and a short summary for a file
  memory     things you asked it to remember, with guardrails
  music      free full songs from Audius, and control of the Spotify app
  image      free image generation (FLUX.3, then Z-Image, then Pollinations)
  web        reads a public web page
  mac        opens apps and links, runs the scripts/ folder and, on a Mac, your Shortcuts
"""
import base64, hashlib, html, ipaddress, json, math, os, random, re, socket, sqlite3, ssl, subprocess, sys, threading, time
import urllib.error, urllib.parse, urllib.request, zipfile
import xml.etree.ElementTree as ET
from array import array
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))      # the portable Python does not look here by itself
import pdftext
import system
from spotify import Spotify

ROOT = Path(__file__).resolve().parent.parent
DB_DIR = ROOT / "database"
NATIVE = ROOT / "mac" / "bin" / "neuron-native"
TOKEN = os.environ.get("NEURON_TOKEN", "")
UPLOADS = Path(os.environ.get("NEURON_UPLOADS") or ROOT / "uploads")
LOCK = threading.Lock()
UA = "NeuroOS/1.0"


class Problem(Exception):
    """An error worth showing to the user."""


# ───────────────────────── web ─────────────────────────
CTX = ssl.create_default_context(cafile="/etc/ssl/cert.pem" if os.path.exists("/etc/ssl/cert.pem") else None)


def public_host(url):
    """Only http(s) on public addresses, so a page can't make us read this Mac or the home network."""
    u = urllib.parse.urlsplit(url)
    if u.scheme not in ("http", "https") or not u.hostname:
        raise Problem("Only http and https links work")
    try:
        infos = socket.getaddrinfo(u.hostname, u.port or 443, proto=socket.IPPROTO_TCP)
    except OSError:
        raise Problem(f"Could not find {u.hostname}")
    if any(not ipaddress.ip_address(i[4][0].split("%")[0]).is_global for i in infos):
        raise Problem("That address is on a private network")


class SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        public_host(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


OPENER = urllib.request.build_opener(urllib.request.HTTPSHandler(context=CTX), SafeRedirect)


def fetch(url, timeout=25, limit=20_000_000):
    public_host(url)
    try:
        with OPENER.open(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=timeout) as r:
            return r.read(limit), r.headers.get("content-type", "")
    except urllib.error.HTTPError as e:
        p = Problem(f"{urllib.parse.urlsplit(url).hostname} answered {e.code}")
        p.code, p.body = e.code, e.read(2000).decode("utf-8", "replace")
        raise p
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise Problem(f"Could not reach {urllib.parse.urlsplit(url).hostname}: {getattr(e, 'reason', e)}")


# ───────────────────────── reading files ─────────────────────────
def xml_of(z, name):
    if name not in z.namelist() or z.getinfo(name).file_size > 60_000_000:
        return None
    raw = z.read(name)
    if b"<!DOCTYPE" in raw[:2000] or b"<!ENTITY" in raw[:4000]:      # no tricks inside office files
        return None
    return ET.fromstring(raw)


tag = lambda e: e.tag.rsplit("}", 1)[-1]
all_text = lambda e: "".join(t.text or "" for t in e.iter() if tag(t) == "t")


def read_xlsx(z):
    """Every sheet as CSV, starting at the row that looks like the header."""
    import csv, io
    from datetime import date, timedelta
    ss = xml_of(z, "xl/sharedStrings.xml")
    shared = [all_text(si) for si in ss] if ss is not None else []
    dates = set()
    st = xml_of(z, "xl/styles.xml")
    if st is not None:
        custom = {int(f.get("numFmtId")): f.get("formatCode", "") for f in st.iter() if tag(f) == "numFmt"}
        xfs = next((e for e in st if tag(e) == "cellXfs"), [])
        for i, x in enumerate(xfs):
            n = int(x.get("numFmtId") or 0)
            if 14 <= n <= 17 or n == 22 or re.search(r"[dy]", re.sub(r'"[^"]*"|\[[^\]]*\]', "", custom.get(n, "")), re.I):
                dates.add(i)
    wb, rel = xml_of(z, "xl/workbook.xml"), xml_of(z, "xl/_rels/workbook.xml.rels")
    target = {r.get("Id"): r.get("Target") for r in rel} if rel is not None else {}
    out = []
    for sh in (e for e in wb.iter() if tag(e) == "sheet"):
        rid = next((v for k, v in sh.attrib.items() if k.endswith("}id")), None)
        t = (target.get(rid) or "").lstrip("/")
        ws = xml_of(z, t if t.startswith("xl/") else "xl/" + t)
        if ws is None:
            continue
        rows = []
        for r in (e for e in ws.iter() if tag(e) == "row"):
            row = {}
            for i, c in enumerate(e for e in r if tag(e) == "c"):
                ref = re.match(r"[A-Z]+", c.get("r") or "")
                col = 0
                for ch in ref[0] if ref else "":
                    col = col * 26 + ord(ch) - 64
                v = next((x.text for x in c if tag(x) == "v"), None)
                kind = c.get("t")
                if kind == "s" and v is not None:
                    v = shared[int(v)] if int(v) < len(shared) else ""
                elif kind == "inlineStr":
                    v = all_text(c)
                elif kind == "b":
                    v = "yes" if v == "1" else "no"
                elif v and int(c.get("s") or 0) in dates:
                    try: v = (date(1899, 12, 30) + timedelta(days=float(v))).isoformat()
                    except (ValueError, OverflowError): pass
                elif v:
                    try: v = f"{float(v):.10g}"
                    except ValueError: pass
                row[(col - 1) if ref else i] = re.sub(r"\s+", " ", v or "").strip()
            if any(row.values()):
                rows.append(row)
            if len(rows) >= 5000:
                break
        if not rows:
            continue
        width = min(200, max(max(r) for r in rows) + 1)
        grid = [[r.get(i, "") for i in range(width)] for r in rows]
        full = max(sum(map(bool, r)) for r in grid[:30])
        head = next((i for i, r in enumerate(grid[:30]) if sum(map(bool, r)) >= max(2, full * 0.6)), 0)
        titles = [" ".join(x for x in r if x) for r in grid[:head]]
        keep = [i for i in range(width) if any(r[i] for r in grid[head:])]
        b = io.StringIO(); csv.writer(b, lineterminator="\n").writerows([[r[i] for i in keep] for r in grid[head:]])
        out.append(f"### Sheet: {sh.get('name')}\n" + "".join(f"# {t}\n" for t in titles) + b.getvalue())
    return "\n".join(out)


def read_pptx(z):
    names = sorted((n for n in z.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)), key=lambda n: int(re.search(r"(\d+)\.xml", n)[1]))
    out = []
    for i, n in enumerate(names[:300], 1):
        x = xml_of(z, n)
        ps = [t for t in (all_text(p).strip() for p in (x.iter() if x is not None else []) if tag(p) == "p") if t]
        if ps:
            out.append(f"## {ps[0][:90]}\n\n" + "\n".join("- " + p for p in ps[1:]))
    return "\n\n".join(out)


def read_docx(z):
    """Word, keeping headings, lists and tables, so they can become dots."""
    x = xml_of(z, "word/document.xml")
    if x is None:
        return ""
    def para(p):
        t = re.sub(r"\s+", " ", "".join((e.text or "") if tag(e) == "t" else " " if tag(e) in ("tab", "br") else "" for e in p.iter())).strip()
        if not t:
            return ""
        style = next((v for e in p.iter() if tag(e) == "pStyle" for v in e.attrib.values()), "")
        m = re.search(r"(?:heading|titre|berschrift)\s*(\d)", style, re.I)
        runs = [r for r in p if tag(r) == "r" and all_text(r).strip()]
        bold = runs and all(any(tag(e) == "b" and "0" not in e.attrib.values() for e in r.iter()) for r in runs)
        if m or style.lower() in ("title", "subtitle") or (bold and len(t) < 80 and not t.endswith((".", ","))):
            return "#" * min(4, int(m[1]) + 1 if m else 1 if style.lower() == "title" else 2) + " " + t
        return ("- " if any(tag(e) == "numPr" for e in p.iter()) else "") + t
    out = []
    def walk(node):
        for e in node:
            if tag(e) == "p":
                out.append(para(e))
            elif tag(e) == "tbl":
                for r in (r for r in e if tag(r) == "tr"):
                    cells = [re.sub(r"\s+", " ", " ".join(all_text(p) for p in c.iter() if tag(p) == "p")).strip() for c in r if tag(c) == "tc"]
                    if any(cells):
                        out.append("| " + " | ".join(cells) + " |")
                out.append("")
            elif tag(e) in ("sdt", "sdtContent"):
                walk(e)
    walk(next(e for e in x if tag(e) == "body"))
    return re.sub(r"\n{3,}", "\n\n", "\n".join(out)).strip()


def read_rtf(t):
    t = re.sub(r"\{\\\*?\\?(fonttbl|colortbl|expandedcolortbl|stylesheet|info|pict|generator|listtable|listoverridetable)\b(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}", "", t, flags=re.S)
    t = re.sub(r"\\\r?\n", "\n", t)                        # a backslash at the end of a line is a new paragraph
    t = re.sub(r"\\(par|line|row)\b ?", "\n", t); t = re.sub(r"\\(tab|cell)\b ?", "\t", t)
    t = re.sub(r"\\u(-?\d+) ?\??", lambda m: chr(int(m[1]) % 65536), t); t = re.sub(r"\\'([0-9a-fA-F]{2})", lambda m: bytes.fromhex(m[1]).decode("cp1252", "replace"), t)
    return re.sub(r"\n{3,}", "\n\n", re.sub(r"\\[a-zA-Z]+-?\d* ?|\\[*~_-]|[{}\r]", "", t)).strip()


def extract(fid):
    m = next((m for m in uploads() if m["id"] == fid), None)
    if not m:
        raise Problem("That file is not in uploads")
    p, ext = Path(m["path"]) if m.get("path") else UPLOADS / m["file"], Path(m["name"]).suffix.lower()
    try:
        if ext in (".xlsx", ".xlsm", ".pptx", ".docx", ".docm", ".epub"):
            with zipfile.ZipFile(p) as z:
                if sum(i.file_size for i in z.infolist()) > 400_000_000:
                    raise Problem("That file is too large to read")
                if ext in (".xlsx", ".xlsm"): return read_xlsx(z)
                if ext == ".pptx": return read_pptx(z)
                if ext == ".epub":
                    pages = [n for n in z.namelist() if re.search(r"\.x?html?$", n)][:200]
                    return "\n\n".join(strip_html(z.read(n).decode("utf-8", "replace")) for n in pages)[:400_000]
                return read_docx(z)
        if ext in (".html", ".htm"):
            return strip_html(p.read_text(encoding="utf-8", errors="replace"))
    except (zipfile.BadZipFile, ET.ParseError, KeyError, StopIteration, ValueError, OSError):
        pass
    if NATIVE.exists():                                    # PDF, old Word, RTF and the words in pictures
        try:
            t = system.run([str(NATIVE), "text", str(p)], timeout=90)
            if t.returncode == 0:
                return t.stdout.strip()
        except (subprocess.SubprocessError, OSError):
            pass
    try:
        return pdftext.read(p) if ext == ".pdf" else read_rtf(p.read_bytes().decode("cp1252", "replace")) if ext == ".rtf" else ""
    except Exception:                                      # a damaged or locked file: no text, no drama
        return ""


# ───────────────────────── language helpers ─────────────────────────
STOP = set("""a about above after again all also am an and any are as at be because been before being between both but by can could did do does doing down during each few for from further
had has have having he her here hers him his how i if in into is it its just me more most my no nor not now of off on once only or other our out over own same she should so some such than that the
their them then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours may might must shall within without
use used using one two new get got make made much many long often tell show give please know find say says about anything something http https www com file page see""".split())
words = lambda t: [w for w in re.findall(r"[^\W_][\w'’-]*", t.lower()) if len(w) > 2 and w not in STOP and not w.isdigit()]
stem = lambda w: re.sub(r"(ies)$", "y", re.sub(r"(ing|ers|er|ed|es|s)$", "", w)) if len(w) > 4 else w


def sentences(t):
    t = re.sub(r"```.*?```|^#{1,6}\s.*$|^---.*?---", " ", t, flags=re.S | re.M)
    t = re.sub(r"[*_`>#|]+", "", t)
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", t) if 30 < len(s.strip()) < 420]


def summarize(text, k=3):
    """Extractive summary: the sentences that carry the most of the document's own vocabulary."""
    ss = sentences(text[:200_000])[:600]
    if len(ss) <= k:
        return " ".join(ss)
    freq = {}
    for w in map(stem, words(" ".join(ss))):
        freq[w] = freq.get(w, 0) + 1
    def score(i, s):
        ws = [stem(w) for w in words(s)]
        return (sum(freq.get(w, 0) for w in set(ws)) / (len(ws) + 6)) * (1.25 if i < 3 else 1)
    best = sorted(range(len(ss)), key=lambda i: -score(i, ss[i]))[:k]
    return " ".join(ss[i] for i in sorted(best))


TOPICS = {
    "Finance": "money budget invoice expense income tax bank payment salary price cost revenue profit loan rent savings investment stock bill account sales balance",
    "Health": "health sleep doctor exercise symptom medicine patient therapy diet workout blood pain hospital treatment clinical disease fitness wellbeing",
    "Food": "recipe cook bake flour butter oven ingredient meal dinner lunch sauce salt restaurant sugar dough kitchen spice",
    "Travel": "travel flight hotel trip itinerary airport passport visa booking city tour train beach holiday luggage destination",
    "Learning": "course lecture exam student study homework lesson teacher school university assignment chapter class quiz grade notes",
    "Research": "paper hypothesis experiment abstract method results dataset citation analysis literature sample statistical theory findings journal",
    "Coding": "code function class import return variable server api database bug python javascript swift deploy repository compile const def struct",
    "AI": "model neural training llm prompt embedding inference transformer agent gpt claude machine learning token tensor",
    "Work": "meeting project deadline client team manager agenda stakeholder roadmap milestone proposal office quarterly report hire",
    "Business": "startup customer market strategy product launch growth brand competitor pricing founder pitch investor sales funnel",
    "Writing": "draft essay story character chapter novel poem scene editor paragraph publish blog article narrative plot",
    "Design": "design color layout typography ui ux logo font wireframe figma icon prototype visual palette brand",
    "Music": "song album lyrics chord guitar piano melody playlist artist band beat track concert verse chorus",
    "Law": "contract agreement clause party liability law legal court terms shall hereby tenant warranty license policy",
    "Home": "house garden furniture repair clean paint plant room apartment appliance plumbing landlord kitchen family",
    "Sport": "match team score league player goal training race coach season tournament football cricket tennis gym",
    "Science": "physics chemistry biology energy cell atom molecule planet star quantum species climate force gravity evolution",
    "History": "war century empire king revolution ancient president treaty colonial dynasty historical battle independence",
    "People": "friend birthday family mother father wedding relationship conversation call brother sister partner",
    "Photos": "photo image picture camera portrait landscape screenshot",
}


def classify(name, text, domains):
    """Which of your domains does this belong to? If none really fits, propose a new one."""
    ws = [stem(w) for w in words(re.sub(r"[_\-.]+", " ", name) * 3 + " " + text[:60_000])]
    tf = {}
    for w in ws:
        tf[w] = tf.get(w, 0) + 1
    total = math.sqrt(sum(v * v for v in tf.values())) or 1
    def fit(vocab):
        v = {stem(w) for w in words(vocab)}
        return sum(1 + math.log(tf[w]) for w in v if w in tf) / math.sqrt(len(v) + 4)
    mine = sorted(((fit(d["name"] * 1 + " " + " ".join(d.get("titles", [])[:40])) + (0.9 if stem(d["name"].lower()) in tf else 0), d["name"]) for d in domains), reverse=True)
    base = sorted(((fit(n + " " + v), n) for n, v in TOPICS.items()), reverse=True)
    names = {d["name"].lower(): d["name"] for d in domains}
    best, guess = base[0] if base else (0, ""), None
    if best[0] >= 0.42:
        guess = names.get(best[1].lower())            # you already have this domain
        if not guess:                                 # or one whose name means the same
            twin = [n for l, n in names.items() if best[1].lower() in l or l in best[1].lower()]
            guess = twin[0] if twin else None
    if guess:
        pick, new, conf = guess, False, best[0]
    elif mine and mine[0][0] >= 0.75 and mine[0][0] >= best[0] * 0.9:
        pick, new, conf = mine[0][1], False, mine[0][0]
    elif best[0] >= 0.42:
        pick, new, conf = best[1], True, best[0]
    else:
        pick, new, conf = None, False, 0
    top = sorted((w for w in tf if len(w) > 3), key=lambda w: -tf[w])[:6]
    form = {}
    for w in words(text[:60_000]):
        form.setdefault(stem(w), w)
    return {"domain": pick, "new": new, "confidence": round(min(1, conf / 2), 2), "tags": [form.get(w, w) for w in top], "summary": summarize(text), "words": len(text.split())}


# ───────────────────────── search index ─────────────────────────
def db():
    DB_DIR.mkdir(exist_ok=True)
    c = sqlite3.connect(DB_DIR / "neuron.sqlite", timeout=10)
    c.execute("create table if not exists vec(h text primary key, v blob)")
    c.execute("create table if not exists facts(id integer primary key autoincrement, text text unique, kind text, at real, used integer default 0)")
    return c


def embed(texts):
    """Sentence vectors from Apple's on-device model (through the Swift helper). None if it isn't built."""
    if not texts or not NATIVE.exists():
        return [None] * len(texts)
    keys = [hashlib.sha1(t.encode()).hexdigest() for t in texts]
    with LOCK:
        c = db()
        have = {}
        for i in range(0, len(keys), 400):
            part = keys[i:i + 400]
            have.update(c.execute(f"select h,v from vec where h in ({','.join('?' * len(part))})", part).fetchall())
        todo = {k: t for k, t in zip(keys, texts) if k not in have}
        if todo:
            try:
                r = system.run([str(NATIVE), "embed"], input=json.dumps(list(todo.values())), timeout=180)
                for k, v in zip(todo, json.loads(r.stdout)):
                    have[k] = array("f", v or []).tobytes()
                c.executemany("insert or replace into vec values(?,?)", [(k, have[k]) for k in todo if k in have])
                c.commit()
            except (subprocess.SubprocessError, ValueError, OSError):
                pass
        c.close()
    out = []
    for k in keys:
        a = array("f"); a.frombytes(have.get(k) or b"")
        out.append(a if len(a) else None)
    return out


DOT = getattr(math, "sumprod", None) or (lambda a, b: sum(x * y for x, y in zip(a, b)))
INDEX = {"docs": [], "stamp": None}


def chunks(text, size=700):
    out, cur = [], ""
    for p in re.split(r"\n{2,}|(?<=[.!?])\s+(?=[A-Z#])", text):
        if len(cur) + len(p) > size and cur:
            out.append(cur.strip()); cur = ""
        cur += p.strip() + " "
        while len(cur) > size * 2:
            out.append(cur[:size].strip()); cur = cur[size:]
    if cur.strip():
        out.append(cur.strip())
    return out[:80]


def uploads():
    try:
        return json.loads((UPLOADS / "index.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []


def text_of(m):
    p = UPLOADS / (m["file"] + ".txt")
    return p.read_text(encoding="utf-8", errors="replace") if p.exists() and p.parent == UPLOADS else ""


NODES = []


def reindex(nodes=None):
    global NODES
    if nodes is not None:
        NODES = [{"title": str(n.get("title", ""))[:200], "text": str(n.get("text", ""))[:500]} for n in nodes[:4000]]
    ups = uploads()
    stamp = hashlib.sha1(json.dumps([[m["id"], m["size"], m.get("edited", 0), m["name"]] for m in ups] + [[n["title"], n["text"]] for n in NODES]).encode()).hexdigest()
    if stamp == INDEX["stamp"]:
        return
    docs = []
    for m in ups:
        for i, c in enumerate(chunks(text_of(m)) or [m["name"]]):
            docs.append({"kind": "file", "id": m["id"], "title": m["name"], "part": i, "text": c})
    docs += [{"kind": "memory", "title": n["title"], "text": (n["title"] + ". " + n["text"]).strip()} for n in NODES]
    for d in docs:
        d["tf"] = {}
        for w in map(stem, words(d["title"] + " " + d["text"])):
            d["tf"][w] = d["tf"].get(w, 0) + 1
    for d, v in zip(docs, embed([d["text"][:600] for d in docs])):
        d["v"] = v
    INDEX.update(docs=docs, stamp=stamp)


def search(q, k=8, only=None, skip=None, floor=0.3):
    docs = [d for d in INDEX["docs"] if not only or d["kind"] == only]
    n, qs, qv = len(docs) or 1, [stem(w) for w in words(q)], embed([q[:600]])[0]
    df = {w: sum(1 for d in docs if w in d["tf"]) for w in set(qs)}
    # a rare word says more than a common one; a word that appears nowhere says little
    idf = {w: math.log(1.6 + n / (1 + c)) * (1 if c else 0.35) for w, c in df.items()}
    top = sum(idf.values()) or 1
    best = {}
    for d in docs:
        if skip and d.get("id") == skip:
            continue
        lex = sum(idf[w] * min(1, 0.6 + 0.2 * d["tf"][w]) for w in idf if w in d["tf"]) / top
        sem = DOT(qv, d["v"]) if qv is not None and d["v"] is not None and len(qv) == len(d["v"]) else 0
        s = 0.62 * lex + 0.38 * max(0, sem) if qv is not None else lex * 0.9       # without the Mac's language model, words decide
        key = (d["kind"], d.get("id") or d["title"])
        if s > best.get(key, (0,))[0]:
            best[key] = (s, lex, sem, d)
    hits = sorted((b for b in best.values() if b[0] >= floor), key=lambda b: -b[0])[:k]
    return [{"kind": d["kind"], "id": d.get("id"), "title": d["title"], "part": d.get("part"), "text": d["text"][:700], "score": round(s, 3), "why": "words + meaning" if lex > 0.15 and sem > 0.45 else "words" if lex > 0.15 else "meaning"} for s, lex, sem, d in hits]


def related(fid):
    m = next((m for m in uploads() if m["id"] == fid), None)
    if not m:
        return []
    t = text_of(m)
    if not t:
        return []
    keys = classify(m["name"], t, [])["tags"]
    return search(" ".join(keys) + ". " + summarize(t, 2), 5, only="file", skip=fid, floor=0.36)


# ───────────────────────── memory, with guardrails ─────────────────────────
SECRET = [
    (r"\b(?:\d[ -]?){13,19}\b", "a card or account number"),
    (r"\b(sk|pk|ghp|gho|github_pat|xox[abp]|AKIA|AIza)[-_A-Za-z0-9]{12,}", "an API key"),
    (r"(?i)\b(password|passcode|pin|cvv|otp|secret key|seed phrase|private key)\b\s*(is|=|:)", "a password"),
    (r"\b\d{3}-\d{2}-\d{4}\b", "an ID number"),
    (r"-----BEGIN", "a private key"),
]


def remember(text, kind="fact"):
    text = re.sub(r"\s+", " ", text).strip()[:400]
    if len(text) < 3:
        raise Problem("Nothing to remember")
    for rx, what in SECRET:
        if re.search(rx, text):
            raise Problem(f"That looks like {what}, so I did not save it. Memory is sent to the AI with your questions; keep secrets in Passwords instead.")
    with LOCK:
        c = db()
        c.execute("insert or ignore into facts(text,kind,at) values(?,?,?)", (text, kind[:20], time.time()))
        c.execute("delete from facts where id not in (select id from facts order by at desc limit 200)")
        c.commit(); c.close()
    return facts()


def facts():
    with LOCK:
        c = db(); r = c.execute("select id,text,kind,at from facts order by at desc").fetchall(); c.close()
    return [dict(zip(("id", "text", "kind", "at"), x)) for x in r]


# ───────────────────────── music ─────────────────────────
AUDIUS = "https://api.audius.co/v1"


def music(q):
    if q:
        url = f"{AUDIUS}/tracks/search?query={urllib.parse.quote(q)}&app_name=NeuroOS"
    else:
        url = f"{AUDIUS}/tracks/trending?app_name=NeuroOS"
    data = json.loads(fetch(url)[0]).get("data") or []
    out = []
    for t in data[:40]:
        if not t.get("is_streamable", True) or t.get("is_stream_gated") or t.get("is_delete"):
            continue
        art = t.get("artwork") or {}
        out.append({"id": t["id"], "title": t.get("title"), "artist": (t.get("user") or {}).get("name", ""), "secs": t.get("duration"), "genre": t.get("genre"), "plays": t.get("play_count"),
                    "art": art.get("480x480") or art.get("150x150"), "page": "https://audius.co" + (t.get("permalink") or ""), "url": f"{AUDIUS}/tracks/{t['id']}/stream?app_name=NeuroOS"})
    return out[:20]


def catalog(q):
    """Any released song, from Apple's free search: names, artwork and a 30-second preview."""
    url = "https://itunes.apple.com/search?" + urllib.parse.urlencode({"term": re.sub(r"\bby\b", " ", q), "entity": "song", "limit": 25})
    out, seen = [], set()
    for t in json.loads(fetch(url)[0]).get("results") or []:
        key = (re.sub(r"\s*[(\[].*", "", t.get("trackName", "")).lower(), t.get("artistName", "").lower())
        if key in seen or not t.get("trackName"):
            continue
        seen.add(key)
        out.append({"id": "it" + str(t["trackId"]), "title": t["trackName"], "artist": t.get("artistName", ""), "album": t.get("collectionName", ""), "secs": (t.get("trackTimeMillis") or 0) // 1000,
                    "art": (t.get("artworkUrl100") or "").replace("100x100", "300x300") or None, "url": t.get("previewUrl"), "page": t.get("trackViewUrl"), "preview": True})
    return out[:15]


WD = {"next": 0.0}


def wikidata(params):
    """Wikidata's public API. Few, slow, cached requests, as its rules ask."""
    if time.time() < WD["next"] - 8:
        raise Problem("The song index is busy")
    time.sleep(max(0, WD["next"] - time.time()))
    WD["next"] = time.time() + 1.5
    try:
        return json.loads(fetch("https://www.wikidata.org/w/api.php?" + urllib.parse.urlencode({"format": "json", **params}), timeout=12)[0])
    except Problem as e:
        if getattr(e, "code", 0) == 429:
            WD["next"] = time.time() + 70
        raise


def spotify_id(title, artist):
    """The Spotify link for a song, without Spotify's paid search: Wikidata lists many of them."""
    title = re.sub(r"\s*[(\[].*?[)\]]|\s+-\s+.*$", "", title).strip()
    key = f"{title}|{artist}".lower()
    with LOCK:
        c = db(); c.execute("create table if not exists songs(k text primary key, uri text, at real)")
        r = c.execute("select uri, at from songs where k=?", (key,)).fetchone(); c.close()
    if r and (r[0] or time.time() - r[1] < 14 * 86400):
        return r[0]
    uri = ""
    found = [x["title"] for x in wikidata({"action": "query", "list": "search", "srsearch": f"{title} {artist} haswbstatement:P2207", "srlimit": 6})["query"]["search"]]
    if found:
        e = wikidata({"action": "wbgetentities", "ids": "|".join(found), "props": "labels|descriptions|claims", "languages": "en"})["entities"]
        norm = lambda t: re.sub(r"\W+", "", t.lower())
        for i in found:
            x = e.get(i, {})
            label, about = (x.get(k, {}).get("en", {}).get("value", "") for k in ("labels", "descriptions"))
            ids = [s["mainsnak"]["datavalue"]["value"] for s in x.get("claims", {}).get("P2207", []) if "datavalue" in s["mainsnak"]]
            who = norm(re.split(r"[,&]| feat| x ", artist)[0])
            if ids and norm(label) == norm(title) and (who in norm(about)) and not re.search(r"cover|remix|live", about, re.I):
                uri = "spotify:track:" + ids[0]
                break
    with LOCK:
        c = db(); c.execute("insert or replace into songs values(?,?,?)", (key, uri, time.time())); c.commit(); c.close()
    return uri


def play_anywhere(title, artist):
    """Full song in your own Spotify app: straight away when its link is known, otherwise its search page."""
    if not system.spotify_installed():
        raise Problem("The Spotify app is not installed")
    try:
        uri = spotify_id(title, artist)
    except Problem:
        uri = ""
    if uri and system.MAC:
        return {"how": "playing", "uri": uri, **spotify("play", uri)}
    system.open_link(uri or "spotify:search:" + urllib.parse.quote(f"{title} {artist}"))      # elsewhere Spotify opens the song and you press play
    return {"how": "search", "uri": uri}


def osa(*lines):
    r = system.run(["osascript"] + [x for l in lines for x in ("-e", l)])
    if r.returncode:
        e = r.stderr.strip()
        if "-1743" in e or "not allowed" in e.lower():
            raise Problem("macOS blocked control of Spotify. Allow it in System Settings → Privacy & Security → Automation.")
        raise Problem(e.split("execution error:")[-1].strip()[:200] or "AppleScript failed")
    return r.stdout.strip()


def spotify(do, uri=""):
    if not system.spotify_installed():
        raise Problem("The Spotify app is not installed")
    if do == "search":
        system.open_link("spotify:search:" + urllib.parse.quote(uri))
        return {"ok": True}
    link = re.search(r"(track|album|playlist|artist|episode|show)[:/]([A-Za-z0-9]{22})", uri) if do == "play" and uri else None
    if do == "play" and uri and not link:
        raise Problem("That is not a Spotify link")
    if do not in ("playpause", "next track", "previous track", "pause", "play", "now"):
        raise Problem("Unknown Spotify command")
    if not system.MAC:
        if link:
            system.open_link(f"spotify:{link[1]}:{link[2]}")
        elif do != "now":
            if not system.spotify_now()["running"]:
                raise Problem("Spotify is not open")
            if not system.spotify_press(do):
                raise Problem("This computer does not let NeuroOS control Spotify")
        return system.spotify_now()
    running = system.run(["pgrep", "-x", "Spotify"]).returncode == 0
    if link:
        osa(f'tell application "Spotify" to play track "spotify:{link[1]}:{link[2]}"')
    elif do != "now":
        if not running and do != "play":
            raise Problem("Spotify is not open")
        osa(f'tell application "Spotify" to {do}')
    elif not running:
        return {"running": False}
    time.sleep(0.35 if do != "now" else 0)
    r = osa('tell application "Spotify" to return (player state as string) & "\n" & (name of current track) & "\n" & (artist of current track) & "\n" & (artwork url of current track)').split("\n")
    return {"running": True, "state": r[0], "title": r[1] if len(r) > 1 else "", "artist": r[2] if len(r) > 2 else "", "art": r[3] if len(r) > 3 else ""}


# ───────────────────────── image, web page ─────────────────────────
# Public demos on Hugging Face, best first: FLUX.3 from its maker, Z-Image Turbo from a community member. Without an account they allow about three pictures a day;
# a free token (HF_TOKEN in .env) allows more. After that the older Pollinations model takes over.
STUDIOS = [
    ("flux", "FLUX.3", "black-forest-labs-flux-3-image-klein", "/generate", lambda p, w, h, s: [p, [], "Distilled (16 steps)", s, False, w, h, 16, 1.0, False]),
    ("zimage", "Z-Image Turbo", "mrfakename-z-image-turbo", "/generate_image", lambda p, w, h, s: [p, h, w, 9, s, False]),
]
RESTING = {}        # when a studio says the day's share is used up: leave it alone for an hour


def setting(name):
    """One value from .env, read fresh each time."""
    try:
        m = re.search(rf"^{name}=(.*)$", (ROOT / ".env").read_text(encoding="utf-8"), re.M)
        return m[1].strip().strip("\"'") if m else ""
    except OSError:
        return ""


def studio_image(host, endpoint, data, token):
    base, headers = f"https://{host}.hf.space/gradio_api/call{endpoint}", {"content-type": "application/json", "user-agent": UA}
    if token:
        headers["authorization"] = f"Bearer {token}"
    ask = urllib.request.Request(base, json.dumps({"data": data}).encode(), headers)
    with urllib.request.urlopen(ask, timeout=30, context=CTX) as r:
        ticket = str(json.load(r)["event_id"])
    if not re.fullmatch(r"[A-Za-z0-9_-]{6,80}", ticket):
        raise Problem("The image studio sent an unexpected reply")
    event = ""
    with urllib.request.urlopen(urllib.request.Request(f"{base}/{ticket}", headers=headers), timeout=100, context=CTX) as r:
        for line in r:
            line = line.decode("utf-8", "replace").strip()
            if line.startswith("event:"):
                event = line[6:].strip()
            elif line.startswith("data:") and event == "error":
                raise Problem("used up" if re.search(r"quota|limit", line, re.I) else "The image studio could not make this picture")
            elif line.startswith("data:") and event == "complete":
                m = re.search(r'"url":\s*"(https://[^"]+)"', line)
                if not m or not (urllib.parse.urlsplit(m[1]).hostname or "").endswith(".hf.space"):
                    raise Problem("The image studio returned no picture")
                got = urllib.request.Request(m[1], headers=headers)
                with urllib.request.urlopen(got, timeout=60, context=CTX) as p:
                    return p.read(30_000_000), p.headers.get("content-type", "image/png")
    raise Problem("The image studio stopped answering")


def image(prompt, w, h, seed, model="auto"):
    prompt = re.sub(r"\s+", " ", prompt).strip()[:900]
    if not prompt:
        raise Problem("Describe the image first")
    w, h, seed = max(256, min(1280, int(w))) // 16 * 16, max(256, min(1280, int(h))) // 16 * 16, int(seed)
    token, why = setting("HF_TOKEN"), ""
    for key, name, host, endpoint, data in STUDIOS:
        if model not in ("auto", key) or RESTING.get((key, bool(token)), 0) > time.time():
            continue
        try:
            raw, ct = studio_image(host, endpoint, data(prompt, w, h, seed % 2**31), token)
            if ct.startswith("image/"):
                return {"type": ct.split(";")[0], "b64": base64.b64encode(raw).decode(), "by": name}
        except (Problem, OSError, ValueError, KeyError) as e:
            if str(e) == "used up":
                RESTING[key, bool(token)], why = time.time() + 3600, "used up"
    r = old_image(prompt, w, h, seed)
    return {**r, "by": "Pollinations", "note": "used up" if why or any(RESTING.get((k[0], bool(token)), 0) > time.time() for k in STUDIOS) else ""}


def old_image(prompt, w, h, seed):
    url = f"https://image.pollinations.ai/prompt/{urllib.parse.quote(prompt, safe='')}?width={w}&height={h}&seed={int(seed)}&nologo=true&private=true"
    for tries in range(4):
        try:
            data, ct = fetch(url, timeout=90)
            break
        except Problem as e:
            if getattr(e, "code", 0) not in (402, 429, 500, 502, 503):
                raise
            if tries == 3:
                raise Problem("The free image service is busy right now. Try again in a minute, or use FreeGen.")
            wait = re.search(r"Retry after (\d+)s", e.body)      # it allows one free picture every 45 seconds: wait our turn
            time.sleep(min(50, int(wait[1]) + 1 if wait else 8))
    if not ct.startswith("image/"):
        raise Problem("The image service did not return an image")
    return {"type": ct, "b64": base64.b64encode(data).decode()}


def strip_html(t):
    t = re.sub(r"(?is)<(script|style|noscript|svg|nav|footer|header|form|aside|head)\b.*?</\1>", " ", t)
    t = re.sub(r"(?i)<h([1-3])[^>]*>", lambda m: "\n\n" + "#" * int(m[1]) + " ", t)
    t = re.sub(r"(?i)<li[^>]*>", "\n- ", t)
    t = re.sub(r"(?i)</(p|div|h\d|ul|ol|section|article|tr)>|<br[^>]*>", "\n", t)
    t = html.unescape(re.sub(r"<[^>]+>", " ", t))
    return re.sub(r"\n\s*\n\s*", "\n\n", re.sub(r"[ \t\xa0]+", " ", t)).strip()


def web(url):
    if not re.match(r"https?://", url):
        url = "https://" + url
    raw, ct = fetch(url, limit=4_000_000)
    if not re.search(r"html|text|json|xml", ct):
        raise Problem("That link is not a readable page")
    t = raw.decode("utf-8", "replace")
    title = re.search(r"<title[^>]*>(.*?)</title>", t, re.S | re.I)
    t = strip_html(t) if "html" in ct else t.strip()
    return {"url": url, "title": html.unescape(re.sub(r"\s+", " ", title[1]).strip())[:120] if title else urllib.parse.urlsplit(url).hostname, "text": t[:120_000], "summary": summarize(t)}


# ───────────────────────── this computer ─────────────────────────
RUNS = {".py": lambda p: [sys.executable, "-X", "utf8", p], **({".bat": lambda p: ["cmd", "/c", p], ".ps1": lambda p: ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", p]} if system.WIN else {".sh": lambda p: ["/bin/sh", p]})}


def scripts():
    d = ROOT / "scripts"
    return sorted(p.name for p in d.glob("*") if p.suffix in RUNS and p.is_file()) if d.exists() else []


def shortcuts():
    return [x for x in system.run(["shortcuts", "list"]).stdout.splitlines() if x.strip()] if system.MAC else []      # Apple Shortcuts


def mac(do, arg):
    if do == "shortcuts":
        return {"shortcuts": shortcuts(), "scripts": scripts()}
    if do == "shortcut":
        if arg not in shortcuts():
            raise Problem(f"No Shortcut called “{arg}”")
        r = system.run(["shortcuts", "run", arg], timeout=120)
        if r.returncode:
            raise Problem(r.stderr.strip()[:300] or "The Shortcut failed")
        return {"ok": True, "out": r.stdout[:4000]}
    if do == "script":
        if arg not in scripts():
            raise Problem(f"No script called “{arg}” in scripts/")
        p = ROOT / "scripts" / arg
        r = system.run(RUNS[p.suffix](str(p)), timeout=90, cwd=ROOT)
        return {"ok": r.returncode == 0, "out": (r.stdout + ("\n" + r.stderr if r.returncode else ""))[:6000]}
    if do == "open-url":
        if not re.match(r"https?://[^\s]+$", arg):
            arg = "https://" + arg
        if not re.match(r"https?://[\w.-]+\.[a-z]{2,}([/:?#][^\s]*)?$", arg, re.I):
            raise Problem("That does not look like a web address")
        system.open_link(arg)
        return {"ok": True}
    if do == "open-app":
        if not re.match(r"^[\w .+&-]{1,60}$", arg) or arg.startswith("-"):
            raise Problem("That does not look like an app name")
        if not system.open_app(arg):
            raise Problem(f"No app called “{arg}”")
        return {"ok": True}
    raise Problem("Unknown action")


# ───────────────────────── boot sequence ─────────────────────────
A = "cortex synapse axon dendrite memory recall dream neuron lattice pulse signal vector echo aurora orbit nebula prism quantum helix ember lumen nova cipher relay tide".split()
B = "core map stream weave index field loop gate engine bridge cache link mesh spark layer".split()
EXT = "brain mem syn vec idx map link wave node dat".split()


def boot_files(n=50):
    """Shown in the terminal by neuron.py. The app's own files first, then yours, then invented names until there are 50."""
    real = [p for d in ("ui", "py", "mac") for p in sorted((ROOT / d).glob("*.*")) if p.is_file() and not p.name.startswith(".")] + [ROOT / "server.mjs", ROOT / "neuron.py"]
    out = [{"name": f"{p.parent.name}/{p.name}" if p.parent != ROOT else p.name, "size": p.stat().st_size, "real": True} for p in real if p.exists()]
    out += [{"name": "uploads/" + m["name"], "size": m["size"], "real": True} for m in uploads()[:10]]
    out = out[:n - 20]
    seen = {f["name"] for f in out}
    while len(out) < n:
        f = f"{random.choice(A)}_{random.choice(B)}.{random.choice(EXT)}"
        if f not in seen:
            seen.add(f); out.append({"name": f, "size": random.randint(900, 900_000), "real": False})
    return out


# ───────────────────────── http ─────────────────────────
SP = Spotify(DB_DIR / "spotify.json", CTX, Problem, os.environ.get("NEURON_SELF", "5757"))


class Api(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    log_message = lambda *a: None

    def reply(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(b))); self.end_headers()
        self.wfile.write(b)

    def handle_all(self):
        if not TOKEN or self.headers.get("x-neuron-token") != TOKEN:
            return self.reply(403, {"error": "forbidden"})
        u = urllib.parse.urlsplit(self.path)
        q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        n = int(self.headers.get("content-length") or 0)
        b = json.loads(self.rfile.read(n) or b"{}") if n else {}
        try:
            ask = (self.command, u.path)
            if ask == ("GET", "/ping"): r = {"ok": True}
            elif ask == ("POST", "/index"): reindex(b.get("nodes")); r = {"docs": len(INDEX["docs"]), "meaning": NATIVE.exists()}
            elif ask == ("GET", "/search"): reindex(); r = {"hits": search(q.get("q", ""), int(q.get("k", 8)), q.get("only"))}
            elif ask == ("GET", "/related"): reindex(); r = {"hits": related(q.get("id", ""))}
            elif ask == ("POST", "/classify"): r = classify(str(b.get("name", "")), str(b.get("text", "")), b.get("domains") or [])
            elif ask == ("POST", "/summarize"): r = {"summary": summarize(str(b.get("text", "")), int(b.get("k", 4)))}
            elif ask == ("GET", "/memory"): r = facts()
            elif ask == ("POST", "/memory"): r = remember(str(b.get("text", "")), str(b.get("kind", "fact")))
            elif ask == ("DELETE", "/memory"):
                with LOCK:
                    c = db(); c.execute("delete from facts" if q.get("id") == "all" else "delete from facts where id=?", () if q.get("id") == "all" else (q.get("id"),)); c.commit(); c.close()
                r = facts()
            elif ask == ("GET", "/music"): r = music(q.get("q", ""))
            elif ask == ("GET", "/extract"): r = {"text": extract(q.get("id", ""))[:400_000]}
            elif ask == ("GET", "/sp/status"): r = SP.status()
            elif ask == ("POST", "/sp/login"): r = SP.login(str(b.get("client_id", "")))
            elif ask == ("POST", "/sp/logout"): r = SP.logout()
            elif ask == ("GET", "/sp/callback"): r = SP.callback(q)
            elif ask == ("GET", "/sp/search"): r = SP.search(q.get("q", ""))
            elif ask == ("GET", "/sp/artist"): r = SP.artist(q.get("id", ""))
            elif ask == ("GET", "/sp/library"): r = SP.library()
            elif ask == ("GET", "/sp/now"): r = SP.now()
            elif ask == ("POST", "/sp/play"): r = SP.play(list(b.get("uris") or []))
            elif ask == ("POST", "/sp/control") and b.get("do") in ("pause", "resume", "next", "prev"): r = SP.control(b["do"])
            elif ask == ("GET", "/catalog"): r = catalog(q.get("q", ""))
            elif ask == ("POST", "/sp/anywhere"): r = play_anywhere(str(b.get("title", "")), str(b.get("artist", "")))
            elif ask == ("POST", "/spotify"): r = spotify(str(b.get("do", "now")), str(b.get("uri", "")))
            elif ask == ("POST", "/image"): r = image(str(b.get("prompt", "")), b.get("w", 1024), b.get("h", 1024), b.get("seed") or random.randint(1, 10**8), str(b.get("model") or "auto"))
            elif ask == ("GET", "/web"): r = web(q.get("url", ""))
            elif ask == ("POST", "/mac"): r = mac(str(b.get("do", "")), str(b.get("arg", "")))
            else: return self.reply(404, {"error": "unknown"})
            self.reply(200, r)
        except Problem as e:
            self.reply(400, {"error": str(e)})
        except subprocess.TimeoutExpired:
            self.reply(400, {"error": "That took too long and was stopped"})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:
            self.reply(500, {"error": f"{type(e).__name__}: {e}"})

    do_GET = do_POST = do_DELETE = handle_all


if __name__ == "__main__":
    if not TOKEN:
        sys.exit("server.mjs starts this for you. Run: python3 neuron.py")
    srv = ThreadingHTTPServer(("127.0.0.1", 0), Api)
    print(srv.server_address[1], flush=True)
    threading.Thread(target=lambda: (sys.stdin.read(), os._exit(0)), daemon=True).start()   # quit when server.mjs does
    srv.serve_forever()
