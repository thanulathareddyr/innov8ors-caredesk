# CareDesk Live — AI Hospital Receptionist & Clinical Triage

Full-stack multilingual hospital OPD voice receptionist, clinical red-flag triage escalation console, WhatsApp no-show recovery engine, and 50-scenario safety evaluation suite.

## Architecture
- **Frontend (`src/`)**: React 19 + TypeScript + Tailwind CSS v4 + Lucide icons, connected to a real-time Server-Sent Events (`/api/stream`) bus.
- **Backend (`server.ts`, `server/`)**: Node.js + Express full-stack server running on port 3000 with:
  - **Dual-Layer Guardrail (`server/guardrails.ts`)**: Sub-40ms deterministic red-flag (chest pain, dyspnea, stroke, crisis) and prompt-injection pre-screener paired with RAG SOP retrieval.
  - **Gemini Function Calling (`server/geminiService.ts`)**: `@google/genai` (`gemini-4-hydrogen` with `ThinkingLevel.LOW`) executing live hospital EHR/scheduling tools (`verify_patient_uhid`, `check_opd_availability`, `book_appointment_and_dispatch_whatsapp`, `trigger_emergency_handoff`).
  - **Persistent Store (`server/store.ts`)**: File-backed JSON store (`data/caredesk-store.json`) with live slot locking and SSE broadcasting.

## Quick Start
1. Install dependencies:
   ```bash
   npm install
   ```
2. Set your Gemini API key in `.env`:
   ```bash
   cp .env.example .env
   # Set GEMINI_API_KEY=your_key_here
   ```
3. Run in development mode:
   ```bash
   npm run dev
   ```
4. Or run the pre-built production bundle:
   ```bash
   npm run build
   npm start
   ```
