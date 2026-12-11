# BiliSub — Subtitle Translator for Bilibili (Brave / Chromium)

A free and *open source* **Manifest V3** extension for **Brave** (and other Chromium browsers such as Chrome, Edge, Vivaldi and Opera) that translates subtitles in real time on **`bilibili.com`** and **`bilibili.tv`** into **Portuguese (Brazil)**, **English**, **Spanish** and other languages.

> Independent project, not affiliated with Bilibili Inc.

---

## Main Features

- **3 subtitle modes in the same player**:
  1. **CC / AI (Automatic)**: captures official and AI-generated (`ai-zh`) subtitles from `bilibili.com` and `bilibili.tv` through a *Network Hook*, with a fallback using **WBI** signing and an observer for native subtitles in the DOM.
  2. **Read Screen (Hardsub)**: for Chinese videos with subtitles burned into the picture (no CC track). Detects pixel changes in the bottom strip of the video and reads/translates them using **free Local OCR in the browser (Tesseract.js WASM)**, **Gemini Vision** or **OpenAI / Ollama Vision**.
  3. **Live Audio (`tabCapture`)**: captures the tab's audio in 16kHz WAV chunks (with silence detection, while keeping the video's normal sound) and transcribes/translates it via **Gemini Audio** or **OpenAI / local Whisper**.
- **Hybrid translation engine**:
  - **Free Google Translate** (default, no API key, with batching and a local IndexedDB cache).
  - **Google Gemini API** (structured JSON output + custom glossary).
  - **OpenAI / Compatible** (supports OpenAI, DeepSeek, Groq and **local Ollama** at `http://localhost:11434/v1`).
  - **DeepL API** (automatically detects Free `:fx` and Pro keys).
- **Overlay isolated in Shadow DOM**: dual or single subtitles, font/colour/opacity customisation, vertical dragging over the player, *fullscreen* support, optional hiding of the native subtitles, and export to **`.srt`** and **`.vtt`**.
- **Compatible with Brave Shields**: every external request goes through the *Background Service Worker*.

> The extension's interface is currently in Portuguese. The original button names are shown below in `code`, with their meaning in English.

---

## Installing in Brave (or Chrome/Edge)

### Option 1 — Download a ready build from Releases (easiest)
1. Go to the **[Releases](../../releases)** tab of this repository and download `bilibili-subtitle-translator-v1.1.0.zip`.
2. Unzip the `.zip` into a permanent folder on your computer.
3. In Brave, open **`brave://extensions`**.
4. Turn on **Developer mode** (top right corner).
5. Click **Load unpacked** and select the unzipped folder.

### Option 2 — Build from source
```bash
git clone https://github.com/yay99857/bilibili-subtitle-translator.git
cd bilibili-subtitle-translator
npm install
npm run build
```
Then load the **`dist/`** folder in `brave://extensions` (Developer mode → Load unpacked).

---

## How to use

- **Videos with CC/AI subtitles**: just open the video (on `bilibili.com`, being logged in unlocks the automatic `ai-zh` tracks). The translated subtitles come in automatically.
- **Videos without CC/AI (burned-in subtitles / *hardsub*)**: click **`Ler Tela`** (Read Screen) in the top right corner of the player (or open the popup → **`Ler Tela`**, or press **`Alt+H`**).
  - Works **without any API key** through Local OCR (the first time, it downloads the `chi_sim` dictionary and caches it).
  - For the best speed and accuracy (and to enable **`Áudio Vivo`** (Live Audio)), paste your free **Gemini API** key (Google AI Studio) or set up **OpenAI / local Ollama** in **Configurações** (Settings).

### Keyboard shortcuts in the player
| Shortcut | Action |
| --- | --- |
| `Alt + T` | Turn translated subtitles on / off |
| `Alt + D` | Switch mode (Dual → Translation only → Original only) |
| `Alt + H` | Turn **Read Screen (Hardsub)** mode on / off |

---

## Development and Testing

```bash
npm run typecheck   # Strict TypeScript check
npm run build       # Builds dist/ (Manifest V3 + Offscreen + Tesseract WASM)
npm test            # Runs the Vitest suite (27 tests)
npm run package     # Builds and creates the .zip in release/
npm run watch       # Automatic rebuild during development
```

---

## Privacy & License

- Privacy: see [PRIVACY.md](./PRIVACY.md). No data is collected on our own servers.
- License: [MIT](./LICENSE).
