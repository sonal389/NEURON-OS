# 5 · Connectors and plugins

## 5.1 Separation of concerns

```
 Connector (fetch)  ──▶  Observation (raw, typed envelope)  ──▶  Extractor (interpret)  ──▶  Facts  ──▶  Graph
   thin, sandboxed          stable schema per kind               shared, versioned, testable
```

- **Connectors** know how to *get* data and when it changed. They don't decide what it means.
- **Extractors** turn observation kinds (`doc.upsert` with markdown, `message`, `commit`, `visit`…) into facts. When the email extractor improves, Gmail, Outlook and mbox imports all benefit.

## 5.2 Observation envelope

```json
{
  "id": "01JF3Z8Q4M7Y2K9V6T1R0S5N3B",
  "source_id": "obsidian:main",
  "external_id": "Research/JITAI review.md",
  "kind": "doc.upsert",
  "occurred_at": "2025-06-14T09:12:03Z",
  "observed_at": "2026-12-11T20:41:55Z",
  "privacy_tier": 1,
  "payload": {
    "mime": "text/markdown; flavor=obsidian",
    "content": "---\ntags: [dmh]\n---\n# JITAI review\n…",
    "fs": { "birthtime": "2024-02-01T…", "mtime": "2025-06-14T…", "size": 18342 },
    "hints": { "daily_note_date": null, "git_first_commit": "2024-02-01T…" }
  }
}
```

The JSON Schemas for each `kind` live in `packages/protocol/observations/`. They are versioned, and changes are additive only.

## 5.3 Connector contract

```rust
#[async_trait]
pub trait Connector: Send {
    fn manifest(&self) -> &ConnectorManifest;
    async fn init(&mut self, ctx: ConnectorCtx) -> Result<()>;                 // config, secrets, sink, logger
    /// Historical import. Resumable: returns a cursor persisted by the host after each page.
    async fn backfill(&mut self, cursor: Option<Cursor>) -> Result<BackfillPage>;
    /// Live updates: fs watch, webhook, long-poll, or interval poll. Runs until cancelled.
    async fn watch(&mut self, cancel: CancellationToken) -> Result<()>;
    async fn health(&self) -> Health;                                         // ok | degraded(reason) | auth_required
    /// Optional, opt-in: apply an approved inbox item back to the source.
    async fn write_back(&mut self, _op: WriteBackOp) -> Result<()> { Err(Unsupported) }
}
```

Hosts guarantee that each observation is delivered at least once and deduplicated (via `content_hash`). Cursors are checkpointed, backoff and retry are automatic, and connectors are rate-limited according to their manifest.

## 5.4 Plugin tiers

| Tier | Runtime | Trust | Used for |
|---|---|---|---|
| **Built-in** | Rust, compiled in | full | Obsidian, filesystem, git, ICS, browser history |
| **WASM plugin** | Extism (wasmtime). Authored in TS, Rust, Go or Python via the PDKs. | sandboxed; capability grants | HTTP-API connectors: GitHub, Gmail, Outlook, Notion, Slack, Todoist, Readwise, YouTube, Zotero… |
| **Sidecar plugin** | any language, JSON-RPC over stdio | elevated (explicit warning) | anything needing native APIs: Apple Notes (JXA), EventKit (Swift helper), Messages export |
| **Push client** | external app → `POST /v1/observations` with a scoped token | token-scoped | browser extension, VS Code extension, Obsidian companion, shell hook, iOS shortcut |
| **View plugin** *(Phase 4)* | sandboxed iframe + postMessage API | sandboxed | custom inspector panels and visualizations |

### Extension points

| Point | Interface | Example |
|---|---|---|
| `connector` | the trait above | Zotero library |
| `extractor` | `fn extract(obs) -> Vec<Fact>` for declared `(kind, mime)` | BibTeX → documents + authors |
| `detector` | identity trait detector over a graph query | "Prefers async communication" |
| `predictor` | `fn predict(ctx) -> Vec<Prediction>` + explanation | Paper-reading backlog predictor |
| `llm_provider` | `LlmProvider` | a custom enterprise gateway |
| `command` | ⌘K action with arguments | "Create weekly review note" |
| `lens` | node filter + styling | "Show only things I learned from Jane" |

### Manifest

