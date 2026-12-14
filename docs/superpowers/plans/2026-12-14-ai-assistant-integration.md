# AI Assistant Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the AI agent as a platform service behind nginx at `/ai`, and give every page of the site a chat bubble with Confirm / Cancel for proposed actions.

**Architecture:** The FastAPI agent from the `AI-assestent` repo moves into `apps/agent` with its own Postgres (`agent_db`) and a ChromaDB volume. nginx proxies `/ai/` to it, resolving the upstream at request time so the site survives the agent being down. The Next.js frontend mounts one `AssistantBubble` in the root layout; it talks to `/ai` with the browser's own session cookie.

**Tech Stack:** Python 3.12, FastAPI, SQLAlchemy, google-genai, ChromaDB, pytest · Postgres 15 · nginx · Next.js 16, React 19, Tailwind v4, axios.

**Spec:** `docs/superpowers/specs/2026-12-14-ai-assistant-integration-design.md`

## Global Constraints

- Work on branch `feature/ai-assistant` (off `development`). **The user makes every commit**: each "Commit" step means "hand the user the command", never run it.
- **Ask the user before any install**: `pip install`, `npm install`, `docker pull`/`build` that downloads images.
- Agent port **8084**; container name `agent`; base image `python:3.12-slim`.
- Agent env: `GEMINI_API_KEY`, `DATABASE_URL=postgresql://…@agent_db:5432/…`, `API_GATEWAY=http://api-gateway:8080`, `CORS_ORIGINS=https://localhost:4430`, `TIME_OUT=10`, `VERIFY_SSL=true`.
- ChromaDB on named volume `agent_chroma` at `/code/chroma_data`; `agent_db` data on `agent_db_volume`; `agent_db` only on network `agent-net`.
- nginx: `location /ai/` strips `/ai`; Docker DNS `resolver 127.0.0.11`; `proxy_read_timeout 120s`.
- Frontend: axios `baseURL: "/ai"`, `withCredentials: true`, request timeout ≥ 120 s. Tool arguments rendered as text only, never HTML. Use logical positioning (`end-*`) so Arabic mirrors.
- Never copied into `apps/agent`: `.env`, `.venv`, `chroma_data`, `test.py`, `test_gemini.py`, `test.html`, `docker-compose.yml`, `Makefile`.

## Review Focus

1. **Session expires mid-chat** → the AI answers 404 for the conversation; the panel must start a fresh chat once and say so, not retry in a loop. (Task 5 step, Task 7 check 6)
2. **Confirm on an action that already expired or was handled** (reload after 10 min, second tab) → 404; the card must show "expired" and stay disabled. (Task 5 step, Task 7 check 5)
3. **nginx starting while `agent` doesn't exist** → the site must still load; only `/ai` fails. (Task 4 test)
4. **Slow answer (several model calls, > 60 s)** → neither nginx nor axios may time out first; input stays disabled with "thinking". (Task 4 config, Task 5 timeout, Task 7 check 7)
5. **Account switch in the same tab** (logout → other user logs in) → the previous user's transcript must never appear. (Task 5 step, Task 7 check 4)

---

### Task 1: Agent service in `apps/agent` with automated tests

**Files:**
- Create: `apps/agent/app/**` (copied from `AI-assestent/app`), `apps/agent/knowledge.json`, `apps/agent/ingest.py`, `apps/agent/requirements.txt`
- Create: `apps/agent/requirements-dev.txt` (`-r requirements.txt` + `pytest`)
- Create: `apps/agent/.gitignore` (`.env`, `.db.env`, `.venv/`, `__pycache__/`, `chroma_data/`)
- Create: `apps/agent/tests/conftest.py`, `tests/test_booking_flow.py`, `tests/test_ownership.py`, `tests/test_cors.py`

**Interfaces:**
- Consumes: the agent code as committed in `AI-assestent` (`cc67e6e`).
- Produces: `apps/agent` importable as package `app`; fixtures in `conftest.py`:
  - `platform` — fake gateway; `platform.users: dict[token, {"sub","role","name"}]`, `platform.sent: list[tuple[method, path, params, json, cookies]]`, `platform.routes: dict[path, (status, json)]`
  - `script` — list of scripted model replies consumed in order; helpers `call(name, **args)` and `text(str)`
  - `client(token: str | None) -> TestClient`

