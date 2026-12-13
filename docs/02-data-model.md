# 2 · Data model

## 2.1 Concepts

| Concept | What it is |
|---|---|
| **Source** | A connected origin: an Obsidian vault, a folder, a GitHub account. |
| **Observation** | An immutable record that something happened in a source ("Note X saved with content Y at time T"). The append-only log. |
| **Node** | A thing in your brain: a note, concept, person, project, trait. Has current state + version history. |
| **Edge** | A weighted, typed, time-bounded relationship between two nodes, reinforced by evidence. |
| **Interaction** | A lightweight activity signal (view, edit, mention, visit, commit) that drives activity, importance and the timeline. |
| **Chunk** | A text span of a node, embedded for semantic search. |
| **Trait** | An identity-memory node ("Prefers Rust for systems work") with evidence. |
| **Prediction** | A forward-looking, scored hypothesis with an explanation and a horizon. |

## 2.2 Node kinds

The map colours below are the defaults. All of them live in the design tokens.

| Kind | Example | Colour | Notes |
|---|---|---|---|
| `me` | You | `#F5F5F7` pearl, pulsing core | Exactly one. The center of the map. |
| `domain` | Research, Programming, Health… | per domain (see 3.1) | Large anchor nodes. Seeded defaults, user-editable. A node can belong to several domains, with weights. |
| `note` | an Obsidian file | `#5B8CFF` blue | |
| `section` | a heading in a note | `#8FB0FF` light blue | `PART_OF` its note or parent section |
| `concept` | "Digital Mental Health" | `#A78BFA` violet | Inferred or from tags/frontmatter. The backbone of concept search. |
| `person` | Jane Doe | `#FBBF24` amber | |
| `organization` | Anthropic, a university | `#FB923C` orange | |
| `project` | Neuron | `#34D399` green | |
| `task` / `goal` | `- [ ] email Jane` | `#A3E635` lime | Open tasks glow and completed ones dim |
| `event` | calendar event, meeting | `#2DD4BF` teal | |
| `journal` | daily note | `#FB7185` rose | Timeline anchors |
| `document` | paper, PDF, web page, video | `#22D3EE` cyan | |
| `repository` | git repo | `#818CF8` indigo | |
| `asset` | image, audio, attachment | `#94A3B8` slate | |
| `device` | MacBook, iPhone | `#64748B` slate-dark | |
| `idea` | canvas card, fleeting idea | `#F472B6` pink | |
| `tag` | `#ml/nlp` | `#71717A` zinc (hidden by default) | Becomes a Category. Hierarchical. |
| `trait` | "Deep work 22:00–01:00" | `#E9C46A` gold | Identity memory |
| `prediction` | "Likely next project: …" | ghost (dashed outline, 40 % alpha) | Shown only in the future zone of the timeline |
| `placeholder` | an unresolved `[[link]]` | ghost | As in Obsidian |

## 2.3 Edge types

| Type | Direction | Typical origin | Weight meaning |
|---|---|---|---|
| `KNOWS` | person ↔ person, me → person | email/chat/calendar co-occurrence, frontmatter | interaction frequency |
| `DEPENDS_ON` | task/project → task/project/tool | tasks under a project, package manifests | strength of dependency |
| `INSPIRED_BY` | idea/project → document/person/note | explicit property, AI extraction | |
| `CONTRADICTS` | note/claim ↔ note/claim | AI extraction (opt-in), user | |
| `CREATED` | me/person → anything | authorship, commits, file creation | |
| `USED` | me/project → tool/library/asset/device | manifests, embeds, app usage | usage frequency |
| `MENTIONS` | note/section → anything | wikilinks, entity extraction | link count + reciprocity |
| `RELATED` | any ↔ any | semantic similarity, canvas edges, co-occurrence | similarity |
| `PART_OF` | section → note, note → folder, node → domain | structure | 1.0 (structural) |
| `TAGGED_AS` | node → tag | tags | 1.0 |
| `OCCURRED_ON` | node → journal/day | daily notes, timestamps | |
| `HAS_TRAIT` / `EVIDENCED_BY` | me → trait / trait → node | identity engine | evidence strength |
| `PREDICTS` | prediction → node | prediction engine | prediction score |

Every edge carries `weight ∈ [0,1]`, `confidence ∈ [0,1]`, `origin ∈ {explicit, inferred, ai, user}`, `evidence_count`, `valid_from`, `valid_to` and `last_reinforced_at`.

## 2.4 Scores

