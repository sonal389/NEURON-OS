# 1 · System architecture

## 1.1 System context

```
                         ┌──────────────────────────── Your Mac ─────────────────────────────┐
                         │                                                                    │
  Obsidian vault ───fs──▶│  ┌─────────────────────────── Neuron Core (Rust) ──────────────┐  │
  Folders / PDFs ───fs──▶│  │                                                              │  │
  Git repos ──────gix──▶ │  │  Connector Host ──▶ Observation Log ──▶ Ingest Pipeline      │  │
  Browser ext ──HTTP───▶ │  │   (built-in + WASM)   (append-only)     parse·extract·       │  │
  VS Code ext ──HTTP───▶ │  │                                         resolve·embed·link   │  │
  Calendar/Gmail/… ─API─▶│  │                                              │               │  │
                         │  │                ┌─────────────────────────────┼─────────┐     │  │
                         │  │                ▼                ▼            ▼         ▼     │  │
                         │  │            SQLite DB      Graph index    Vector index  Blob  │  │
                         │  │         (system of record) (in-mem/Kuzu) (LanceDB)    store  │  │
                         │  │                └───────────┬──────────────────┘              │  │
                         │  │                            ▼                                 │  │
                         │  │   Engines: Search · Identity · Prediction · Timeline · Layout │  │
                         │  │                            │                                 │  │
                         │  │   Interfaces: Tauri IPC │ REST+WS │ MCP │ Context proxy       │  │
                         │  └──────────┬──────────────────┬──────────┬──────────┬─────────┘  │
                         │             │                  │          │          │            │
                         │      Neuron UI (WebView)   Browser/IDE  MCP shim   Python ML      │
                         │      React + PixiJS        extensions   (stdio)    sidecar (opt.) │
                         │                                           │                       │
                         │   Ollama / LM Studio ◀── LLM Gateway ─────┼───▶ Cloud LLMs (opt-in)│
                         └───────────────────────────────────────────┼───────────────────────┘
                                                                     ▼
                                              Claude Desktop · Claude Code · ChatGPT · Cursor ·
                                              Gemini CLI · LM Studio · any MCP client
```

## 1.2 Process model

| Process | Role | Lifetime |
|---|---|---|
| **Neuron Core** (Rust, in the Tauri main process for the MVP) | Owns the database, connectors, pipeline, engines and API servers. The only writer. | Resident in the menu bar. Closing the window does not stop it. Launch at login. |
| **UI** (WKWebView) | React chrome + PixiJS map. Talks to Core over typed Tauri IPC. | Window open |
| **`neuron mcp` shim** | A small binary that MCP clients spawn over stdio. It forwards to Core over a Unix domain socket (`~/Library/Application Support/Neuron/core.sock`). If Core isn't running, it starts it headless. | Per MCP client |
| **Python ML sidecar** (optional) | Heavier ML: change-point detection, link prediction, advanced PDF layout parsing, transcription. JSON-RPC over stdio. | Spawned on demand, killed when idle |
| **Ollama / LM Studio** | Local LLM inference (external apps) | User-managed |

**Phase 4:** split Core into a `launchd` agent (`neurond`) so the brain runs fully headless, and the Tauri app becomes one client among several. The socket protocol is designed for this from day one.

## 1.3 Core idea: the event-sourced brain

```
Source change ─▶ Observation (immutable, timestamped, hashed, privacy-tagged)
                     │
                     ▼
              Extractors produce Facts:  NodeUpsert · EdgeAssert · Interaction · Chunk · Asset
                     │
                     ▼
              Resolver merges Facts into the graph (entity resolution, versioning)
                     │
                     ▼
              Projections: nodes/edges (current) · node_versions (history) · daily stats (timeline)
                     │
                     ▼
              Domain events on the bus ─▶ UI animation · WS subscribers · MCP resource updates
```

Why it matters:

- **Timeline.** "The brain in January 2025" is the projection evaluated at *t*.
- **Provenance.** Every node and edge traces back to the observations that produced it.
- **Rebuildability.** Change an extractor or an embedding model, then replay the log. Nothing is lost.
- **Forgetting.** Delete a source and its observations, and everything derived from them is retracted.

## 1.4 Tech stack and decisions

