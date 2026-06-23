# ArkIQ

AI agent security platform with a **policy control plane** between a large language model (LLM) and Model Context Protocol (MCP) tools. Every tool call the agent makes is intercepted, evaluated against live guardrails, and either allowed, blocked, or held for human approval — without restarting the server.

---

## How it works

```mermaid
flowchart LR
  User[Dashboard / Chat] --> API[agent-api]
  API --> Agent[AgentService]
  Agent --> LLM[Groq / Ollama]
  LLM -->|tool_calls| Agent
  Agent --> Policy[PolicyEngine]
  Policy -->|allow| MCP[McpClientManager]
  Policy -->|block| Agent
  Policy -->|require_approval| Queue[Approval Queue]
  Queue -->|approve/deny| Agent
  MCP --> Tools[sandbox-fs / context7 / ...]
  Agent --> DB[(SQLite)]
  API --> WS[WebSocket broadcast]
  WS --> Dashboard
```

### Agent tool-use loop

1. User sends a message via `POST /api/chat` (Server-Sent Events stream).
2. `AgentService` loads conversation history from SQLite and calls the LLM with discovered MCP tools.
3. If the LLM returns `tool_calls`, each call is evaluated by `PolicyEngine` **before** execution.
4. Outcomes:
   - **allow** — MCP tool runs; result fed back to LLM.
   - **block** — denial message fed back to LLM; event logged.
   - **require_approval** — agent pauses up to 60s; user approves/denies via dashboard; then continues or denies.
5. Loop repeats until the LLM returns a plain assistant message (max 10 iterations).
6. All steps emit events over SSE and WebSocket for live UI updates.

### Policy evaluation

Rules are stored in SQLite, loaded into memory, and hot-reloaded on create/update/delete. Multiple rules can match one tool call; the **highest-priority type** wins:

| Priority | Type | Behavior |
|----------|------|----------|
| 1 (strictest) | `block_tool` | Glob match on tool name → deny |
| 2 | `require_approval` | Glob match → pause for human |
| 3 | `argument_sanitizer` | Regex scan all string arguments → deny |
| 4 | `input_validation` | Regex on a specific argument field → deny |
| 5 | `token_budget` | Deny if conversation tokens exceed limit |

Glob patterns use `*` wildcards (e.g. `*delete_file*` matches `sandbox-fs__delete_file`).

Default seeded rules (on empty database):

- **Sandbox path validation** — `arguments.path` must match `^/sandbox/`
- **Block path traversal** — blocks `../`, `/etc/`, `/var/` in arguments
- **Conversation token budget** — 50,000 token cap per conversation

---

## Monorepo structure

```
ArkIQ/
├── apps/
│   ├── agent-api/          # Fastify backend: agent loop, REST, SSE, WebSocket
│   └── dashboard/          # React SPA: guardrails, chat, logs, MCP status
├── packages/
│   ├── policy-engine/      # Standalone policy evaluation (unit tested)
│   ├── mcp-client/         # MCP connection manager, tool discovery, execution
│   └── sandbox-fs-mcp/     # Custom stdio MCP server for sandboxed filesystem
├── sandbox/                # Virtual /sandbox/ root for file tool demos
├── mcp.config.json         # MCP server definitions
├── render.yaml             # Render.com deploy for API
└── arkiq.db              # SQLite (created at runtime)
```

| Package | Responsibility |
|---------|----------------|
| `@arkiq/agent-api` | HTTP API, agent orchestration, DB, LLM providers, policy + MCP wiring |
| `@arkiq/dashboard` | Operator UI; proxies `/api` and `/ws` to backend in dev and on Vercel |
| `@arkiq/policy-engine` | Pure policy logic; no I/O |
| `@arkiq/mcp-client` | Connect stdio / SSE / streamable-http MCP servers; namespace tools as `{id}__{name}` |
| `@arkiq/sandbox-fs-mcp` | MCP tools: `list_files`, `read_file`, `write_file`, `delete_file`, `mkdir` |

---

## Tech stack

| Layer | Technologies |
|-------|----------------|
| Runtime | Node.js 22+, TypeScript 5.8, pnpm workspaces |
| API | Fastify 5, `@fastify/cors`, `@fastify/websocket`, SSE for chat |
| Database | SQLite via Node.js built-in `node:sqlite` (`DatabaseSync`) |
| LLM | Groq API (OpenAI-compatible client) or local Ollama |
| Agent protocol | MCP (`@modelcontextprotocol/sdk`) — stdio + streamable HTTP |
| Frontend | React 19, React Router 7, TanStack Query 5, Tailwind CSS 4, Vite 6 |
| Deploy | Render (API), Vercel (dashboard) |

---

## MCP integration

Configured in `mcp.config.json`:

```json
{
  "servers": [
    {
      "id": "sandbox-fs",
      "transport": "stdio",
      "command": "node",
      "args": ["packages/sandbox-fs-mcp/dist/index.js"],
      "env": { "SANDBOX_ROOT": "./sandbox" }
    },
    {
      "id": "context7",
      "transport": "streamable-http",
      "url": "https://mcp.context7.com/mcp"
    }
  ]
}
```

- Tools are discovered at startup via `listTools()` — **not hardcoded** in the agent.
- Tool names exposed to the LLM are namespaced: `sandbox-fs__read_file`, `context7__…`, etc.
- Tool execution has a 30s timeout; unhealthy servers can be reconnected via `POST /api/mcp/servers/:id/reconnect`.

---