- [ ] **Step 1: Copy the service** — copy the files above from `../AI-assestent` (nothing from the never-copy list). Create `apps/agent/.venv` with `python3.12 -m venv` and install `requirements-dev.txt` *(ask first)*.

- [ ] **Step 2: Write `conftest.py`** — before importing `app`, set `DATABASE_URL=sqlite:///<tmp_path>/test.db`, `API_GATEWAY=http://gw`, `GEMINI_API_KEY=test`, `CORS_ORIGINS=https://localhost:4430,http://localhost:5500`; create tables with `Base.metadata.create_all`; monkeypatch `app.api.gateway._session.request` with `platform` and `app.services.agent.generate` with `script`. (Port of the scratchpad harness `e2e.py` / `ownership.py` / `cors.py` used during development.)

- [ ] **Step 3: Write the tests** (port of the checks already run by hand):
  - `test_booking_flow.py`
    - `test_booking_waits_for_confirm`: after the 4-call script, response has `pending_action.tool == "book_appointment"` and no `/slots/book-service` in `platform.sent`.
    - `test_confirm_books_with_user_cookie`: confirm → exactly one `POST /slots/book-service` with body `{"doctorId":"d1","serviceId":"s1","date":"2026-12-15","start_time":"10:00"}` and cookies `{"access_token":"TOKEN"}`.
    - `test_second_confirm_is_404`.
    - `test_patient_cannot_run_admin_tool`: scripted `delete_user` → no request under `/admin`.
    - `test_other_user_cannot_confirm`: other token → 401/404, action untouched; owner can still cancel → 200.
    - `test_visitor_only_gets_public_tools`: tools offered to the model exclude `get_my_appointments`.
  - `test_ownership.py`: owner 200; other user 404; visitor on owned 404; visitor-on-visitor 200; logged-in on visitor 404; unknown UUID 404; integer id 422; returned id is a UUID ≠ internal id.
  - `test_cors.py`: preflight allowed for `https://localhost:4430` (allow-origin echoed, credentials `true`); 400 and no allow-origin for `https://evil.example`, `null`, `https://localhost:4430.evil.example`; `CORS_ORIGINS` containing `*` makes `import app.core.config` fail.

- [ ] **Step 4: Run** `cd apps/agent && .venv/bin/python -m pytest -q` — Expected: all pass (the code is already proven; a failure here is a harness bug, fix the harness).

- [ ] **Step 5: Commit** (user runs)
```bash
git add apps/agent
git commit -m "Move the AI agent service into apps/agent with automated tests"
```

### Task 2: Knowledge base loads itself on startup; health endpoint

**Files:**
- Modify: `apps/agent/app/services/ingestion.py`, `apps/agent/app/main.py`, `apps/agent/ingest.py`
- Test: `apps/agent/tests/test_startup.py`

**Interfaces:**
- Produces: `ingest_knowledge(path: str = "knowledge.json") -> int` (number of documents added; `0` when the collection already has documents). `GET /health -> {"status": "ok"}` (used by Tasks 3–4).

- [ ] **Step 1: Write failing tests** in `test_startup.py`
  - `test_ingest_skips_when_populated`: with `collection.count()` patched to `3`, `ingest_knowledge()` returns `0` and `create_embeddings` is never called.
  - `test_ingest_adds_each_document`: empty collection, `create_embeddings` patched to return `[0.0]`, a 2-entry temp JSON → returns `2`, `collection.add` called twice.
  - `test_startup_survives_ingest_failure`: `ingest_knowledge` patched to raise → `with TestClient(app) as c:` starts and `c.get("/health").json() == {"status": "ok"}`.
- [ ] **Step 2: Run** `.venv/bin/python -m pytest tests/test_startup.py -q` — Expected: FAIL (`/health` 404, no skip logic).
- [ ] **Step 3: Implement** — skip when `collection.count() > 0`; return the count added. In `lifespan`, after the DB setup, call `ingest_knowledge()` inside `try/except Exception` and log the error (startup continues). Add the `/health` route in `main.py`. `ingest.py` prints the returned count.
- [ ] **Step 4: Run** `.venv/bin/python -m pytest -q` — Expected: all pass.
- [ ] **Step 5: Commit** (user runs): `git add apps/agent && git commit -m "Load the knowledge base on startup and add /health"`