| Layer | Choice | Notes / pushback on the original brief |
|---|---|---|
| Shell | **Tauri 2** | Small binary, native webview, Rust core in-process, sidecar support (`externalBin`). |
| UI | **React 19 + TypeScript + Vite**, **TailwindCSS v4**, **Framer Motion** (chrome only), **Zustand** + **TanStack Query** | Framer Motion animates DOM chrome. Graph animation is done in the renderer, because Motion cannot drive 20k sprites. |
| Map renderer | **PixiJS v8** (WebGL2, WebGPU where available) with instanced sprites + a batched edge mesh. Layout via **d3-force** in a Web Worker (GPU layout such as cosmos.gl as an upgrade path). | **React Flow is not the home graph.** It is DOM-based and tops out around 1–2k nodes. Use it for the *Canvas view* (Obsidian canvases) and small editable local graphs. **Three.js** is reserved for an optional "3D Neural" ambient mode later. A 2D map navigates like Google Maps; 3D graphs look great and navigate badly. |
| Core | **Rust**, `tokio`, `axum` (REST/WS), `rmcp` (official MCP Rust SDK), `notify` (fs watch), `comrak` or `markdown-rs` + Obsidian extensions, `gix` (git), `blake3`, `ulid`, `tauri-specta` (typed IPC) | |
| System of record | **SQLite** (WAL, `rusqlite`/`sqlx`), FTS5, **SQLCipher** for encryption at rest | One file, one writer actor, many readers. |
| Graph | **`GraphStore` trait.** MVP: an **in-memory `petgraph`** projection loaded from SQLite. Optional: **Kuzu** (embedded, Cypher). | A personal brain is about 10⁵ nodes and 10⁶ edges, which fits in about 100–200 MB of RAM. PageRank, Leiden communities and k-hop traversal in memory are sub-second. **Kuzu risk:** check its maintenance status before committing. Upstream development was reported halted in late 2025, and community forks exist. Keep it behind the trait. |
| Vectors | **`VectorStore` trait.** MVP: **LanceDB** (embedded, Rust, IVF-PQ, metadata filters). Adapters: `sqlite-vec` (tiny vaults), **Qdrant** (power users, sync server). | Qdrant is excellent but runs as a separate server process, which is heavy for a desktop app. Keep it as an optional adapter. |
| Embeddings | **`fastembed-rs` / `ort` (ONNX) in-process.** Default **nomic-embed-text v1.5** (768-d, Matryoshka → 256-d for the ANN index). Options: **BGE-M3** (multilingual), **Jina v3**, or Ollama embeddings. Reranker: **bge-reranker-v2-m3** (optional). | No Python is needed for the MVP. Every vector stores its `model_id`, so models can be swapped and the index re-embedded in the background. |
| LLMs | **`neuron-llm` provider gateway**: Anthropic, OpenAI, Google, DeepSeek, Ollama, plus generic OpenAI-compatible (LM Studio, llama.cpp, vLLM) | Routing is by task and privacy tier. See [Backend §4.7](04-backend.md#47-llm-gateway). |
| ML sidecar | **Python 3.12 via `uv`**, bundled with python-build-standalone. `ruptures`, `scikit-learn`, `statsmodels`, later PyG / Docling / Whisper. | Optional from Phase 3. |
| Plugins | **WASM via Extism** (or the wasmtime component model) + JSON-RPC sidecar plugins | See [Connectors & plugins](05-connectors-plugins.md). |

## 1.5 Folder structure (monorepo)

```
neuron/
├── apps/
│   ├── desktop/
│   │   ├── src-tauri/                 # Tauri shell: windows, tray, IPC commands, sidecar mgmt, updater
│   │   │   ├── src/{main.rs, ipc/, tray.rs, windows.rs}
│   │   │   ├── capabilities/          # Tauri permission manifests
│   │   │   └── tauri.conf.json
│   │   └── src/                       # React UI
│   │       ├── app/                   # shell layout, routes, providers, hotkeys
│   │       ├── features/
│   │       │   ├── brain-map/         # map view, overlays, lenses, minimap
│   │       │   ├── timeline/          # dock, scrubber, density histogram, future zone
│   │       │   ├── inspector/         # node detail slide-over
│   │       │   ├── command/           # ⌘K palette: find / go / ask
│   │       │   ├── mirror/            # identity memory view
│   │       │   ├── foresight/         # predictions view
│   │       │   ├── canvas/            # React Flow: Obsidian canvas + local graph editor
│   │       │   ├── inbox/             # AI-proposed memories & links awaiting review
│   │       │   ├── sources/           # connectors & plugins
│   │       │   ├── onboarding/        # brain-birth flow
│   │       │   └── settings/          # privacy, models, API clients, storage
│   │       ├── render/                # PixiJS engine (imperative, React-free)
│   │       │   ├── engine.ts  scene/  lod/  labels/  picking/  camera.ts  animation.ts
│   │       │   └── workers/layout.worker.ts
│   │       ├── stores/                # zustand: viewport, selection, timeline, lenses
│   │       ├── lib/ipc/               # generated typed bindings (tauri-specta)
│   │       └── design/                # tokens, glass primitives, icons, typography
│   └── cli/                           # `neuron` binary: mcp shim, serve, reindex, export, doctor
├── crates/
│   ├── neuron-core/                   # domain types, ids, events, scoring math, privacy tiers
│   ├── neuron-store/                  # SQLite schema, migrations, writer actor, repositories
│   ├── neuron-graph/                  # GraphStore trait; petgraph + kuzu impls; algorithms
│   ├── neuron-vector/                 # VectorStore trait; lancedb, sqlite-vec, qdrant impls
│   ├── neuron-embed/                  # ONNX embedding + rerank runtime, model registry/downloader
│   ├── neuron-ingest/                 # pipeline, extractors (markdown, pdf, code, html, ics…), resolver
│   ├── neuron-search/                 # hybrid retrieval, graph expansion, context packing
│   ├── neuron-identity/               # trait detectors, evidence, confidence updates
│   ├── neuron-predict/                # heuristic predictors, sidecar bridge, calibration
│   ├── neuron-timeline/               # snapshots, daily stats, time-travel queries
│   ├── neuron-layout/                 # persisted hierarchical layout, community detection
│   ├── neuron-llm/                    # provider gateway, routing, privacy enforcement
│   ├── neuron-api/                    # axum REST + WS, auth, scopes, audit
│   ├── neuron-mcp/                    # MCP server (rmcp): tools, resources, prompts
│   ├── neuron-plugin-host/            # Extism/wasmtime host, manifests, permissions
│   ├── neuron-scheduler/              # job queue, QoS, battery/thermal awareness
│   └── connectors/
│       ├── obsidian/  filesystem/  git/  calendar-ics/  browser-history/
├── services/
│   └── neuron-ml/                     # Python sidecar (uv project), JSON-RPC server
├── packages/
│   ├── protocol/                      # OpenAPI spec, MCP schemas, observation JSON Schemas
│   ├── plugin-sdk-ts/                 # TS SDK → compiles to WASM via Extism JS PDK
│   └── plugin-sdk-rust/
├── extensions/
│   ├── browser/                       # WebExtension (Chrome/Firefox; Safari via Xcode wrapper)
│   ├── vscode/
│   └── obsidian-companion/            # optional Obsidian plugin: related-nodes sidebar, inbox
├── plugins/                           # first-party WASM connectors: github, gmail, notion, slack…
├── fixtures/vaults/                   # tiny (50), medium (2k), large (20k) synthetic vaults
├── bench/                             # ingest, search, render benchmarks
└── docs/
```

## 1.6 Concurrency model (Core)

- **Single writer actor** owns the SQLite write connection. All mutations arrive as commands on an `mpsc` channel and are applied in batched transactions (≤ 50 ms or ≤ 500 facts per batch).
- **Reader pool** (r2d2/deadpool) for queries. WAL mode means readers never block the writer.
- **Ingest workers**: a bounded pool sized to `num_cpus / 2`, running at QoS `utility`. Embedding runs at `background` QoS with batch size 32.
- **Event bus**: a `tokio::broadcast` of `DomainEvent` values (`NodeUpserted`, `EdgeChanged`, `TraitInferred`, `IngestProgress`…). The UI, WS and MCP subscribe to it.
- **Scheduler**: a persistent job table with priorities. It pauses heavy jobs on battery below 20 %, under thermal pressure, or while the user is typing in the foreground app (optional).

## 1.7 Security and privacy model

| Control | Design |
|---|---|
| **Privacy tiers** | `0 Public · 1 Personal · 2 Private · 3 Sealed` on every observation, node and edge. Inherited from source and domain; the user can override per node. Health and Finance default to Private. |
| **Model routing** | Private (tier 2) content only goes to local models. Sealed (tier 3) content is never exposed through any API or model; it exists only for the user's own UI. |
| **API clients** | Each MCP or REST client gets its own token, scopes (`read:graph`, `read:identity`, `write:inbox`…) and `max_tier`. The first connection triggers a native consent prompt. |
| **Audit log** | Every API read records the client, the query, the node IDs returned and the token count. It is visible in Settings, as "Who read my brain". |
| **At rest** | SQLCipher with the key in the macOS Keychain. Blobs and the vector index live in the same app-data dir (with FileVault recommended). |
| **Network** | Core binds only to `127.0.0.1` and the Unix socket. No telemetry by default. Connector network access is limited by the hosts declared in each manifest. |
| **Plugins** | WASM sandbox, capability grants per plugin, and secrets kept in the Keychain and injected by the host (never readable by plugin code). |
| **Forget** | "Forget this" on any node, source or time range retracts observations, their derived facts, vectors and summaries. |

## 1.8 Performance budgets

| Budget | Target |
|---|---|
| Cold start to interactive map | < 1.5 s (map drawn from persisted layout and cached snapshot) |
| Incremental re-index of one note | < 300 ms parse+resolve, < 1 s including embedding |
| Full index, 10k-note vault (M1) | < 5 min (embedding is the bottleneck: about 150 chunks/s at 256-d on CPU) |
| Concept search p95 | < 150 ms (no rerank), < 400 ms (with rerank) |
| MCP `brain_context` p95 | < 500 ms |
| Map | 60 fps at 20k visible nodes and 60k visible edges; ≤ 2 ms main-thread work per frame |
| Timeline scrub | ≥ 30 updates/s (daily stats are precomputed) |
| Memory | < 600 MB resident for a 100k-node brain |
| Idle CPU | ~0 % (render on demand, no idle animation loop) |