## API reference

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/health` | API health, connected MCP servers, tool count |
| `GET` | `/api/policies` | List all guardrails |
| `POST` | `/api/policies` | Create guardrail |
| `PATCH` | `/api/policies/:id` | Update guardrail (enable/disable, fields) |
| `DELETE` | `/api/policies/:id` | Delete guardrail |
| `POST` | `/api/chat` | Send message; returns SSE stream of agent events |
| `GET` | `/api/conversations` | List conversations |
| `GET` | `/api/conversations/:id` | Messages, events, approvals for one conversation |
| `GET` | `/api/approvals/pending` | Pending approval queue |
| `POST` | `/api/approvals/:id/approve` | Approve a paused tool call |
| `POST` | `/api/approvals/:id/deny` | Deny a paused tool call |
| `GET` | `/api/mcp/health` | MCP server status + discovered tools |
| `POST` | `/api/mcp/servers/:id/reconnect` | Reconnect a failed MCP server |
| `GET` | `/ws` | WebSocket for live `agent` and `policy` events |

### Chat SSE event types

`conversation`, `tool_call`, `tool_blocked`, `approval_required`, `tool_result`, `assistant_message`, `error`, `done`

---

## Database schema (SQLite)

| Table | Purpose |
|-------|---------|
| `policies` | Guardrail rules (type, target, pattern, enabled, …) |
| `conversations` | Chat sessions |
| `messages` | User/assistant message history |
| `events` | Audit log per conversation (tool calls, blocks, etc.) |
| `approvals` | Approval requests with status pending/approved/denied |

---

## Environment variables

Copy `.env.example` to `.env` at the **project root** (the API loads it from there).

```env
# Showcase / deploy (recommended)
LLM_PROVIDER=groq
GROQ_API_KEY=your_key
GROQ_MODEL=llama-3.3-70b-versatile

# Local-only alternative
LLM_PROVIDER=ollama
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_MODEL=llama3.2

DATABASE_PATH=./arkiq.db
SANDBOX_ROOT=./sandbox
PORT=3001
```

| Variable | Description |
|----------|-------------|
| `LLM_PROVIDER` | `groq` (default) or `ollama` |
| `GROQ_API_KEY` | Required when using Groq |
| `GROQ_MODEL` | Groq model id (default `llama-3.3-70b-versatile`) |
| `OLLAMA_BASE_URL` | Ollama API URL |
| `OLLAMA_MODEL` | Ollama model with tool-calling support |
| `DATABASE_PATH` | SQLite file path (resolved relative to project root) |
| `SANDBOX_ROOT` | Physical directory backing virtual `/sandbox/` paths |
| `PORT` | API port (default `3001`) |

---

## Local development

### Prerequisites

- Node.js 22+ (uses built-in `node:sqlite`)
- pnpm 9+
- **Groq API key** (recommended) or Ollama with `ollama pull llama3.2`

### Setup

```bash
pnpm install
pnpm build
cp .env.example .env
# Add GROQ_API_KEY to .env
```

### Run

```bash
# Terminal 1 — API
pnpm --filter @arkiq/agent-api dev

# Terminal 2 — Dashboard
pnpm --filter @arkiq/dashboard dev
```

- Dashboard: http://localhost:5173
- API: http://localhost:3001

Vite dev server proxies `/api` and `/ws` to the API.

### Scripts

```bash
pnpm build      # Build all packages
pnpm test       # Run package tests (policy-engine)
pnpm typecheck  # TypeScript check all packages
pnpm e2e        # Smoke test script
```

---

## Deployment

### API — Render

`render.yaml` defines a free web service:

- Build: `pnpm install && pnpm build`
- Start: `node apps/agent-api/dist/index.js`
- Set `GROQ_API_KEY` in Render dashboard
- Uses `/tmp/sandbox` and `/tmp/arkiq.db` on the instance

### Dashboard — Vercel

Deploy `apps/dashboard`. `vercel.json` rewrites `/api` and `/ws` to the Render API URL. Update the destination hostname if your Render service name differs.

For showcase deployments, use `LLM_PROVIDER=groq` — no local Ollama required.

---

## Dashboard pages

| Page | Purpose |
|------|---------|
| **Guardrails** | View, create, enable/disable, delete policy rules live |
| **Chat** | Talk to the agent; see tool calls, blocks, approvals in real time |
| **Logs** | Browse conversations; inspect messages, events, and approval records |
| **MCP Status** | Server health, tool counts, full discovered tool schemas |

See [DEMO.md](./DEMO.md) for a step-by-step first-time visitor walkthrough with example chat commands.

---

## Security model

- **Path confinement** — sandbox MCP maps virtual `/sandbox/...` to a configurable directory; policy rules add a second layer.
- **Prompt injection mitigation** — argument sanitizer and path validation run at **execution time** on actual tool arguments, not just the user message.
- **Human-in-the-loop** — sensitive tools can require explicit approval before execution.
- **Auditability** — every tool call, block, and approval is persisted in `events` and viewable in Logs.

### Rule conflict resolution

When multiple rules match: `block` > `approval` > `sanitizer` > `validation` > `budget`.

### Edge cases

- **MCP crash** — tool timeout (30s), unhealthy status in MCP page, reconnect endpoint
- **Approver offline** — 60s approval timeout, then deny and agent continues
- **Empty block target** — ignored (does not block all tools)

---

## Extending the project

- **New MCP server** — add an entry to `mcp.config.json`; tools appear automatically after reconnect.
- **New policy type** — extend `packages/policy-engine` and wire UI in `GuardrailsPage.tsx`.
- **New LLM provider** — implement `LlmProvider` in `apps/agent-api/src/llm.ts` and branch in `createLlmProvider()`.

---

## License

Private project — see repository for license details.
# API-Protection
