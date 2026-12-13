# 4 · Backend services

All of these are Rust crates inside Neuron Core unless they are marked *(sidecar)*. Each service communicates through the store (writer actor + readers) and the domain event bus. There are no direct calls between engines.

## 4.1 Service map

| Service | Crate | Responsibility | Triggers |
|---|---|---|---|
| Connector Host | `neuron-plugin-host` + `connectors/*` | Run connectors, persist cursors, append observations | schedule, fs events, push API |
| Ingest Pipeline | `neuron-ingest` | Observations → facts → graph | new observation |
| Embedder | `neuron-embed` | Chunk and node embeddings, reranker | `ChunkChanged` |
| Graph Projection | `neuron-graph` | In-memory graph, PageRank, communities, traversal | `EdgeChanged` (debounced) |
| Layout | `neuron-layout` | Persisted hierarchical layout, community positions | new communities, new nodes |
| Search | `neuron-search` | Hybrid concept search, context packing | API / UI query |
| Identity | `neuron-identity` | Trait detectors, evidence, confidence | nightly + event thresholds |
| Prediction | `neuron-predict` (+ ML sidecar) | Predictions, calibration | nightly + on demand |
| Timeline | `neuron-timeline` | Daily stats, snapshots, time-travel queries | nightly + incremental |
| Summarizer | `neuron-llm` job | AI summaries, cluster names | node changed and importance ≥ threshold |
| LLM Gateway | `neuron-llm` | Provider abstraction, routing, privacy enforcement | all LLM calls |
| API / MCP | `neuron-api`, `neuron-mcp` | External interfaces | clients |
| Scheduler | `neuron-scheduler` | Job queue, QoS, power awareness | — |

## 4.2 Ingest pipeline

```
Observation
  │ 1. Normalize      decode payload, detect mime, language, compute content hash; skip if unchanged
  │ 2. Extract        extractor registry by (source kind, mime):
  │                     markdown(obsidian) · pdf · html · code · ics · email · commit · visit · canvas · image
  │                   → Facts { NodeUpsert, EdgeAssert, EdgeRetract, Interaction, Chunk, AssetRef, PropertySet }
  │ 3. Enrich (async) entity extraction (people/orgs/concepts) via local NER + optional LLM pass,
  │                   keyphrases → concept candidates, language-agnostic date parsing
  │ 4. Resolve        map facts to existing nodes:
  │                     a. exact source mapping (node_sources)
  │                     b. alias match (normalized), c. embedding similarity ≥ 0.92 within same kind,
  │                     d. LLM adjudication for ambiguous merges (local model), logged as reversible "merge" version
  │ 5. Commit         one transaction per observation: nodes, versions, edges(+evidence), interactions, chunks
  │ 6. Post-commit    emit DomainEvents; enqueue embed jobs for changed chunks; mark processed_at
  ▼
Async jobs: embed → domain assignment → RELATED edges (kNN, sim ≥ 0.78, top-5) → summary → layout settle
```

**Section diffing.** A note is chunked by heading. Each section has a content hash, and only changed sections are re-embedded. Edge assertions are diffed per section: links that disappeared are retracted, which closes `valid_to` without deleting anything.

**Domain assignment.** A weighted vote between folder rules ("Research/** → Research"), tags, frontmatter `domain:` and embedding similarity to each domain centroid. The top domain becomes the parent. Others with weight ≥ 0.25 become secondary memberships. User pins override all of these.

**Concept formation.** Candidate concepts come from tags, frontmatter, heavily linked notes and keyphrases recurring in ≥ 3 nodes. They are clustered by embedding, so "DMH" and "digital mental health" end up as one Concept with aliases. A concept is promoted only when its support is ≥ 3 nodes, which keeps noise down.

## 4.3 Search engine (concept search)

```
query ─▶ parse (filters: kind: domain: before: after: source: tier:)
      ─▶ concept resolution: does the query match a Concept/Project/Person node (alias or embedding ≥ 0.85)?
      ─▶ candidate generation (parallel):
           • ANN over chunks (k=200) and nodes (k=100)
           • FTS5 BM25 over chunks + titles/aliases (k=200)
      ─▶ Reciprocal Rank Fusion (k=60) → top 100 seed nodes
      ─▶ graph expansion: Personalized PageRank from seeds (+ resolved concept, weight 3×),
           α=0.15, 2-hop, edge weight × type prior (MENTIONS 1.0, RELATED 0.7, PART_OF 0.5 …),
           time filter applied to edges
      ─▶ score = 0.5·fused + 0.35·PPR + 0.15·importance ; optional cross-encoder rerank of top 50
      ─▶ privacy filter (caller's max tier) ─▶ group by kind ─▶ return {groups, subgraph, highlights}
```

