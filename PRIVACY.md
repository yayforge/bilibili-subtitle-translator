# Política de Privacidade / Privacy Policy

## Português (BR)
O **BiliSub — Subtitle Translator for Bilibili** não possui servidores próprios, não coleta telemetria, não rastreia histórico de navegação e não vende ou compartilha dados pessoais.

- **Armazenamento local**: suas preferências, cache de traduções (IndexedDB) e chaves de API opcionais (Gemini, OpenAI, DeepL) ficam salvas **exclusivamente no seu navegador** (`chrome.storage.local`).
- **Envio de dados a provedores externos**: textos de legendas, recortes de imagem da faixa de legenda (no modo *Ler Tela / Hardsub* com Vision) ou blocos de áudio da aba (no modo *Áudio ao Vivo*) são enviados **apenas diretamente do seu navegador para o provedor que você escolheu** (Google Translate, Google Gemini, OpenAI/endpoint local ou DeepL), somente quando você ativa o recurso.
- **OCR Local**: no modo *OCR Local*, o reconhecimento de texto roda localmente no navegador via WebAssembly (`Tesseract.js`); apenas o arquivo de idioma (`chi_sim.traineddata.gz`) é baixado na primeira execução e armazenado em cache local.
- **Sessão do Bilibili**: a extensão lê legendas usando a sessão já aberta na sua aba do Bilibili; nenhum cookie é enviado a terceiros.

---

## English
**BiliSub — Subtitle Translator for Bilibili** operates with no backend servers, collects no analytics or telemetry, and never sells or shares user data.

- **Local storage only**: settings, translation cache (IndexedDB), and optional API keys (Gemini, OpenAI, DeepL) remain stored **exclusively inside your browser** (`chrome.storage.local`).
- **Third-party translation / AI providers**: subtitle text, cropped subtitle-strip frames (in Vision Hardsub mode), or tab audio chunks (in Live Audio mode) are sent **directly from your browser only to the provider you configure**, and only while the feature is actively enabled.
- **Local OCR**: Local OCR runs in-browser via WebAssembly (`Tesseract.js`); only trained language data (`chi_sim.traineddata.gz`) is downloaded on first use and cached locally.
- **Bilibili session**: subtitle requests reuse your active browser session on Bilibili; session cookies are never transmitted to any third party.