### Task 3: Container, database and backups

**Files:**
- Modify: `apps/agent/Dockerfile` (replace the placeholder)
- Create: `apps/agent/.dockerignore` (`.venv`, `.env`, `.db.env`, `chroma_data`, `tests`, `__pycache__`), `apps/agent/.env.example`, `apps/agent/.db.env.example` (`POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`)
- Modify: `infra/docker-compose.yml`, `infra/backup/.env.example`, `infra/backup/backup.sh`

**Interfaces:**
- Consumes: `GET /health` (Task 2).
- Produces: compose services `agent` (port 8084 on `app-net` + `agent-net`) and `agent_db`; volumes `agent_chroma`, `agent_db_volume`; network `agent-net`.

- [ ] **Step 1: Dockerfile** — `python:3.12-slim`, `WORKDIR /code`, install `requirements.txt` with `--no-cache-dir`, copy `app/`, `knowledge.json`, `ingest.py`; `CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8084", "--proxy-headers"]`.
- [ ] **Step 2: Compose** — replace the `agent` block: `build ../apps/agent`, `container_name agent`, `restart always`, `env_file ../apps/agent/.env`, networks `app-net`, `agent-net`, `depends_on agent_db`, volume `agent_chroma:/code/chroma_data`. Add `agent_db` (`postgres:15`, `env_file ../apps/agent/.db.env`, `restart always`, `agent_db_volume:/var/lib/postgresql/data`, network `agent-net`). Declare `agent-net`, `agent_chroma`, `agent_db_volume`.
- [ ] **Step 3: Backups** — `backup` joins `agent-net` and depends on `agent_db`; `.env.example` gets `AGENT_DB_HOST=agent_db`, `AGENT_DB_NAME=`; `backup.sh` gets `dump_one "$AGENT_DB_HOST" "$AGENT_DB_NAME" "agent_db" || ok=0` next to the other two. `backup.sh` uses one `DB_USER`/`DB_PASSWORD` for every database, so `apps/agent/.db.env.example` must use the same user/password as the other `.db.env` files — say so in a comment there.
- [ ] **Step 4: Verify config** — `docker compose -f infra/docker-compose.yml config --quiet` → no output, exit 0.
- [ ] **Step 5: Verify the container** *(ask first: build downloads `python:3.12-slim` and packages)* — `make env`, fill `apps/agent/.env` and `.db.env`, then `docker compose -f infra/docker-compose.yml up -d --build agent agent_db` and `docker exec agent python -c "import urllib.request;print(urllib.request.urlopen('http://localhost:8084/health').read())"` → `b'{"status":"ok"}'`. `docker logs agent` shows the knowledge base ingested once; a `docker restart agent` does not ingest again.
- [ ] **Step 6: Commit** (user runs): `git add apps/agent infra && git commit -m "Run the agent in compose with its own database, included in backups"`

### Task 4: nginx route `/ai/`

**Files:**
- Modify: `apps/nginx/nginx.conf`

**Interfaces:**
- Consumes: `agent:8084`, `GET /health` (Task 2).
- Produces: `https://localhost:4430/ai/<path>` → agent `/<path>` (Tasks 5–7 use `/ai/chat/`, `/ai/chat/actions/{id}/confirm|cancel`).

- [ ] **Step 1: Add the location** inside the 443 server, after `/api`:
```nginx
location /ai/ {
    resolver 127.0.0.11 valid=10s;
    set $agent_upstream http://agent:8084;
    rewrite ^/ai/(.*)$ /$1 break;
    proxy_pass $agent_upstream;
    proxy_http_version 1.1;
    proxy_read_timeout 120s;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```