The result is a **subgraph plus a ranked list**. The UI lights up the subgraph and the API returns both. "Everything related to Digital Mental Health" therefore surfaces papers, people, repos, datasets and videos *that never mention the phrase* but sit close to it in the graph.

**Context packing** (used by MCP `brain_context` and the proxy):

1. **Identity core** (≤ 300 tokens): confirmed traits, filtered by facets relevant to the task (coding task → coding style, libraries).
2. **Situational** (≤ 15 %): current projects, plus nodes with high momentum in the last 7 days.
3. **Retrieved**: node summaries, then raw chunks selected by MMR (λ = 0.7) until the token budget is reached.
4. Every item carries a citation (`neuron://node/{id}`). The pack is deterministic for a given (query, t, client), so it can be cached.

## 4.4 Identity engine (Identity Memory)

Traits are nodes linked as `Me -HAS_TRAIT-> Trait -EVIDENCED_BY-> evidence`. Detectors are small, versioned and testable.

| Facet | Detector (MVP → later) | Evidence |
|---|---|---|
| Working hours / schedule | Circular histogram of interaction timestamps by weekday; peaks via kernel density | interactions |
| Favourite tools / software | `USED` edge frequency, app focus (later), Obsidian enabled plugins | interactions, `.obsidian/` |
| Favourite libraries | Parse `package.json`, `Cargo.toml`, `pyproject.toml`, imports across repos; weight by recency | repos |
| Coding style | Formatter and linter configs, naming stats, sampled diffs → local-LLM summary | repos |
| Writing style | Stylometry (sentence length, lexical density, formality, emoji, heading habits) → LLM paraphrase | notes, emails sent |
| Preferred UI / colours | Theme settings, CSS variables and Tailwind configs in repos, Obsidian accent colour | configs |
| Research interests | Concepts with sustained importance + momentum | concepts |
| Thinking process | Note structure patterns (outline-first vs freewrite, use of questions and canvases) | notes |
| Decision making | Notes and ADRs with decision language ("decided", "trade-off", pros/cons lists); time from first mention to a `decided` mark | notes |
| Communication style | Reply latency, message length and tone in sent mail and chat (opt-in) | messages |
| Habits | Recurring tasks and journal patterns, via periodicity detection | tasks, journal |

**Confidence lifecycle.** Confidence is a Beta-distributed belief with `α = 1 + Σ supporting weight` and `β = 1 + Σ contradicting weight`, decaying with a 90-day half-life when there is no new evidence.

- A trait surfaces in the Mirror when its mean is ≥ 0.6 and it has ≥ 5 pieces of evidence.
- **Confirmed** pins confidence to 1. **Rejected** suppresses the detector output for that trait. **Edited** becomes the user's statement while evidence keeps attaching.

**Guardrails.**

- Neuron never infers sensitive attributes (health conditions, religion, sexuality, politics, finances) unless the user explicitly enables inference for that domain.
- Traits default to the tier of their evidence.
- Only confirmed or edited traits are exposed to external models by default. Inferred-only traits need the `read:identity:inferred` scope.

## 4.5 Prediction engine

The MVP uses explainable heuristics in Rust. The ML sidecar comes later. Every prediction stores its features and evidence, and records its outcome for calibration.

| Prediction | MVP method | Later |
|---|---|---|
| Current interests | Top concepts by momentum `A_7d/A_90d`, with a minimum support | Hawkes-process intensity |
| Learning trajectory | Weekly centroid of active-concept embeddings; path through concept space; next-step = nearest unvisited concept along the drift direction | Sequence model over concepts |
| Favourite tools | Long-run `USED` frequency × recency | — |
| Frequently forgotten tasks | Tasks open beyond 2× the median completion time; *recreated* tasks (embedding sim ≥ 0.9 to a previously abandoned task) | Survival model |
| Likely next project | Communities of ideas/notes with rising momentum and cohesion that are not yet linked to a Project node; scored against your history of how past projects started | Link prediction (GNN) |
| Likely next search | Variable-order Markov model over search and visit sequences, conditioned on hour and weekday | Small transformer |
| Behavioural changes | Change-point detection on daily feature series (working hours, domain mix, writing volume) | BOCPD *(sidecar)* |

