"""Text from a PDF with nothing but Python's own library. Covers ordinary, text-based PDFs.

A scanned PDF holds pictures, not text, so it gives an empty answer. So does one locked with a password.
"""
import re, zlib

WS, DELIM = b" \t\r\n\f\0", b"()<>[]{}/% \t\r\n\f\0"


class Name(str):
    pass


class Ref(tuple):
    pass


class Op(str):
    pass


class Lexer:
    """Reads PDF values one after another."""
    def __init__(self, b, i=0):
        self.b, self.i = b, i

    def skip(self):
        b, n = self.b, len(self.b)
        while self.i < n:
            if b[self.i] in WS:
                self.i += 1
            elif b[self.i] == 37:                                   # a comment
                while self.i < n and b[self.i] not in b"\r\n":
                    self.i += 1
            else:
                return True
        return False

    def string(self):
        b, out, depth = self.b, bytearray(), 1
        self.i += 1
        while self.i < len(b):
            c = b[self.i]; self.i += 1
            if c == 92:
                c = b[self.i] if self.i < len(b) else 0; self.i += 1
                if c in b"nrtbf":
                    out.append({110: 10, 114: 13, 116: 9, 98: 8, 102: 12}[c])
                elif c in b"01234567":
                    m = re.compile(rb"[0-7]{1,3}").match(b, self.i - 1); self.i = m.end(); out.append(int(m[0], 8) & 255)
                elif c in b"\r\n":
                    if c == 13 and b[self.i:self.i + 1] == b"\n":
                        self.i += 1
                else:
                    out.append(c)
                continue
            if c == 40:
                depth += 1
            elif c == 41:
                depth -= 1
                if not depth:
                    break
            out.append(c)
        return bytes(out)

    def next(self):
        if not self.skip():
            return None
        b, i = self.b, self.i; c = b[i]
        if c == 40:
            return self.string()
        if b[i:i + 2] == b"<<":
            self.i += 2; d = {}
            while self.skip() and b[self.i:self.i + 2] != b">>":
                k = self.next(); v = self.value()
                if not isinstance(k, Name):
                    break
                d[str(k)] = v
            self.i += 2
            return d
        if c == 60:
            j = b.find(b">", i); j = len(b) if j < 0 else j; self.i = j + 1
            h = re.sub(rb"[^0-9A-Fa-f]", b"", b[i + 1:j]); return bytes.fromhex((h + b"0" * (len(h) % 2)).decode())
        if c == 91:
            self.i += 1; l = []
            while self.skip() and b[self.i] != 93:
                l.append(self.value())
            self.i += 1
            return l
        if c == 47:
            m = re.compile(rb"/([^()<>\[\]{}/%\s\0]*)").match(b, i); self.i = m.end()
            return Name(re.sub(rb"#([0-9A-Fa-f]{2})", lambda x: bytes([int(x[1], 16)]), m[1]).decode("latin-1"))
        if c in b")]}{>":
            self.i += 1; return Op(chr(c))
        j = i
        while j < len(b) and b[j] not in DELIM:
            j += 1
        self.i = max(j, i + 1); t = b[i:self.i].decode("latin-1")
        if re.fullmatch(r"[+-]?(\d+\.?\d*|\.\d+)", t):
            return float(t) if "." in t else int(t)
        return {"true": True, "false": False, "null": Op("null")}.get(t, Op(t))

    def value(self):
        v = self.next()
        if isinstance(v, int) and not isinstance(v, bool):
            m = re.compile(rb"\s+(\d+)\s+R(?![A-Za-z])").match(self.b, self.i)
            if m:
                self.i = m.end(); return Ref((v, int(m[1])))
        return v