Let *t* be the evaluation time (now, or the timeline cursor) and *eᵢ* the node's interactions, with kind weights *wᵢ* (edit 1.0, create 1.5, view 0.3, mention-by-other 0.6, visit 0.2, commit 1.0).

| Score | Formula | Meaning |
|---|---|---|
| **Activity** | `A_τ(t) = Σ wᵢ · exp(-(t − tᵢ)/τ)`, τ = 14 d, squashed `1 − exp(−A)` | What's hot now. Drives glow. |
| **Importance** | `0.45·PR + 0.25·A_180d + 0.15·goal_link + 0.15·pinned`, normalized per domain | Structural + long-term weight. Drives node size. PR = weighted PageRank. |
| **Confidence** | noisy-OR over independent evidence: `1 − Π(1 − cⱼ·rⱼ)` (cⱼ = extractor confidence, rⱼ = source reliability) | How sure Neuron is that this node or edge is real. Explicit = 1.0. |
| **Momentum** | `A_7d / (A_90d + ε)` | Rising vs fading interest. Feeds predictions. |
| **Prediction** | `P(node active in next 14 d)` from the predictor | Shown as a dashed halo |
| **Memory count** | number of observations + chunks backing the node | |
| **Edge weight** | `σ(α·log(1+evidence) + β·reciprocity + γ·similarity − δ·staleness)` | Reinforced by evidence, decays with no reinforcement (half-life 180 d) unless explicit |

## 2.5 SQLite schema (system of record)

All timestamps are Unix ms (UTC). IDs are ULIDs (time-sortable). JSON columns are validated at the Rust boundary.

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- ───────────────────────── Sources & log ─────────────────────────
CREATE TABLE sources (
  id            TEXT PRIMARY KEY,               -- 'obsidian:main'
  connector     TEXT NOT NULL,                  -- 'obsidian'
  plugin_id     TEXT,                           -- for WASM/sidecar connectors
  display_name  TEXT NOT NULL,
  config_json   TEXT NOT NULL DEFAULT '{}',
  privacy_tier  INTEGER NOT NULL DEFAULT 1,
  reliability   REAL NOT NULL DEFAULT 1.0,      -- rⱼ in confidence formula
  status        TEXT NOT NULL DEFAULT 'active', -- active|paused|error|removed
  cursor        TEXT,                           -- connector checkpoint
  created_at    INTEGER NOT NULL,
  last_sync_at  INTEGER
);

CREATE TABLE observations (
  id            TEXT PRIMARY KEY,               -- ULID
  source_id     TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  external_id   TEXT NOT NULL,                  -- path, message-id, url, sha…
  kind          TEXT NOT NULL,                  -- doc.upsert|doc.delete|doc.rename|visit|commit|event|message|app.focus…
  occurred_at   INTEGER NOT NULL,               -- valid time (when it happened in your life)
  observed_at   INTEGER NOT NULL,               -- system time (when Neuron saw it)
  content_hash  TEXT,                           -- blake3(payload) for dedupe
  payload       BLOB NOT NULL,                  -- zstd(JSON), schema per kind in packages/protocol
  privacy_tier  INTEGER NOT NULL,
  processed_at  INTEGER,                        -- NULL = pending ingest
  extractor_ver TEXT                            -- which pipeline version processed it
);
CREATE INDEX obs_by_ext      ON observations(source_id, external_id, occurred_at);
CREATE INDEX obs_pending     ON observations(observed_at) WHERE processed_at IS NULL;
CREATE INDEX obs_by_time     ON observations(occurred_at);
CREATE UNIQUE INDEX obs_dedupe ON observations(source_id, external_id, content_hash);