```toml
# plugins/github/neuron-plugin.toml
id          = "dev.neuron.github"
name        = "GitHub"
version     = "0.3.0"
api_version = "1"
runtime     = "wasm"
entry       = "github.wasm"
provides    = ["connector", "extractor:commit", "extractor:issue"]

[permissions]
http_hosts   = ["api.github.com"]
secrets      = ["github_token"]            # injected by host; plugin never sees Keychain
schedule     = "every 5m"
max_tier     = 1                           # cannot emit observations above Personal
fs_read      = []                          # no filesystem access

[config]
schema = "config.schema.json"              # rendered as native settings form

[observations]
emits = ["repo.upsert", "commit", "issue.upsert", "pr.upsert", "star"]
```

At install time the user sees a native permissions sheet: "GitHub wants to reach api.github.com, store 1 secret, and run every 5 minutes." Permissions are enforced by the host (HTTP allowlist, WASI preopens, time and memory limits).

### Plugin SDK (TypeScript → WASM)

```ts
import { defineConnector, http, emit, secrets, cursor } from "@neuron/plugin-sdk";

export default defineConnector({
  async backfill(cur) {
    const token = await secrets.get("github_token");
    const page = await http.get(`https://api.github.com/user/repos?per_page=100&page=${cur ?? 1}`,
                                { headers: { Authorization: `Bearer ${token}` } });
    for (const r of page.json()) emit({ kind: "repo.upsert", external_id: r.full_name, occurred_at: r.created_at, payload: r });
    return page.json().length < 100 ? cursor.done() : cursor.next(String(Number(cur ?? 1) + 1));
  },
  watch: { poll: "5m", run: async (since) => { /* events API since `since` */ } },
});
```

## 5.5 Obsidian connector (built-in, MVP)

### Discovery and watching

- Vaults are found via `~/Library/Application Support/obsidian/obsidian.json`, or picked manually.
- `notify` (FSEvents) with a 300 ms debounce per path. A full-scan reconciliation runs at startup and hourly, comparing mtime + size + hash, to catch events missed while the app was closed.
- Neuron respects Obsidian's `userIgnoreFilters` (in `.obsidian/app.json`) and ignores `.trash/` and `.obsidian/` except for the known config files below.
- **Read-only by default.** Neuron never writes into the vault unless write-back is enabled (§5.5.5).

### Mapping spec

| Obsidian construct | Becomes | Details |
|---|---|---|
| Vault | `Source` + root of the folder hierarchy | |
| Folder | structural `folder` (hidden at most zooms) | Strong hint for **domain** assignment. A folder-to-domain mapping UI is offered on first run. |
| Markdown file | **`note` node** | Stable ULID stored in `node_sources` keyed by path (the user's file is untouched) |
| Heading `#…######` | **`section` node** `PART_OF` note (or parent section) | Anchor = heading path slug. On rename, matched to the old section by content similarity ≥ 0.8. |
| Block ID `^abc123` | anchor on its section (block-level target) | `[[Note#^abc123]]` resolves to it |
| `[[Wiki link]]`, `[[Note\|alias]]`, `[[Note#Heading]]` | **`MENTIONS` edge** from the containing section, rolled up to the note | Alias saved on the edge and added to the target's `aliases` |
| Markdown links `[x](Note.md)` | same as wikilinks | External URLs → `document` nodes (web) |
| Unresolved link | **`placeholder` node** | Turns real when the note is created, with the same ID kept |
| Embed `![[file]]` | `USED` edge (`embed: true`) → asset or note | |
| Backlinks | not separate edges | Reciprocal links raise edge weight (`reciprocity` term). The inspector shows backlinks as incoming `MENTIONS`. |
| `#tag`, `#a/b/c` | **`tag` nodes** (Categories), hierarchical via `PART_OF`; `TAGGED_AS` edges | Tags also vote for domain and concept |
| Properties (YAML frontmatter) | `properties_json` | Known keys: `aliases`, `tags`, `type`/`kind` (sets node kind, e.g. `type: person`), `created`/`date` (valid_from), `status`, `domain`, `project`, `people`. Wikilinks inside properties become typed edges (`project: "[[Neuron]]"` → `PART_OF`; `author:` → `CREATED`). |
| Tasks `- [ ]` / `- [x]` | **`task` nodes** `PART_OF` section | Supports the Tasks-plugin syntax (📅 due, ⏳ scheduled, ✅ done, 🔁 recurrence, ⏫ priority) and Dataview inline fields (`[due:: …]`). A task under a project note → `DEPENDS_ON` from the project. Open tasks feed Goals and forgotten-task prediction. |
| Daily notes | **`journal` nodes** anchored to a day | Format and folder from `.obsidian/daily-notes.json` or the Periodic Notes config. Everything mentioned in a daily note gets an interaction **on that date**, which back-fills the timeline. |
| Canvas (`.canvas`, JSON Canvas spec) | **`canvas` note** + its cards | Text cards → `idea` nodes. File cards → link to existing nodes. Link cards → `document`. Canvas edges → `RELATED` (label kept). Card x/y saved for the **Canvas view** (React Flow), so the canvas is kept as visual memory. |
| Attachments (png/jpg/pdf/mp3/mp4…) | **`asset` nodes** | PDFs: text extraction (pdfium) → chunks, with metadata title/authors → `document`. Images: EXIF date, later OCR and captioning with a local VLM. Audio: later transcription. |
| Callouts, highlights `==x==`, comments `%%…%%` | kept in chunk text | Comments are excluded from summaries and API output by default (often private scratch) |
| `.obsidian/appearance.json`, `community-plugins.json`, `hotkeys.json` | **identity evidence** | Accent colour → aesthetic trait. Enabled plugins → software preferences. |