def unpack(data, d, get):
    names = get(d.get("Filter")) or []; names = names if isinstance(names, list) else [names]
    parms = get(d.get("DecodeParms")) or {}; parms = parms if isinstance(parms, list) else [parms]
    for n, f in enumerate(names):
        f, p = str(get(f)), (get(parms[n]) if n < len(parms) else None) or {}
        p = p if isinstance(p, dict) else {}
        if f in ("FlateDecode", "Fl"):
            z = zlib.decompressobj()
            try:
                data = z.decompress(data, 60_000_000)
            except zlib.error:
                try:
                    data = zlib.decompressobj(-15).decompress(data[2:], 60_000_000)
                except zlib.error:
                    return b""
            pred, cols = get(p.get("Predictor", 1)), get(p.get("Columns", 1)) * max(1, get(p.get("Colors", 1)) * get(p.get("BitsPerComponent", 8)) // 8)
            if pred >= 10:
                out, prev = bytearray(), bytearray(cols)
                for i in range(0, len(data) - cols, cols + 1):
                    t, row = data[i], bytearray(data[i + 1:i + 1 + cols])
                    for x in range(len(row)):
                        a, up, c = row[x - 1] if x else 0, prev[x], prev[x - 1] if x else 0
                        if t == 1: row[x] = (row[x] + a) & 255
                        elif t == 2: row[x] = (row[x] + up) & 255
                        elif t == 3: row[x] = (row[x] + (a + up) // 2) & 255
                        elif t == 4:
                            q = a + up - c; row[x] = (row[x] + min((a, up, c), key=lambda v: abs(q - v))) & 255
                    out += row; prev = row
                data = bytes(out)
        elif f in ("ASCIIHexDecode", "AHx"):
            h = re.sub(rb"[^0-9A-Fa-f]", b"", data.split(b">")[0]); data = bytes.fromhex((h + b"0" * (len(h) % 2)).decode())
        elif f in ("ASCII85Decode", "A85"):
            import base64
            data = base64.a85decode(re.sub(rb"\s", b"", data).split(b"~>")[0])
        else:
            return b""                                              # pictures and rare packings
    return data


class Pdf:
    def __init__(self, raw):
        self.raw, self.at, self.packed, self.cache, self.trailer = raw, {}, {}, {}, {}
        # find every object by looking for it: this also works when the file's own table is damaged
        for m in re.finditer(rb"(?<![0-9])(\d{1,8})\s+(\d{1,5})\s+obj\b", raw):
            self.at[int(m[1])] = m.end()
        for m in re.finditer(rb"trailer\s*(?=<<)", raw):
            t = Lexer(raw, m.end()).next()
            if isinstance(t, dict):
                self.trailer.update({k: v for k, v in t.items() if k in ("Root", "Encrypt")})
        for n in list(self.at):
            o = self.obj(n); d = o[0] if isinstance(o, tuple) and not isinstance(o, Ref) else None
            if not d:
                continue
            kind = d.get("Type")
            if kind == "XRef":
                self.trailer.update({k: v for k, v in d.items() if k in ("Root", "Encrypt")})
            elif kind == "ObjStm":
                body = self.data(o); head = Lexer(body)
                pairs = [(head.next(), head.next()) for _ in range(min(100000, self.get(d.get("N", 0))))]
                for num, off in pairs:
                    if isinstance(num, int) and isinstance(off, int) and num not in self.at:
                        self.packed[num] = (body, self.get(d["First"]) + off)

    def obj(self, n):
        if n in self.cache:
            return self.cache[n]
        self.cache[n] = None
        if n in self.at:
            x = Lexer(self.raw, self.at[n]); v = x.value()
            m = re.compile(rb"\s*stream\r?\n?").match(self.raw, x.i)
            if isinstance(v, dict) and m:
                v = (v, m.end())
        elif n in self.packed:
            v = Lexer(*self.packed[n]).value()
        else:
            v = None
        self.cache[n] = v
        return v

    def get(self, v):
        for _ in range(20):
            if not isinstance(v, Ref):
                break
            v = self.obj(v[0])
        return None if isinstance(v, Op) else v

    def dict(self, v):
        v = self.get(v)
        return v if isinstance(v, dict) else v[0] if isinstance(v, tuple) and v and isinstance(v[0], dict) else {}

    def data(self, v):
        v = self.get(v)
        if not (isinstance(v, tuple) and len(v) == 2 and isinstance(v[0], dict)):
            return b""
        d, i = v; n = self.get(d.get("Length"))
        if not isinstance(n, int) or not re.compile(rb"\s*endstream").match(self.raw, i + n):
            n = self.raw.find(b"endstream", i) - i; n = n if n >= 0 else len(self.raw) - i
        return unpack(self.raw[i:i + n], d, self.get)

    def pages(self):
        out, seen = [], set()

        def walk(ref, res):
            d = self.dict(ref); key = ref if isinstance(ref, Ref) else id(d)
            if not d or key in seen or len(out) >= 500:
                return
            seen.add(key); res = d.get("Resources", res)
            if "Kids" in d:
                for k in self.get(d["Kids"]) or []:
                    walk(k, res)
            else:
                out.append((d, res))
        walk(self.dict(self.trailer.get("Root")).get("Pages"), None)
        if not out:                                                 # no usable tree: take every page there is
            for n in sorted({**self.at, **self.packed}):
                d = self.dict(Ref((n, 0)))
                if d.get("Type") == "Page":
                    out.append((d, d.get("Resources")))
        return out


GLYPHS = {"space": " ", "bullet": "•", "endash": "–", "emdash": "—", "quoteright": "’", "quoteleft": "‘", "quotedblleft": "“", "quotedblright": "”", "fi": "fi", "fl": "fl", "ff": "ff", "ffi": "ffi", "ffl": "ffl", "ellipsis": "…", "hyphen": "-", "minus": "−", "period": ".", "comma": ",", "colon": ":", "semicolon": ";", "parenleft": "(", "parenright": ")", "slash": "/", "percent": "%", "ampersand": "&", "quotesingle": "'", "quotedbl": '"', "exclam": "!", "question": "?", "at": "@", "numbersign": "#", "dollar": "$", "plus": "+", "equal": "=", "underscore": "_", "asterisk": "*", "Euro": "€", "sterling": "£", "copyright": "©", "registered": "®", "trademark": "™", "degree": "°", "nbspace": " ",
          "eacute": "é", "egrave": "è", "ecircumflex": "ê", "agrave": "à", "aacute": "á", "acircumflex": "â", "ccedilla": "ç", "ntilde": "ñ", "oacute": "ó", "ocircumflex": "ô", "odieresis": "ö", "udieresis": "ü", "adieresis": "ä", "germandbls": "ß", "uacute": "ú", "iacute": "í",
          **dict(zip("zero one two three four five six seven eight nine".split(), "0123456789"))}


def glyph(n):
    if n in GLYPHS: return GLYPHS[n]
    if len(n) == 1: return n
    m = re.fullmatch(r"(?:uni|u)([0-9A-Fa-f]{4,6})", n)
    return chr(int(m[1], 16)) if m and int(m[1], 16) < 0x110000 else ""


class Font:
    """Turns the codes in a text string into letters, and says how wide they are."""
    def __init__(self, pdf, d):
        self.map, self.w, self.default = {}, {}, 500
        self.two = d.get("Subtype") == "Type0"
        cmap = pdf.data(d.get("ToUnicode"))
        if cmap:
            self.read(cmap)
        if self.two:
            kid = pdf.dict((pdf.get(d.get("DescendantFonts")) or [None])[0]); self.default = pdf.get(kid.get("DW", 1000)) or 1000
            l, i = pdf.get(kid.get("W")) or [], 0
            while i + 1 < len(l):
                a, b = pdf.get(l[i]), pdf.get(l[i + 1])
                if isinstance(b, list):
                    for k, x in enumerate(b): self.w[a + k] = pdf.get(x)
                    i += 2
                else:
                    if i + 2 < len(l) and b - a < 70000:
                        for k in range(a, b + 1): self.w[k] = pdf.get(l[i + 2])
                    i += 3
        else:
            first = pdf.get(d.get("FirstChar", 0)) or 0
            for k, x in enumerate(pdf.get(d.get("Widths")) or []): self.w[first + k] = pdf.get(x)
            enc = pdf.get(d.get("Encoding")); base = enc if isinstance(enc, str) else enc.get("BaseEncoding") if isinstance(enc, dict) else None
            code = "mac_roman" if base == "MacRomanEncoding" else "cp1252"
            self.plain = {i: bytes([i]).decode(code, "ignore") for i in range(32, 256)}
            if isinstance(enc, dict):
                i = 0
                for x in pdf.get(enc.get("Differences")) or []:
                    if isinstance(x, int): i = x
                    else: self.plain[i] = glyph(str(x)); i += 1

    def read(self, b):
        x, stack = Lexer(b), []
        text = lambda v: v.decode("utf-16-be", "ignore") if isinstance(v, bytes) and len(v) > 1 else v.decode("latin-1") if isinstance(v, bytes) else ""
        num = lambda v: int.from_bytes(v, "big")
        while True:
            v = x.next()
            if v is None: break
            if not isinstance(v, Op): stack.append(v); continue
            if v == "endcodespacerange" and stack and isinstance(stack[-1], bytes): self.two = len(stack[-1]) > 1
            elif v == "endbfchar":
                for k in range(0, len(stack) - 1, 2):
                    if isinstance(stack[k], bytes): self.map[num(stack[k])] = text(stack[k + 1])
            elif v == "endbfrange":
                for k in range(0, len(stack) - 2, 3):
                    a, z, t = stack[k:k + 3]
                    if not isinstance(a, bytes) or not isinstance(z, bytes) or num(z) - num(a) > 70000: continue
                    for n in range(num(a), num(z) + 1):
                        if isinstance(t, list): self.map[n] = text(t[n - num(a)]) if n - num(a) < len(t) else ""
                        else:
                            s = text(t); self.map[n] = s[:-1] + chr(min(0x10FFFF, ord(s[-1]) + n - num(a))) if s else ""
            stack = []

    def show(self, b):
        codes = [int.from_bytes(b[i:i + 2], "big") for i in range(0, len(b) - 1, 2)] if self.two else list(b)
        out, width = [], 0
        for c in codes:
            t = self.map.get(c)
            out.append(t if t is not None else "" if self.two else self.plain.get(c, ""))
            w = self.w.get(c, self.default); width += w if isinstance(w, (int, float)) else 500
        return "".join(out), width / 1000


def mul(a, b):
    return (a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5])


ONE = (1, 0, 0, 1, 0, 0)


def words_on(pdf, body, res, fonts, ctm=ONE, depth=0, out=None):
    """Every piece of text with its place on the page."""
    out = [] if out is None else out
    res = pdf.dict(res); table = pdf.dict(res.get("Font"))
    x, stack, save, font, size, lead, space, word, scale = Lexer(body), [], [], None, 1, 0, 0, 0, 1
    tm = line = ONE

    def put(b):
        nonlocal tm
        if not isinstance(b, bytes) or font is None: return
        t, w = font.show(b); m = mul(tm, ctm); h = abs(size) * max(1e-6, (m[2] ** 2 + m[3] ** 2) ** 0.5)
        adv = (w * size + space * len(t) + word * t.count(" ")) * scale; end = mul((1, 0, 0, 1, adv, 0), m)
        if t: out.append((m[4], m[5], end[4], h, t))
        tm = mul((1, 0, 0, 1, adv, 0), tm)

    def down(a, b):
        nonlocal tm, line
        line = tm = mul((1, 0, 0, 1, a, b), line)
    num = lambda n: [v if isinstance(v, (int, float)) else 0 for v in ([0] * n + stack)[-n:]]
    while True:
        v = x.next()
        if v is None: break
        if not isinstance(v, Op):
            stack.append(v)
            if len(stack) > 400: stack = stack[-200:]
            continue
        if v == "Tj" and stack: put(stack[-1])
        elif v == "TJ" and stack and isinstance(stack[-1], list):
            for q in stack[-1]:
                if isinstance(q, bytes): put(q)
                elif isinstance(q, (int, float)): tm = mul((1, 0, 0, 1, -q / 1000 * size * scale, 0), tm)
        elif v in ("'", '"'):
            if v == '"' and len(stack) > 2: word, space = num(3)[:2]
            down(0, -lead); stack and put(stack[-1])
        elif v == "Tf" and len(stack) > 1:
            k, size = str(stack[-2]), num(1)[0] or 1; ref = table.get(k); key = ref if isinstance(ref, Ref) else (id(table), k)
            if key not in fonts:
                try: fonts[key] = Font(pdf, pdf.dict(ref))
                except Exception: fonts[key] = None
            font = fonts[key]
        elif v == "BT": tm = line = ONE
        elif v == "Tm": tm = line = tuple(num(6))
        elif v == "Td": down(*num(2))
        elif v == "TD": a, b = num(2); lead = -b; down(a, b)
        elif v == "T*": down(0, -lead)
        elif v == "TL": lead = num(1)[0]
        elif v == "Tc": space = num(1)[0]
        elif v == "Tw": word = num(1)[0]
        elif v == "Tz": scale = (num(1)[0] or 100) / 100
        elif v == "cm": ctm = mul(tuple(num(6)), ctm)
        elif v == "q": save.append((ctm, font, size, lead, space, word, scale))
        elif v == "Q" and save: ctm, font, size, lead, space, word, scale = save.pop()
        elif v == "Do" and stack and depth < 6:
            form = pdf.dict(res.get("XObject")).get(str(stack[-1])); d = pdf.dict(form)
            if d.get("Subtype") == "Form":
                m = pdf.get(d.get("Matrix")); m = tuple(pdf.get(q) for q in m) if isinstance(m, list) and len(m) == 6 else ONE
                words_on(pdf, pdf.data(form), d.get("Resources", res), fonts, mul(m, ctm), depth + 1, out)
        elif v == "BI":                                             # a small picture inside the text: step over it
            j = re.compile(rb"\sEI(?=\s|$)").search(body, x.i); x.i = j.end() if j else len(body)
        stack = []
    return out


def lines_of(items):
    """Pieces with the same height on the page form a line; gaps become spaces, wide gaps become tabs."""
    rows = []
    for it in items:
        for r in rows[-3:]:
            if abs(r[0] - it[1]) < max(2, min(r[1], it[3]) * 0.45): r[2].append(it); break
        else: rows.append([it[1], it[3], [it]])
    out, last = [], None
    for y, h, l in rows:
        l.sort(key=lambda t: t[0]); s, end = "", None
        for x0, _, x1, sz, t in l:
            if end is not None and not s.endswith((" ", "\t")) and not t.startswith(" "):
                gap = x0 - end
                if gap > sz * 1.8: s += "\t"
                elif gap > sz * 0.16: s += " "
            s += t; end = max(x1, x0)
        s = re.sub(r" {2,}", " ", s).strip()
        if not s: continue
        if last is not None and abs(last[0] - y) > max(last[1], h) * 1.9: out.append("")
        out.append(s); last = (y, h)
    return "\n".join(out)


def read(path, limit=400_000):
    with open(path, "rb") as f: raw = f.read(80_000_000)
    pdf = Pdf(raw)
    if "Encrypt" in pdf.trailer: return ""
    out, size, fonts = [], 0, {}
    for d, res in pdf.pages():
        c = pdf.get(d.get("Contents")); parts = c if isinstance(c, list) else [d.get("Contents")]
        try: t = lines_of(words_on(pdf, b"\n".join(pdf.data(p) for p in parts), res, fonts))
        except (RecursionError, ValueError, TypeError, KeyError, IndexError): t = ""
        if t: out.append(t); size += len(t)
        if size > limit: break
    return re.sub(r"\n{3,}", "\n\n", "\n\n".join(out)).strip()[:limit]


if __name__ == "__main__":
    import sys
    print(read(sys.argv[1]))
