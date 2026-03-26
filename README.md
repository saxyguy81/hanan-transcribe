# Hanan Transcribe

Audio transcription + summarization web app for the Hanan household.

## Architecture

- **Frontend**: Cloudflare Pages SPA (vanilla JS)
- **Backend**: Cloudflare Worker (API orchestrator)
- **Storage**: R2 for temp audio files
- **Transcription**: Groq Whisper Large v3 Turbo API
- **Summarization**: Headless Chrome on Mac Mini → chatgpt.com heavy mode (primary), Groq Llama (fallback)
- **Export**: Google Drive OAuth (browser-side)

## Quick Start

### Frontend (local dev)
```bash
cd frontend && npx serve -l 3000
```

### Worker (local dev)
```bash
cd worker && npm install && npx wrangler dev
```

### Summarizer (Mac Mini)
```bash
cd summarizer && npm install && node server.js
```

## Deployment

### Frontend → Cloudflare Pages
```bash
npm run deploy:frontend
```

### Worker → Cloudflare Workers
```bash
npm run deploy:worker
```

### Summarizer → Mac Mini
```bash
# On the Mac Mini
cd summarizer && npm install && npx playwright install chromium && node server.js
```

## Configuration

All user settings are stored in `localStorage` per browser profile:
- **Groq API Key** (required) — for Whisper transcription
- **OpenAI API Key** (optional) — for fallback summarization
- **Google Drive** — OAuth2 for export

## URL

- Frontend: https://hanan-transcribe.pages.dev (or custom domain)
- Worker API: https://transcribe.hanan.us
- Summarizer: http://scotts-mac-mini.local:3100

## Features

1. Upload 1+ audio files (mp3, mp4, m4a, wav)
2. Upload optional reference docs (PDF, DOCX, TXT) for context/spelling
3. Smart file ordering: metadata timestamps → filename sorting → transcript overlap detection
4. Chunking for files >25MB (Groq's limit)
5. Effort level selector (light/medium/heavy)
6. Output format selector (Google Doc / Markdown / both)
7. Google Drive folder picker for export
8. Per-user settings in localStorage
9. Multi-user (household) — no server-side user DB
10. Dark mode UI