(Variable `proxy_pass` is what defers DNS to request time; with a variable, the `rewrite … break` does the `/ai` stripping.) `$agent_upstream` survives the template step: `entrypoint.sh` replaces only `__HTTPS_REDIRECT_PORT__` with `sed` (the image's own envsubst is bypassed by the custom entrypoint).
- [ ] **Step 2: Test — site up without the agent**: `docker compose -f infra/docker-compose.yml stop agent && docker compose -f infra/docker-compose.yml up -d --force-recreate nginx`; `curl -sk -o /dev/null -w '%{http_code}' https://localhost:4430/` → `200`; `…/ai/health` → `502`.
- [ ] **Step 3: Test — route works**: `docker compose … start agent`; `curl -sk https://localhost:4430/ai/health` → `{"status":"ok"}`.
- [ ] **Step 4: Commit** (user runs): `git add apps/nginx/nginx.conf && git commit -m "Route /ai to the agent without making nginx depend on it"`

### Task 5: Frontend chat client and state

**Files:**
- Create: `apps/frontend/lib/assistant.ts`, `apps/frontend/hooks/useAssistantChat.ts`

**Interfaces:**
- Consumes: `/ai/chat/` API (Task 4): request `{message, conversation_id: string | null}`; reply `{response, conversation_id, pending_action: {id, tool, arguments} | null}`. `useAuth()` from `app/layout.tsx` (`user: {sub,…} | null`, `loading`).
- Produces (used by Task 6):
```ts
// lib/assistant.ts
export type PendingAction = { id: number; tool: string; arguments: Record<string, unknown> };
export type ChatReply = { response: string; conversation_id: string; pending_action: PendingAction | null };
export type AssistantError = "conversation_lost" | "action_expired" | "login_required" | "too_long" | "unavailable";
export function sendMessage(message: string, conversationId: string | null): Promise<ChatReply>;
export function confirmAction(actionId: number): Promise<ChatReply>;
export function cancelAction(actionId: number): Promise<ChatReply>;
export function toAssistantError(error: unknown, during: "chat" | "action"): AssistantError;

// hooks/useAssistantChat.ts
export type ActionStatus = "pending" | "confirmed" | "cancelled" | "expired";
export type ChatItem =
  | { id: string; kind: "user" | "assistant"; text: string }
  | { id: string; kind: "error"; error: AssistantError }
  | { id: string; kind: "action"; action: PendingAction; status: ActionStatus };
export function useAssistantChat(): {
  items: ChatItem[]; busy: boolean; ready: boolean;
  send(text: string): Promise<void>;
  confirm(actionId: number): Promise<void>;
  cancel(actionId: number): Promise<void>;
  reset(): void;
};
```

- [ ] **Step 1: `lib/assistant.ts`** — axios instance `baseURL: "/ai"`, `withCredentials: true`, `timeout: 130_000`. `toAssistantError` mapping: 404 → `conversation_lost` during chat / `action_expired` during action; 401 → `login_required`; 429 or 413 → `too_long`; anything else (502, 503, network, timeout) → `unavailable`.
- [ ] **Step 2: `hooks/useAssistantChat.ts`** — rules:
  - sessionStorage key `maou3idy.assistant` holds `{owner, conversationId, items}`; `owner` = `user?.sub ?? "visitor"`. `ready` is false while `useAuth().loading`. On load or when `owner` changes, a stored state with a different owner is **discarded** (Review Focus 5).
  - `send`: append the user item, `busy` true, call `sendMessage`; append the reply, plus an `action` item `pending` if `pending_action`.
  - `conversation_lost` during `send`: drop `conversationId`, append the error item, **do not retry automatically** (Review Focus 1).
  - `confirm`/`cancel`: mark the action item `confirmed`/`cancelled` *before* the request (no double click); on `action_expired` mark it `expired` (Review Focus 2); append the reply and any new pending action.
  - `reset`: clear items, `conversationId` and storage.
- [ ] **Step 3: Verify types and lint** *(ask first: `npm install` in `apps/frontend`, or run inside the frontend image)* — `npx tsc --noEmit` → no errors; `npx eslint lib/assistant.ts hooks/useAssistantChat.ts` → no errors.
- [ ] **Step 4: Commit** (user runs): `git add apps/frontend/lib/assistant.ts apps/frontend/hooks && git commit -m "Add assistant API client and chat state"`

### Task 6: Chat bubble, panel and action card on every page

**Files:**
- Create: `apps/frontend/components/assistant/AssistantBubble.tsx`, `ChatPanel.tsx`, `ActionCard.tsx`
- Modify: `apps/frontend/app/layout.tsx` (render `<AssistantBubble />` inside `AuthProvider`, after `{children}`)
- Modify: `apps/frontend/lib/i18n/translations.ts` (same keys in `en`, `fr`, `ar`)

**Interfaces:**
- Consumes: `useAssistantChat()` and types (Task 5); `useAuth()`; `useI18n()` → `{ t, dir }`.
- Produces: the UI. Translation keys: `assistant.open`, `assistant.title`, `assistant.newChat`, `assistant.close`, `assistant.placeholder`, `assistant.send`, `assistant.thinking`, `assistant.greetingVisitor`, `assistant.greetingUser` (contains `{name}`, replaced in the component), `assistant.confirmTitle`, `assistant.confirm`, `assistant.cancel`, `assistant.confirmed`, `assistant.cancelled`, `assistant.expired`, and one per `AssistantError`: `assistant.error.conversation_lost`, `.action_expired`, `.login_required`, `.too_long`, `.unavailable`.

- [ ] **Step 1: `ActionCard`** — props `{ item: Extract<ChatItem, {kind: "action"}>, onConfirm(): void, onCancel(): void }`. Title `assistant.confirmTitle` + humanised tool name (`book_appointment` → "Book appointment"); arguments as a `<dl>` with every value rendered through `String()`/`JSON.stringify()` as text; buttons only while `status === "pending"`, otherwise the status label.
- [ ] **Step 2: `ChatPanel`** — props `{ onClose(): void }`; uses `useAssistantChat`. Header (title, New chat → `reset`, close), scrolling list (auto-scroll to the last item), greeting as the first bubble when empty (visitor vs. `{name}`), input + send disabled while `busy` or `!ready`, a "thinking" bubble while `busy`. Errors render their `assistant.error.*` text.
- [ ] **Step 3: `AssistantBubble`** — fixed round button `bottom-6 end-6` with the `smart_toy` Material Symbol, `aria-label={t("assistant.open")}`; toggles `ChatPanel`: `fixed inset-0` on mobile, `sm:inset-auto sm:bottom-24 sm:end-6 sm:w-[380px] sm:h-[560px] sm:rounded-2xl` on desktop; colours from the existing tokens (`bg-primary`, `text-on-primary`, …). Escape closes the panel.
- [ ] **Step 4: Mount and translate** — layout change and the keys above in all three locales.
- [ ] **Step 5: Verify build** *(ask first, same as Task 5)* — `npx tsc --noEmit` and `npm run lint` → no errors; `docker compose -f infra/docker-compose.yml build frontend` → `next build` succeeds.
- [ ] **Step 6: Commit** (user runs): `git add apps/frontend && git commit -m "Add the assistant chat bubble to every page"`

### Task 7: End-to-end check through the real stack

**Files:** none (fix forward in the owning task's files if a check fails).

- [ ] **Step 1:** `make up`; open `https://localhost:4430`.
- [ ] **Step 2 — checks** (each: action → expected):
  1. Landing page as a visitor → bubble visible; "find me a cardiologist" → doctors listed; "book it" → asks to log in.
  2. Log in as a patient → greeting with the name; book with a doctor → action card → **Confirm** → reply says booked; the booking appears on `/patients/appointments` and in the notification bell.
  3. Propose again → **Cancel** → "nothing changed"; nothing new on `/patients/appointments`.
  4. Log out, log in as a doctor in the same tab → the patient's transcript is gone; doctor tools work from `/doctor/dashboard` (e.g. "what are my appointments today?").
  5. Propose an action, reload the page, wait 10 min (or set the row's `created_at` back), Confirm → card shows "expired", buttons gone.
  6. In a chat, delete the `access_token` cookie in devtools, send a message → panel shows the conversation-lost/login text once and the next message starts a new chat.
  7. A multi-step request (search + services + times) completes without a timeout message.
  8. Switch language to Arabic → bubble and panel on the left, text right-to-left; French texts present.
  9. `docker stop agent` → the site keeps working; sending shows "assistant unavailable"; `docker start agent` → works again.
- [ ] **Step 3:** Report each check's result to the user; open the PR to `development` (user pushes).
