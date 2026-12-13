# 0 · Product

## Vision

Every AI tool you use starts from zero. Each one keeps a thin, siloed memory of its own conversations with you. Your knowledge is spread across Obsidian, GitHub, browser history, email and a dozen apps, and none of them knows who you are.

Neuron is the **single persistent brain** that all of them plug into. It is owned by you, runs on your machine, and learns from what you do instead of asking you to organize anything.

## Principles

| Principle | What it means in practice |
|---|---|
| **Model the person, not the files** | Files are evidence. The product is a model of your concepts, people, projects, traits and trajectories. |
| **Learn, don't ask** | No manual tagging or filing is required. Structure is inferred, and the user corrects it instead of creating it. |
| **Local-first, user-owned** | Everything works offline. Data lives in one portable directory. Cloud sync is optional, end-to-end encrypted, and arrives later. |
| **Evidence over assertion** | Every inferred trait, edge and prediction links back to the observations behind it. Nothing is a black box. |
| **The source stays the source** | Neuron reads Obsidian and other tools. By default it never edits your files. Write-back is opt-in and goes through a review inbox. |
| **One brain, many models** | Model-agnostic. Neuron is the memory and context layer; models are interchangeable reasoning engines. |
| **Calm technology** | No notification spam. The brain changes quietly, and you see it when you look. |

## What Neuron is not

- **Not a chat app.** You can ask questions from the command bar, but answers appear as a highlighted region of your brain plus a card, not as an endless thread.
- **Not a note editor.** Obsidian (and others) stay the place where you write. Neuron is the layer that understands what you wrote.
- **Not a surveillance tool.** It observes only what you connect, shows you everything it has inferred, and forgets on command.

## Primary user (v1)

A knowledge worker who already keeps an Obsidian vault and uses two or more AI assistants daily, typically a researcher, engineer or founder. Their pain points:

1. They re-explain themselves to every AI.
2. They can't see how their knowledge connects across tools.
3. They lose track of threads: forgotten tasks, half-started projects, ideas they keep rediscovering.

## Core experiences

| Moment | Experience |
|---|---|
| **First launch ("brain birth")** | Pick a vault. Over about 60 seconds the map grows from a single *Me* node into domains, then clusters, then notes, animated as the parser works. This is the moment that sells the product. |
| **Daily glance** | Open the app and the map shows today's activity glow. Rising interests pulse softly. |
| **Find** | Press ⌘K and type "digital mental health". The map flies to that region. Papers, people, repos, PDFs and ideas light up, grouped by type. |
| **Time travel** | Drag the timeline back to January 2025 and the brain shrinks to what you knew then. Drag past *Now* and ghost nodes appear for predicted projects and interests. |
| **Mirror** | See yourself as the AI sees you ("Deep work 22:00–01:00", "Prefers Tailwind + Radix", "Writes in short declarative sentences"). Confirm, correct or delete each trait. |
| **Use it from any AI** | In Claude, ask "what was I working on last week?" Claude calls Neuron over MCP and answers with citations to your notes. |

## UX tenets (what "Apple-level" means here)

1. **Direct manipulation.** The map is the interface. You can hover, focus, drag and pin anything.
2. **One primary surface.** There are three panels at most: the map, a slide-over inspector, and the timeline dock. Everything else is a mode of the map.
3. **Motion explains change.** New nodes are born from their parent. Merged nodes fuse together. Deleted nodes fade to ghosts. Nothing teleports.
4. **Keyboard-complete.** Every action is reachable from ⌘K.
5. **Quiet by default.** Labels are culled aggressively, edges appear only above a weight threshold, and animation runs only when something changes.
6. **Respect the OS.** Native traffic lights, vibrancy, SF Pro, system accent colour, and Reduce Motion and Reduce Transparency honoured.

## Success metrics

| Metric | Target (MVP) |
|---|---|
| Time from vault pick to first meaningful map | < 90 s for 2k notes |
| Save in Obsidian → visible in graph | p95 < 1 s |
| Map frame rate on Apple M1, 20k visible nodes | ≥ 60 fps while panning |
| Weekly active MCP queries per user | ≥ 20 (proves "one brain, many models") |
| Trait acceptance rate in the Mirror | ≥ 70 % confirmed or edited, not rejected |
| Prediction calibration (Brier score) | Tracked from day one, shown in Settings |

## Key risks (detail in [Roadmap](07-roadmap.md#risks))

The scope is enormous. The cure is a ruthless MVP: Obsidian, the map, concept search and MCP. The second-largest risk is **creepiness**: inferences must feel like a mirror, not a dossier. Evidence, a veto on every inference, and privacy tiers are features, not compliance work.
