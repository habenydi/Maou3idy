# AI assistant in the platform — design

Date: 2026-12-14 · Status: proposed

## Intent

Maou3idy gets an assistant that **acts** on the platform for the user: book or
cancel an appointment, manage a doctor's slots and services, approve doctors,
in one sentence instead of several pages. It already exists as a standalone
FastAPI service (`AI-assestent`, separate repo): 54 tools over the real
platform endpoints, role-based tool access, and a confirmation step for every
action that changes data. This work makes it part of the platform: it runs as
one of the platform's containers, and every page of the site has a chat bubble
to talk to it.

## Goals

- The AI service runs in the platform's docker compose, like auth and slots.
- A chat bubble on **every page** (public pages and the patient, doctor and
  admin areas) opens a chat panel.
- Proposed actions show as a card with the details and **Confirm / Cancel**;
  nothing changes on the platform without a click.
- Works for visitors (public search and "how does it work" questions) and for
  logged-in patients, doctors and admins (their own tools).
- English, French and Arabic (right-to-left), following the site's language.
- The user's session never reaches JavaScript or Gemini: the browser sends the
  httpOnly `access_token` cookie to `/ai`, the AI service forwards it to the
  gateway.

## Non-goals

- Streaming answers, voice, file upload.
- A list of past conversations; only the current one is kept (see below).
- New tools or changes to the agent's behaviour.
- Prometheus metrics for the agent.

## Anti-goals (failure even if it "works")

- Any data change without the user's explicit Confirm click.
- The AI being down, slow or misconfigured breaks the rest of the site.
  (nginx must start and serve the site even if the `agent` container is
  missing; the bubble shows "assistant unavailable" instead of hanging.)
- The access token readable by page JavaScript, or sent to Gemini.

## Constraints (from the existing platform)

- Each service owns its database (`auth_db`, `slots_db`); the agent stores
  conversations and pending actions in Postgres → it gets its own `agent_db`.
- A teammate reserved `apps/agent` and an `agent` compose service (port 8084,
  commit "add the agent container"). Its Dockerfile is a placeholder: it copies
  only `main.py`, and `python:3.14-alpine` can't install the agent's libraries
  (ChromaDB/onnxruntime have no Alpine wheels). It is replaced.
- The frontend calls the platform on its own origin through nginx (`/api`);
  the AI is reached the same way (`/ai`) so the cookie is sent and CORS is not
  involved. The AI's `CORS_ORIGINS` is the platform URL (same as `NGINX_URL`).
- Frontend: Next.js 16 / React 19 / Tailwind v4, design tokens in
  `app/globals.css` (`--color-primary` …), `useAuth()` and `useI18n()` from the
  root layout, translations in `lib/i18n/translations.ts`. No frontend test
  framework (only ESLint).
- Work goes on a branch off `development` (team workflow), separate from the
  open `fix/gateway-cors` PR. The user makes all commits and installs.

## Approaches considered

**Where the user meets the assistant**
1. **Chat bubble on every page** — always one click away, including from the
   dashboards where actions happen. **Chosen** by the user.
2. Its own `/assistant` page — simpler and roomier, but users must go to it.

**Where the AI code lives**
1. **Copy it into `apps/agent` in the platform repo** — one repo, one
   `make up`, same layout as the other services. **My call.** The
   `AI-assestent` repo stays as history; `apps/agent` becomes the source of truth.
2. Git submodule — keeps one history but adds submodule friction for a team
   that doesn't use them anywhere else.

**Keeping the conversation across reloads**
1. **sessionStorage in the browser** (conversation id, messages, pending card,
   owner) — no backend change; page changes already keep it because the bubble
   lives in the root layout. **My call.**
2. A new `GET /chat/{id}/messages` endpoint — authoritative, but more backend
   surface for no visible gain now.

## Design

