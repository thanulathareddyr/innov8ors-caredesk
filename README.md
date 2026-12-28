# CareDesk Live — AI Hospital Receptionist & Clinical Triage

Full-stack multilingual hospital OPD voice receptionist, clinical red-flag triage escalation console, WhatsApp no-show recovery engine, and 50-scenario safety evaluation suite.

## Quick Start (Works Immediately — No API Key Required)

> Requires **Node.js (LTS)**. On Windows PowerShell, use `npm.cmd` instead of `npm`.

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Start the app:**
   ```bash
   npm run dev
   ```
3. **Open in Google Chrome:**  
   `http://localhost:3000` *(use `localhost`, not `0.0.0.0`, so microphone access works)*.

Without an API key, CareDesk Live runs in its **built-in demo fallback mode** (full deterministic red-flag/injection guardrails, multilingual booking & slot tools, WhatsApp confirmation cards, and safety evals).

## Enable Live Gemini AI (Optional)

1. Get a free Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey).
2. Copy `.env.example` to `.env` and add your key:
   ```env
   GEMINI_API_KEY="your_api_key_here"
   ```
3. Restart `npm run dev`. CareDesk Live automatically switches to live Gemini responses and function calling.

## Architecture
- **Frontend (`src/`)**: React 19 + TypeScript + Tailwind CSS v4 + Lucide icons, connected to a real-time Server-Sent Events (`/api/stream`) bus.
- **Backend (`server.ts`, `server/`)**: Node.js + Express server on port 3000 with:
  - **Deterministic Guardrail (`server/guardrails.ts`)**: Sub-50ms red-flag (chest pain, dyspnea, stroke, crisis) and prompt-injection pre-screener paired with approved SOP retrieval.
  - **Gemini Function Calling + Fallback (`server/geminiService.ts`)**: Uses `@google/genai` when `GEMINI_API_KEY` is set, executing hospital scheduling tools (`verify_patient_uhid`, `check_opd_availability`, `book_appointment_and_dispatch_whatsapp`, `trigger_emergency_handoff`), and seamlessly falls back to the local demo engine when offline or without a key.
  - **Persistent Store (`server/store.ts`)**: File-backed JSON store (`data/caredesk-store.json`) with live slot locking and SSE broadcasting.
