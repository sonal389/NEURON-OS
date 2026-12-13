<div align="center">

# NeuroOS

**Your second brain as a living map.**<br>
Make dots and domains, connect them, drop files on them, and ask an AI that knows what is in there.

Windows · macOS · Linux · runs on your own computer · works without an account

<a href="media/tour.mp4"><img src="media/tour-video.jpg" alt="Play the tour: the NeuroOS map with You in the middle, seven glowing domains around it, and the chat on the right." width="100%"></a>

▶ [Watch the tour](media/tour.mp4) (33 seconds)

[Start](#start) · [What it does](#what-it-does) · [Commands](#commands) · [AI models](#ai-models) · [ChatGPT and MCP](#chatgpt-claude-and-codex-mcp) · [Privacy](#what-leaves-your-computer)

</div>

> The pictures on this page show an example brain. Yours starts empty.

## The way in

<a href="media/intro.mp4"><img src="media/intro.webp" alt="The opening: one neuron fires, a network grows, it becomes a brain, and the brain lands in the middle of your map." width="100%"></a>

One neuron fires, a network grows, it becomes a brain, and the brain lands in your map. You can skip it, or turn it off in Settings. ▶ [Watch it as a video](media/intro.mp4)

Then Neuron 2.8 Aatvan shows every feature by itself, one by one, in live 3D, and opens your workspace. You can see it again from Settings.

## Start

**On Windows:** download [`Install NeuroOS.bat`](https://github.com/sonal389/NEURON-OS/raw/main/Install%20NeuroOS.bat) and double-click it. It gets the whole project, builds `NeuroOS.exe` on that computer, and puts the app on the desktop and in the Start menu. Nothing has to be installed first. If Windows says it protected your PC, choose *More info*, then *Run anyway*. Close the NeuroOS window to stop it. To remove it, use *Installed apps* in Windows Settings. Your brain stays.

**From the source, on any computer:**

You need [Node.js](https://nodejs.org) 18 or newer. [Python](https://www.python.org/downloads/) 3.9 or newer is needed for reading files, search, music, pictures and the full terminal. There is nothing to install from npm or pip.

```bash
git clone https://github.com/sonal389/NEURON-OS.git
cd NEURON-OS
node start.mjs
```

NeuroOS opens in its own window at `http://127.0.0.1:5757`. Keep the terminal open while you use it.

<details>
<summary><b>The full Mac app</b></summary>

```bash
xcode-select --install   # once, if you don't have Apple's free command line tools
mac/build.sh
```

This puts **NeuroOS** in your Applications folder. It adds search by meaning and reading the words in pictures and scanned PDFs. Run it again if you move this folder.

</details>

<details>
<summary><b>Make the downloads for other computers</b></summary>

`./pack.sh` makes both in `dist/`. They never contain your brain, your files or your keys.

- **NeuroOS-Windows.zip:** `NeuroOS.exe` and a short guide. `node windows/build.mjs` makes only the `.exe`, on any computer. It keeps your brain in `%LOCALAPPDATA%\NeuroOS`, or beside itself when there is a folder named `database` next to it.
- **NeuroOS-Mac-Linux.zip:** open `Start NeuroOS.command` on a Mac, or run `bash start-neuroos.sh` on Linux.

The `.exe` was built and checked on a Mac. Neither it nor the installer has been run on a real Windows computer yet.

</details>

## What it does

### A map of everything you keep

<img src="media/map.jpg" alt="The whole map: seven domains around You, with dots connected across them." width="100%">

**Domains** are the big topics. **Dots** are the notes, ideas, tasks, people and files inside them. The colour says which domain a dot belongs to, and the shape says what it is. Drag a dot to move it, hold it over another to connect them, and press undo if you change your mind. Click a domain to look inside:

<img src="media/details.jpg" alt="The Research domain selected, with a card showing its dots, links and what is new this week." width="100%">

### A Task Manager of its own

Choose **Task Manager** in the sidebar, and **Workspace** to come back. Type a task such as `open shop at 3:00 pm`, then mark it done or do it later. It shows one thing at a time: a chart with a dot for every task, or three 3D folders with your tasks in order. Switch at the top, or in Settings.

### Light, dark and stalk mode

Choose light or dark in Settings. In stalk mode (the eye above the map) your dots hide until your mouse is over their domain.

### A chat that knows your map

<table>
<tr>
<td width="50%"><img src="media/chat.jpg" alt="A question about sleep, answered with links to the dots it used."></td>
<td width="50%"><img src="media/commands.jpg" alt="The command menu that opens when you type a slash."></td>
</tr>
<tr>
<td>Ask anything. Answers link to the dots they used, and you can see each step it took.</td>
<td>Type <code>/</code> to change your brain without an AI. It takes a moment and can be undone.</td>
</tr>
</table>

### A real terminal

<a href="media/terminal.mp4"><img src="media/terminal-video.jpg" alt="Play the video: the Terminal tab running node, npm init, npm install and npx." width="100%"></a>

Your own shell, with `npm`, `git`, `vim`, colours, tabs and links you can click. It is a sealed page of its own: only your keyboard can type into it. The AI, connected assistants and the rest of the app cannot.

On Windows, commands such as `npm` work, but full-screen programs such as `vim` do not.

### And also

- **Files:** drop a PDF, Word, Excel, PowerPoint or text file on the map. It is read, filed under a domain and turned into connected dots.
- **Lists:** paste a list with headings and write `add these dots`. Headings become domains, lines become dots.
- **Pictures:** `/image a fox in the snow` uses FLUX.3.
- **Music:** free full songs from Audius, and your own Spotify app.
- **Your own scripts:** put a `.py` or `.sh` file in `scripts/` and it appears in the Create tab.

## Commands

Several can go in one line, and each line is one undo step.

| Type this | What happens |
| --- | --- |
| `/make a plan to open a bakery` | The AI first works out what you need, then makes the domains, dots and links |
| `/make Morning run in Health` | Makes exactly that dot. Use commas for several |
| `/domain Space` | Makes a domain |
| `/connect Morning run to Health` | Connects two dots or domains. A dot without a domain moves into it |
| `/rename Space to Astronomy` | Gives it a new name |
| `/delete Morning run` | Deletes it. Undo brings it back |
| `/find sleep` | Shows it on the map |
| `/tidy` | Puts everything back in order |
| `/image …` `/play …` `/remember …` | Makes a picture, plays a song, keeps a fact about you |

```text
/domain Space /make Saturn, Jupiter /connect Saturn to Jupiter
```

Plain words work too: *make a dot called Guitar in Health*. The AI can also make these changes when you ask it to.

## AI models

NeuroOS answers right away through **Free AI**, with no key. To add another, open **AI Models** and paste a key. It is tried first, and saved only if it works.

<p align="center"><img src="media/models.jpg" alt="The AI Models page: Free AI is ready, and Groq, Ollama Cloud and others can be added with a key." width="520"></p>

| Provider | What you need |
| --- | --- |
| **Free AI** | Nothing. One answer every 45 seconds |
| **Groq** | Free account. About 1,000 GPT-OSS answers a day |
| **Ollama Cloud** | Free account, light use |
| **Gemini** | Google key, with a free tier |
| **Mistral** | Free plan for trying things out, asks for a phone number |
| **NVIDIA** | Nemotron, Kimi, GLM and more, free for trying things out |
| **Cohere** | Free trial key, not for business use |
| **Hugging Face** | About 100 open models, with a very small free amount |
| **Cerebras, SambaNova** | Fast open models. May ask for a card |
| **Claude, OpenAI, DeepSeek** | A paid key |
| **OpenRouter, Qwen, GLM and others** | Their own key |
| **Ollama, LM Studio** | Nothing. They run on your computer |

Any OpenAI-compatible address works too. Free limits change, so check with the provider. Keys stay in the `.env` file on your computer.

## ChatGPT, Claude and Codex (MCP)

Say *"add this to Health in my brain"* in another assistant, and the dot appears on your map.

**Claude Code**

```bash
claude mcp add --transport http neuroos http://127.0.0.1:5757/mcp
```

**Codex**

```bash
codex mcp add neuroos --url http://127.0.0.1:5757/mcp
```

**ChatGPT** cannot reach your computer directly, so it needs OpenAI's [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels). The steps are in the app under **Plugins**:

<p align="center"><img src="media/plugins.jpg" alt="The Plugins page with the steps to connect ChatGPT." width="520"></p>

Assistants can make domains, dots and projects, connect them, rename them, add to notes, and read names and notes. They **cannot** delete anything or read inside your files.

The skill in [`skills/neuroos`](skills/neuroos/SKILL.md) teaches an assistant when to use which tool.

## What leaves your computer

Your brain is saved in `database/`. Files you add are not copied: NeuroOS opens them from where they are and keeps only their text for search, in `uploads/`. Pasted pictures and files you edit in the app are kept there too. Back up both folders, and don't delete the originals. NeuroOS only listens on your own computer. These things do go out:

| What | Where it goes |
| --- | --- |
| Your question, matching dots and the text of files you ask about | The AI provider you chose. Free AI is a public service run by Pollinations, so keep private documents away from it |
| Picture descriptions | Hugging Face, then Pollinations |
| Song searches | Audius, Apple and Wikidata |
| What you say to the microphone | Google, when you use Chrome. The Mac app uses Apple's speech recognition |

## How it fits together

```mermaid
flowchart LR
  subgraph computer["Your computer"]
    ui["Window<br/>ui/"] <--> server["Local server<br/>server.mjs"]
    server <--> py["Files, search, music, pictures<br/>py/service.py"]
    server <--> data[("Your brain and files<br/>database/ · uploads/")]
    term["Terminal, sealed off<br/>terminal.mjs"] <--> shell["Your shell"]
    mcp["MCP server<br/>mcp.mjs"] <--> server
  end
  server <--> ai["AI provider<br/>you choose"]
  assistants["ChatGPT · Claude · Codex"] <--> mcp
```

| Folder or file | What is in it |
| --- | --- |
| `ui/` | The window: plain HTML, CSS and JavaScript, no build step |
| `server.mjs` | AI providers, uploads and saving |
| `mcp.mjs` | The tools other assistants can use |
| `terminal.mjs`, `py/term.py` | The terminal |
| `py/` | Reading files, search, memory, music, pictures |
| `mac/` | The Swift app and its helper |
| `windows/` | What makes `NeuroOS.exe` |
| `portable/`, `pack.sh` | Start files and downloads for other computers |
| `media/` | The pictures and videos on this page |
| `docs/` | Early design notes |

## If something goes wrong

- **It does not open:** go to `http://127.0.0.1:5757` in your browser.
- **The port is taken:** change `PORT` in `.env`.
- **Files are not read:** check that `python3 --version` shows 3.9 or newer.
- **The answer takes long:** Free AI answers once every 45 seconds. A free Groq key is much faster.
