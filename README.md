# BiliSub — Tradutor de Legendas para Bilibili (Brave / Chromium)

Extensão **Manifest V3** gratuita e *open source* para **Brave** (e demais navegadores Chromium como Chrome, Edge, Vivaldi e Opera) que traduz legendas em tempo real no **`bilibili.com`** e **`bilibili.tv`** para **Português (Brasil)**, **Inglês**, **Espanhol** e outros idiomas.

> Projeto independente, sem afiliação com a Bilibili Inc.

---

## Principais Recursos

- **3 modos de legenda no mesmo player**:
  1. **CC / IA (Automático)**: captura legendas oficiais e geradas por IA (`ai-zh`) do `bilibili.com` e `bilibili.tv` via *Network Hook* + fallback com assinatura **WBI** e observador de legendas nativas no DOM.
  2. **Ler Tela (Hardsub)**: para vídeos chineses com legenda queimada diretamente na imagem (sem faixa CC). Detecta mudança de pixels na faixa inferior do vídeo e lê/traduz usando **OCR Local gratuito no navegador (Tesseract.js WASM)**, **Gemini Vision** ou **OpenAI / Ollama Vision**.
  3. **Áudio ao Vivo (`tabCapture`)**: captura o áudio da aba em blocos WAV de 16kHz (com detecção de silêncio e mantendo o som normal do vídeo) e transcreve/traduz via **Gemini Audio** ou **OpenAI / Whisper local**.
- **Motor de tradução híbrido**:
  - **Google Translate gratuito** (padrão sem chave de API, com agrupamento em lotes e cache local em IndexedDB).
  - **Google Gemini API** (saída JSON estruturada + glossário customizado).
  - **OpenAI / Compatível** (suporta OpenAI, DeepSeek, Groq e **Ollama local** em `http://localhost:11434/v1`).
  - **DeepL API** (detecta automaticamente chaves Free `:fx` e Pro).
- **Overlay isolado em Shadow DOM**: legenda dupla ou simples, personalização de fonte/cores/opacidade, arraste vertical sobre o player, suporte a tela cheia (*fullscreen*), ocultação opcional da legenda nativa e exportação para **`.srt`** e **`.vtt`**.
- **Compatível com Brave Shields**: todas as requisições externas passam pelo *Background Service Worker*.

---

## Instalação no Brave (ou Chrome/Edge)

### Opção 1 — Baixar pronto em Releases (mais fácil)
1. Acesse a aba **[Releases](../../releases)** deste repositório e baixe o arquivo `bilibili-subtitle-translator-v1.1.0.zip`.
2. Descompacte o `.zip` em uma pasta fixa no seu computador.
3. No Brave, abra **`brave://extensions`**.
4. Ative o **Modo do desenvolvedor** (canto superior direito).
5. Clique em **Carregar sem compactação** (*Load unpacked*) e selecione a pasta descompactada.

### Opção 2 — Compilar do código-fonte
```bash
git clone https://github.com/yay99857/bilibili-subtitle-translator.git
cd bilibili-subtitle-translator
npm install
npm run build
```
Depois carregue a pasta **`dist/`** em `brave://extensions` (Modo do desenvolvedor → Carregar sem compactação).

---

## Como usar

- **Vídeos com legenda CC/IA**: basta abrir o vídeo (no `bilibili.com`, estar logado libera faixas automáticas `ai-zh`). A legenda traduzida entra automaticamente.
- **Vídeos sem CC/IA (legenda queimada / *hardsub*)**: clique em **`Ler Tela`** no canto superior direito do player (ou abra o popup → **`Ler Tela`**, ou pressione **`Alt+H`**).
  - Funciona **sem nenhuma chave de API** via OCR Local (na 1ª vez baixa o dicionário `chi_sim` e guarda em cache).
  - Para máxima velocidade e precisão (e para habilitar **`Áudio Vivo`**), cole sua chave gratuita da **Gemini API** (Google AI Studio) ou configure **OpenAI / Ollama local** em **Configurações**.

### Atalhos de teclado no player
| Atalho | Ação |
| --- | --- |
| `Alt + T` | Ligar / desligar legendas traduzidas |
| `Alt + D` | Alternar modo (Dupla → Só Tradução → Só Original) |
| `Alt + H` | Ligar / desligar modo **Ler Tela (Hardsub)** |

---

## Desenvolvimento e Testes

```bash
npm run typecheck   # Checagem estrita TypeScript
npm run build       # Gera dist/ (Manifest V3 + Offscreen + Tesseract WASM)
npm test            # Executa a suíte Vitest (27 testes)
npm run package     # Compila e gera o .zip em release/
npm run watch       # Rebuild automático durante desenvolvimento
```

---

## Privacidade & Licença

- Privacidade: consulte [PRIVACY.md](./PRIVACY.md). Nenhum dado é coletado em servidores próprios.
- Licença: [MIT](./LICENSE).