### Timestamps (for the timeline)

`valid_from` priority:

1. Frontmatter `created`/`date`.
2. The daily-note date (for daily notes).
3. The first git commit, if the vault is a git repo (`gix` log walk, cached).
4. File birthtime.

Edits create interactions at mtime, plus at each git commit time if git history is available, which gives a rich historical activity signal.

### Rename detection

A delete and a create within 2 s with the same content hash (or similarity ≥ 0.9) is treated as a **rename**. The node ID is kept and a `renamed` version is recorded. Links in other notes that Obsidian rewrites arrive as normal edits.

### Write-back (opt-in, Phase 2)

- Neuron never edits a file silently. Proposals (AI-suggested links, tags, task due dates) go to the **Inbox**. Approved items are applied by the **Obsidian companion plugin** through Obsidian's own API, which keeps Obsidian's undo history and sync intact, or by direct file write if the companion plugin isn't installed.
- The companion plugin also adds a "Neuron" sidebar inside Obsidian (related nodes across all sources, relevant traits, predictions) and a command, "Open in Neuron map".

### Performance

- Parse with `comrak` plus Obsidian extensions (wikilinks, embeds, block IDs, tags, callouts, comments, highlights, math): about 2–5 ms per typical note.
- The initial import parallelizes parsing. Embedding is the long pole and streams in the background, with the map usable within seconds using structural layout first.

## 5.6 Connector catalog

| Connector | Mechanism | Observations | Phase | Notes |
|---|---|---|---|---|
| **Obsidian** | fs watch (built-in) | doc.*, canvas, assets | MVP | §5.5 |
| **Folders** (PDF folders, Downloads, Desktop) | fs watch + extractors | doc.*, asset | MVP / 1 | Downloads and Desktop default to metadata-only (name, type, origin URL from the `kMDItemWhereFroms` xattr); content extraction is opt-in per folder |
| **Local git repos** | `gix` | repo, commit, file activity | 2 | Feeds coding style, libraries, activity |
| **GitHub** | WASM, REST/GraphQL, OAuth device flow | repo, commit, issue, PR, star | 2 | Stars → interests |
| **Browser** (Chrome, Firefox, Safari) | WebExtension push + history-DB backfill | visit (url, title, dwell, scroll depth), highlight, bookmark | 2 | Safari needs an Xcode wrapper app and Full Disk Access for history backfill. Domain allow/deny lists; incognito never captured. |
| **VS Code** | extension push | file focus, language, project open, debug/test runs | 2 | Coding hours and stack signals; never sends code content unless opted in |
| **Calendar** | EventKit via Swift sidecar; ICS/CalDAV; Google Calendar API | event | 2 | People from attendees → `KNOWS`; meetings → projects |
| **Gmail** | WASM, Gmail API OAuth | message (metadata first) | 3 | Bodies opt-in; sent-mail → writing and communication style |
| **Outlook** | WASM, Microsoft Graph | message, event | 3 | |
| **Notion** | WASM, Notion API | doc.*, database rows | 3 | |
| **Apple Notes** | sidecar (JXA/AppleScript export) | doc.* | 3 | Requires Automation permission |
| **Slack** | WASM, user-token Web API (if the workspace allows) or export import | message | 3 | |
| **Discord** | data-package import | message | 3 | Self-bots and user-token automation break Discord's ToS, so import only |
| **WhatsApp** | chat export (.zip/.txt) import | message | 3 | No official personal API; import only |
| **Telegram** | Telegram Desktop JSON export; optionally TDLib with the user's own api_id | message | 3 | |
| **Zotero / Readwise / YouTube history / Kindle** | WASM | document, highlight, visit | 4 | |
| **Apple Health / Screen Time** | sidecar via HealthKit on an iOS companion | metric | Future | Health domain, tier Private, local-only |