-- ───────────────────────── Graph: nodes ─────────────────────────
CREATE TABLE nodes (
  id               TEXT PRIMARY KEY,
  kind             TEXT NOT NULL,
  title            TEXT NOT NULL,
  description      TEXT,
  properties_json  TEXT NOT NULL DEFAULT '{}',
  ai_summary       TEXT,
  ai_summary_model TEXT,
  ai_summary_at    INTEGER,
  importance       REAL NOT NULL DEFAULT 0,
  confidence       REAL NOT NULL DEFAULT 1,
  activity         REAL NOT NULL DEFAULT 0,
  momentum         REAL NOT NULL DEFAULT 0,
  prediction_score REAL,
  memory_count     INTEGER NOT NULL DEFAULT 0,
  privacy_tier     INTEGER NOT NULL DEFAULT 1,
  origin           TEXT NOT NULL,               -- source|inferred|ai|user
  status           TEXT NOT NULL DEFAULT 'active', -- active|archived|deleted|placeholder|merged
  merged_into      TEXT REFERENCES nodes(id),
  valid_from       INTEGER NOT NULL,            -- first evidence in your life
  valid_to         INTEGER,                     -- deleted / ended (NULL = still true)
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  version          INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX nodes_kind   ON nodes(kind, status);
CREATE INDEX nodes_valid  ON nodes(valid_from, valid_to);

CREATE TABLE node_versions (                    -- version history (bitemporal)
  node_id        TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  version        INTEGER NOT NULL,
  valid_from     INTEGER NOT NULL,
  valid_to       INTEGER,
  recorded_at    INTEGER NOT NULL,
  title          TEXT NOT NULL,
  description    TEXT,
  properties_json TEXT NOT NULL,
  content_hash   TEXT,
  change_kind    TEXT NOT NULL,                 -- created|edited|renamed|merged|deleted|restored
  observation_id TEXT REFERENCES observations(id),
  PRIMARY KEY (node_id, version)
);

CREATE TABLE node_sources (                     -- identity mapping: node ⇄ things in sources
  node_id     TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  source_id   TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,                    -- 'Projects/Neuron.md'
  anchor      TEXT NOT NULL DEFAULT '',         -- '#Architecture' or '^blockid' for sections/blocks
  PRIMARY KEY (source_id, external_id, anchor)
);
CREATE INDEX node_sources_node ON node_sources(node_id);

CREATE TABLE aliases (                          -- entity resolution
  node_id    TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  alias      TEXT NOT NULL,
  normalized TEXT NOT NULL,                     -- casefold + unicode NFKC + trimmed
  origin     TEXT NOT NULL,
  PRIMARY KEY (normalized, node_id)
);

CREATE TABLE node_domains (
  node_id   TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  domain_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  weight    REAL NOT NULL,
  origin    TEXT NOT NULL,                      -- folder|tag|embedding|user
  PRIMARY KEY (node_id, domain_id)
);

-- ───────────────────────── Graph: edges ─────────────────────────
CREATE TABLE edges (
  id                 TEXT PRIMARY KEY,
  src                TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  dst                TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  type               TEXT NOT NULL,
  weight             REAL NOT NULL,
  confidence         REAL NOT NULL,
  origin             TEXT NOT NULL,             -- explicit|inferred|ai|user
  evidence_count     INTEGER NOT NULL DEFAULT 1,
  properties_json    TEXT NOT NULL DEFAULT '{}',-- label, alias, embed flag…
  privacy_tier       INTEGER NOT NULL DEFAULT 1,
  valid_from         INTEGER NOT NULL,
  valid_to           INTEGER,
  last_reinforced_at INTEGER NOT NULL,
  UNIQUE (src, dst, type)
);
CREATE INDEX edges_dst ON edges(dst, type);

CREATE TABLE edge_evidence (
  edge_id        TEXT NOT NULL REFERENCES edges(id) ON DELETE CASCADE,
  observation_id TEXT NOT NULL REFERENCES observations(id) ON DELETE CASCADE,
  delta          REAL NOT NULL,                 -- contribution (+/-)
  at             INTEGER NOT NULL,
  PRIMARY KEY (edge_id, observation_id)
);

-- ───────────────────────── Activity & timeline ─────────────────────────
CREATE TABLE interactions (
  id             INTEGER PRIMARY KEY,
  node_id        TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL,                 -- create|edit|view|mention|visit|commit|search_click|complete
  at             INTEGER NOT NULL,
  weight         REAL NOT NULL,
  observation_id TEXT REFERENCES observations(id) ON DELETE CASCADE
);
CREATE INDEX interactions_node_time ON interactions(node_id, at);
CREATE INDEX interactions_time      ON interactions(at);

CREATE TABLE node_daily_stats (                 -- precomputed for 30+ fps timeline scrubbing
  day        INTEGER NOT NULL,                  -- days since epoch (local tz)
  node_id    TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  exists_    INTEGER NOT NULL,                  -- node valid on this day
  activity   REAL NOT NULL,
  importance REAL NOT NULL,
  PRIMARY KEY (day, node_id)
) WITHOUT ROWID;

-- ───────────────────────── Content & search ─────────────────────────
CREATE TABLE chunks (
  id           TEXT PRIMARY KEY,
  node_id      TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  ord          INTEGER NOT NULL,
  text         TEXT NOT NULL,
  token_count  INTEGER NOT NULL,
  content_hash TEXT NOT NULL,                   -- unchanged hash ⇒ skip re-embedding
  embedded_with TEXT                            -- model_id; NULL = pending
);
CREATE INDEX chunks_node ON chunks(node_id, ord);

CREATE VIRTUAL TABLE chunks_fts USING fts5(text, content='chunks', content_rowid='rowid', tokenize='porter unicode61');
CREATE VIRTUAL TABLE nodes_fts  USING fts5(title, description, aliases, content='', tokenize='unicode61');

CREATE TABLE assets (
  node_id      TEXT PRIMARY KEY REFERENCES nodes(id) ON DELETE CASCADE,
  blob_hash    TEXT,                            -- content-addressed in blobs/ (only if copied)
  path         TEXT,                            -- original location
  mime         TEXT NOT NULL,
  bytes        INTEGER,
  extract_state TEXT NOT NULL DEFAULT 'pending' -- pending|done|failed|skipped
);

-- ───────────────────────── Structure & layout ─────────────────────────
CREATE TABLE communities (                      -- Leiden clusters per LOD level
  id        TEXT PRIMARY KEY,
  level     INTEGER NOT NULL,                   -- 1 = constellation, 2 = sub-cluster
  parent_id TEXT REFERENCES communities(id),
  domain_id TEXT REFERENCES nodes(id),
  label     TEXT,                               -- LLM-named, cached
  x REAL, y REAL, radius REAL
);
CREATE TABLE node_layout (
  node_id      TEXT PRIMARY KEY REFERENCES nodes(id) ON DELETE CASCADE,
  community_id TEXT REFERENCES communities(id),
  x REAL NOT NULL, y REAL NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

-- ───────────────────────── Identity memory ─────────────────────────
CREATE TABLE traits (
  node_id           TEXT PRIMARY KEY REFERENCES nodes(id) ON DELETE CASCADE,  -- kind='trait'
  facet             TEXT NOT NULL,   -- writing_style|coding_style|tool_pref|library_pref|schedule|
                                     -- decision_style|thinking_process|interest|aesthetic|habit|
                                     -- communication|ui_pref|software_pref
  statement         TEXT NOT NULL,   -- human-readable claim
  value_json        TEXT NOT NULL,   -- structured: {"start":"22:00","end":"01:00"}
  status            TEXT NOT NULL DEFAULT 'inferred',  -- inferred|confirmed|edited|rejected|sealed
  detector          TEXT NOT NULL,   -- which detector produced it (+version)
  first_inferred_at INTEGER NOT NULL,
  last_evidence_at  INTEGER NOT NULL
);
CREATE TABLE trait_evidence (
  trait_id       TEXT NOT NULL REFERENCES traits(node_id) ON DELETE CASCADE,
  node_id        TEXT REFERENCES nodes(id) ON DELETE CASCADE,
  observation_id TEXT REFERENCES observations(id) ON DELETE CASCADE,
  polarity       INTEGER NOT NULL,   -- +1 supports / -1 contradicts
  weight         REAL NOT NULL,
  note           TEXT
);

-- ───────────────────────── Predictions ─────────────────────────
CREATE TABLE predictions (
  id               TEXT PRIMARY KEY,
  kind             TEXT NOT NULL,    -- next_project|next_search|forgotten_task|favorite_tool|
                                     -- current_interest|trajectory|behavior_change
  subject_node_id  TEXT REFERENCES nodes(id) ON DELETE CASCADE,
  payload_json     TEXT NOT NULL,
  score            REAL NOT NULL,
  horizon_start    INTEGER NOT NULL,
  horizon_end      INTEGER NOT NULL,
  explanation_json TEXT NOT NULL,    -- features + evidence node ids
  model            TEXT NOT NULL,
  created_at       INTEGER NOT NULL,
  resolved_at      INTEGER,
  outcome          TEXT              -- hit|miss|dismissed  → calibration
);

-- ───────────────────────── API, inbox, ops ─────────────────────────
CREATE TABLE api_clients (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,         -- 'Claude Desktop'
  token_hash    TEXT NOT NULL,         -- argon2id
  scopes        TEXT NOT NULL,         -- JSON array
  max_tier      INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL,
  last_used_at  INTEGER,
  revoked_at    INTEGER
);
CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY,
  client_id   TEXT REFERENCES api_clients(id),
  action      TEXT NOT NULL,           -- search|context|get_node|propose…
  request     TEXT,                    -- redacted summary
  node_ids    TEXT,                    -- JSON array returned
  tokens_out  INTEGER,
  at          INTEGER NOT NULL
);
CREATE TABLE inbox_items (             -- AI-proposed memories/links/traits awaiting review
  id          TEXT PRIMARY KEY,
  client_id   TEXT REFERENCES api_clients(id),
  kind        TEXT NOT NULL,           -- memory|link|trait|correction|writeback
  payload_json TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending',
  created_at  INTEGER NOT NULL,
  decided_at  INTEGER
);
CREATE TABLE jobs (
  id         INTEGER PRIMARY KEY,
  kind       TEXT NOT NULL,
  payload    TEXT NOT NULL,
  priority   INTEGER NOT NULL DEFAULT 5,
  state      TEXT NOT NULL DEFAULT 'queued',  -- queued|running|done|failed
  attempts   INTEGER NOT NULL DEFAULT 0,
  run_after  INTEGER NOT NULL,
  last_error TEXT
);
CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
```

## 2.6 Graph schema (Cypher, for the Kuzu `GraphStore` impl)

The in-memory `petgraph` impl mirrors the same shape: one node table plus one relationship table per edge type, so type-filtered traversals stay fast.

```cypher
CREATE NODE TABLE Node(
  id STRING, kind STRING, title STRING,
  importance DOUBLE, activity DOUBLE, momentum DOUBLE, confidence DOUBLE,
  privacy INT8, valid_from TIMESTAMP, valid_to TIMESTAMP,
  PRIMARY KEY (id));

CREATE REL TABLE MENTIONS   (FROM Node TO Node, weight DOUBLE, confidence DOUBLE, origin STRING, valid_from TIMESTAMP, valid_to TIMESTAMP);
CREATE REL TABLE RELATED    (FROM Node TO Node, weight DOUBLE, confidence DOUBLE, origin STRING, valid_from TIMESTAMP, valid_to TIMESTAMP);
CREATE REL TABLE DEPENDS_ON (FROM Node TO Node, weight DOUBLE, confidence DOUBLE, origin STRING, valid_from TIMESTAMP, valid_to TIMESTAMP);
-- … KNOWS, INSPIRED_BY, CONTRADICTS, CREATED, USED, PART_OF, TAGGED_AS, OCCURRED_ON,
--   HAS_TRAIT, EVIDENCED_BY, PREDICTS (same columns)
```

Example queries:

```cypher
// Brain as of 2025-01-31: notes in the Research domain and what they mention
MATCH (d:Node {kind:'domain', title:'Research'})<-[:PART_OF]-(n:Node)-[m:MENTIONS]->(x:Node)
WHERE n.valid_from <= timestamp('2025-01-31') AND (n.valid_to IS NULL OR n.valid_to > timestamp('2025-01-31'))
RETURN n, m, x;

// People connected to a concept within 2 hops, strongest first
MATCH p = (c:Node {kind:'concept', title:'Digital Mental Health'})-[*1..2]-(person:Node {kind:'person'})
RETURN person.title, max(reduce(w = 1.0, r IN relationships(p) | w * r.weight)) AS strength
ORDER BY strength DESC LIMIT 20;
```

## 2.7 Vector collections (LanceDB)

| Table | Row | Vector | Filter columns |
|---|---|---|---|
| `chunks__{model_id}` | one per chunk | 256-d (Matryoshka-truncated nomic v1.5) for ANN; full 768-d kept for rerank | `node_id, kind, domain_ids, privacy_tier, valid_from, valid_to` |
| `nodes__{model_id}` | one per node (embedding of title + summary + top chunks, mean-pooled) | 256-d | same |
| `traits__{model_id}` | one per trait statement | 256-d | `facet, status` |

When the model changes, a new table is built in the background and swapped in atomically.

## 2.8 Temporal model

- **Bitemporal.** `occurred_at` / `valid_from` / `valid_to` record when something was true in your life. `observed_at` / `recorded_at` record when Neuron learned it. The timeline slider queries **valid time**.
- **Backdating.** When a 5-year-old vault is imported, notes get `valid_from` from (in priority order) frontmatter `created`/`date`, the daily-note date, the vault's git history, then file birthtime. The timeline is meaningful on day one.
- **Snapshot at t:** `nodes WHERE valid_from ≤ t AND (valid_to IS NULL OR valid_to > t)`, sized and glowing from `node_daily_stats(day(t))`. Edges are filtered the same way.
- **Future (t > now):** current graph + `predictions WHERE horizon_start ≤ t`, rendered as ghosts.
- **Version history:** `node_versions` stores one row per material change. The inspector shows a diff between any two versions and the observation that caused each one.