**Calibration.** A prediction resolves as a hit if the predicted node becomes active or is created within its horizon, as a miss if not, or as dismissed by the user. The rolling Brier score per predictor is shown in Settings. Predictors below the skill threshold are hidden automatically.

## 4.6 Timeline service

- **Nightly** (and incrementally after ingest), it recomputes `node_daily_stats` for days whose interactions changed, using the decay recurrence `A(d) = A(d−1)·e^(−1/τ) + Σ wᵢ(d)`. Each day is O(changed nodes).
- `snapshot(t, lod, lenses)` returns binary buffers for the renderer: node ids (dictionary-encoded), exists flags, sizes and glows.
- Milestones are node births with importance in the top 2 % for their kind, plus project starts and ends.

## 4.7 LLM gateway

```rust
#[async_trait]
pub trait LlmProvider: Send + Sync {
    fn id(&self) -> &ProviderId;                        // "anthropic", "ollama", "openai-compat:lmstudio"
    fn models(&self) -> &[ModelInfo];                    // ctx window, tools, vision, json, local: bool, cost
    async fn complete(&self, req: CompletionRequest) -> Result<CompletionStream>;
    async fn embed(&self, _req: EmbedRequest) -> Result<Vec<Vec<f32>>> { Err(Unsupported) }
}

pub struct RoutingPolicy {
    task_defaults: HashMap<TaskKind, ModelRef>,           // summarize → ollama:qwen3-8b, cluster_name → …
    tier_ceiling: HashMap<PrivacyTier, ModelLocality>,    // Private → LocalOnly, Sealed → Never
    budget: MonthlyBudget,                                // cloud spend cap
}
```

**Providers:** Anthropic, OpenAI, Google Gemini, DeepSeek, Ollama (native API), and generic OpenAI-compatible (LM Studio, llama.cpp server, vLLM, Groq, OpenRouter). Keys are stored in the Keychain.

**Enforcement.** Before any request leaves the process, the gateway computes the highest tier among the cited nodes in the prompt. If that tier's ceiling forbids the target model, the request is rerouted to a local model or rejected. This is the single choke point for egress.

**Internal tasks:** summaries, cluster naming, entity adjudication, trait paraphrase, Ask answers, and AI edge extraction (`INSPIRED_BY`, `CONTRADICTS`, opt-in).

## 4.8 Python ML sidecar *(Phase 3, optional)*

- `services/neuron-ml`, managed with `uv` and shipped with python-build-standalone as a Tauri `externalBin`.
- **Protocol:** JSON-RPC 2.0 over stdio. Arrow IPC is used for bulk arrays such as feature matrices.
- **Methods:** `changepoints.detect`, `linkpred.train/score`, `pdf.parse_layout` (Docling), `audio.transcribe` (Whisper), `trajectory.fit`.
- Core starts the sidecar on demand and stops it after 5 minutes idle. Every feature has a Rust fallback or degrades gracefully when Python is absent.

## 4.9 Scheduler and resource policy

| Priority | Jobs | QoS |
|---|---|---|
| P0 interactive | search, context, inspector reads | user-interactive |
| P1 live ingest | single-file changes | user-initiated |
| P2 enrichment | embeddings, RELATED edges, summaries | utility |
| P3 maintenance | PageRank, communities, daily stats, traits, predictions, re-embedding | background |

P2 and P3 pause when on battery below 20 %, under thermal state "serious", or when the user enables Low Power Mode. Retries use exponential backoff, and a job is parked after 5 failures and shown in Sources → Diagnostics.

## 4.10 Sync *(Phase 4)*

The observation log is the unit of replication. Sync is end-to-end encrypted: observations are encrypted with a device-shared key and pushed to a dumb relay (S3-compatible or self-hosted). Each device replays the log, so derived state never syncs and can't conflict. User edits to traits and pins are operations in the log, ordered with hybrid logical clocks, and last-writer-wins per field.