### Service (`apps/agent`)
- Contents copied from `AI-assestent`: `app/`, `knowledge.json`, `ingest.py`,
  `requirements.txt`. Not copied: `.env`, `.venv`, `chroma_data`, `test*.py`,
  `test.html`, local `docker-compose.yml`, `Makefile`.
- Dockerfile: `python:3.12-slim`, installs `requirements.txt`, runs
  `uvicorn app.main:app --host 0.0.0.0 --port 8084 --proxy-headers`.
- Knowledge base: ChromaDB on a named volume (`agent_chroma`). On startup, if
  the collection is empty, ingest `knowledge.json` (needs the Gemini key; if
  ingestion fails the service still starts and `search_knowledge` returns
  nothing).
- `.env.example`: `GEMINI_API_KEY`, `DATABASE_URL=postgresql://…@agent_db:5432/…`,
  `API_GATEWAY=http://api-gateway:8080`, `CORS_ORIGINS=https://localhost:4430`,
  `TIME_OUT=10`, `VERIFY_SSL=true`. `.db.env.example` for `agent_db`.
  `make env` already copies every `*.env.example`.

### Compose (`infra/docker-compose.yml`)
- `agent`: build `../apps/agent`, `env_file ../apps/agent/.env`, networks
  `app-net` (gateway, nginx) + `agent-net` (its DB), depends on `agent_db`,
  volume `agent_chroma:/code/chroma_data`.
- `agent_db`: `postgres:15`, `env_file ../apps/agent/.db.env`, volume
  `agent_db_volume`, network `agent-net` only.
- `backup`: also joins `agent-net` and dumps `agent_db` (new
  `AGENT_DB_HOST/AGENT_DB_NAME` in `infra/backup/.env.example`, one more
  `dump_one` line).

### nginx (`apps/nginx/nginx.conf`)
- `location /ai/` → the agent, stripping `/ai` (`/ai/chat/` → `/chat/`).
- Upstream resolved at request time (Docker DNS `resolver 127.0.0.11` + a
  variable), so nginx starts even if `agent` isn't running; a down agent gives
  a 502 on `/ai` only.
- `proxy_read_timeout 120s`: one answer can take several model calls.

### Frontend (`apps/frontend`)
- `components/assistant/AssistantBubble.tsx` mounted once in
  `app/layout.tsx` inside `AuthProvider` → present on every page.
  - Round button, bottom corner, `end-6` so it sits on the left in Arabic.
  - Opens a panel (full-screen on mobile, ~380×560 card on desktop): header
    with title + "New chat" + close, message list, input.
  - Greeting adapts: visitor vs. logged-in name.
  - Action card for `pending_action`: humanised tool name, arguments as a
    small table (text only, never HTML), Confirm / Cancel; buttons disable
    after one click; the result reply follows.
- `lib/assistant.ts`: axios instance `baseURL: "/ai"`, `withCredentials`;
  `sendMessage`, `confirmAction`, `cancelAction`.
- State in sessionStorage keyed to the user's `sub` (or "visitor"): when the
  logged-in user changes (login, logout, other account) the chat resets.
- Errors in the panel: 404 conversation → start a new chat; 401 → "log in
  again"; 429 → "conversation too long, start a new one"; 502/503/network →
  "assistant unavailable, try again".
- New `assistant.*` keys in `translations.ts` for en / fr / ar. The agent
  itself replies in the user's language (already in its prompt).

## Verification
- Agent: the offline simulations used so far (booking with confirm, ownership,
  CORS) become automated tests in `apps/agent/tests` — needs `pytest`
  (ask before installing).
- Stack: `make up`, then through `https://localhost:4430`: bubble on public,
  patient, doctor and admin pages; a visitor search; a logged-in booking with
  Confirm, and Cancel; Arabic layout; `docker stop agent` → site still works,
  bubble shows unavailable.
- Frontend: `npm run lint` passes.

## Left to the builder
- Exact panel styling within the existing design tokens.
- Wording of the translations (the three languages).
- How the "assistant unavailable" state looks.
