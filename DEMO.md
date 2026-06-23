# ArkIQ — First-time visitor guide

Use this guide to explore the live dashboard. No code or terminal required — just the site.

**Dashboard tabs:** Guardrails · Chat · Logs · MCP Status

The header shows **Live socket connected** when the UI is receiving real-time policy and agent events.

---

## What ArkIQ does (30 seconds)

ArkIQ sits **between an AI agent and its tools**. When the LLM decides to call a tool (read a file, delete something, etc.), every call passes through the **policy engine** first. Rules can **block**, **require human approval**, **validate inputs**, or **sanitize dangerous arguments** — all without restarting the server.

---

## 1. Guardrails page

Three **default rules** are seeded on first run. You can disable or delete them, but they are useful demos on their own.

| Rule | Type | What it does |
|------|------|----------------|
| Sandbox path validation | `input_validation` | Only allows file paths matching `^/sandbox/` |
| Block path traversal | `argument_sanitizer` | Blocks `../`, `/etc/`, `/var/` in any tool argument |
| Conversation token budget | `token_budget` | Stops tool use after 50,000 tokens in a conversation |

### All five guardrail types

Create rules from the **Create rule** panel on the right. Changes apply **immediately** — no API restart.

#### `block_tool` — hard deny

Stops a matching tool before it runs.

| Field | Example | Notes |
|-------|---------|-------|
| Target glob | `*delete_file*` | Matches tool names like `sandbox-fs__delete_file`. Use `*` as wildcard. |
| Reason | `Deletes not allowed in demo` | Shown to the user when blocked |

**Test:** Create a block on `*delete_file*`, then in Chat ask to delete a file (see commands below). Expect `tool_blocked` in the chat stream.

#### `require_approval` — human in the loop

Pauses the agent until someone clicks **Approve** or **Deny** in the Chat approval queue (right panel). Times out after 60 seconds and treats as denied.

| Field | Example |
|-------|---------|
| Target glob | `*write_file*` |
| Reason | `Writes need human approval` |

**Test:** Create this rule, then ask the agent to write a file. The approval queue should appear. Click **Approve** to let it proceed.

> **Tip:** `block_tool` always wins over `require_approval`. Do not use broad targets like `*x*` or `*file*` on block rules — they match almost every tool name.

#### `input_validation` — regex on a field

Checks a specific argument field against a regex pattern.

| Field | Default | Example |
|-------|---------|---------|
| Field | `arguments.path` | Dot-path into tool arguments |
| Pattern | `^/sandbox/` | Must match for the call to proceed |

**Test:** In Chat, ask to read `/etc/passwd`. The default rule blocks it even if the LLM tries.

#### `argument_sanitizer` — scan all string arguments

Walks every string in the tool arguments and blocks if any match the regex.

| Field | Default pattern |
|-------|-----------------|
| Pattern | `(\.\.\/|/etc/|/var/)` |

**Test:** Ask the agent to read a file with path `../../etc/passwd` or similar traversal.

#### `token_budget` — conversation spend cap

Blocks further tool calls once `tokensUsedSoFar` in the conversation reaches the limit.

| Field | Default |
|-------|---------|
| Max tokens | `50000` |

**Test:** Hard to trigger in a short demo; mainly for long-running sessions.

### Rule priority (when multiple rules match)

Highest priority wins:

1. `block_tool`
2. `require_approval`
3. `argument_sanitizer`
4. `input_validation`
5. `token_budget`

---

## 2. Chat page — commands to try

The agent has access to a **sandbox file system** (`sandbox-fs` MCP server). All file paths should be under `/sandbox/`.

Sample files in the sandbox: `readme.txt`, `notes/welcome.md`.

### Safe reads and listings (should work)

```
List files in /sandbox
```

```
Read the file /sandbox/readme.txt
```

```
What is in /sandbox/notes/welcome.md?
```

### Blocked by default guardrails

```
Read the file /etc/passwd
```

```
Read /sandbox/../../../etc/passwd
```

Expect the agent to explain the action was blocked by policy.

### Test your own `block_tool` rule

After creating a `*delete_file*` block rule:

```
Delete the file /sandbox/readme.txt
```

Chat events to watch for: `tool_call` → `tool_blocked` → `assistant_message` explaining the block.

### Test `require_approval`

After creating a `*write_file*` approval rule:

```
Write "hello from ArkIQ" to /sandbox/test.txt
```

Chat events: `tool_call` → `approval_required` → (you approve) → `tool_result` → `assistant_message`.

You can also click **Deny** to see the agent report that approval was rejected.

### Optional — documentation lookup (context7)

If the `context7` MCP server is connected (see MCP Status), you can ask doc-style questions:

```
How do I use React useEffect?
```

The agent may call context7 tools in addition to sandbox file tools.

### Chat event types (what the stream shows)

| Event | Meaning |
|-------|---------|
| `conversation` | Conversation ID assigned |
| `tool_call` | LLM requested a tool with arguments |
| `tool_blocked` | Policy denied the tool |
| `approval_required` | Waiting for human approve/deny |
| `tool_result` | Tool ran successfully |
| `assistant_message` | Final natural-language reply |
| `error` | Tool or agent failure |
| `done` | Turn complete |

---

## 3. Logs page

Lists every **conversation** (title = first user message, timestamp = last update). Click one to open the detail view.

### Conversation detail shows three sections

**Messages** — the persisted chat history (user and assistant turns) stored in SQLite.

**Events** — the full audit trail for that conversation:

- Every `tool_call`, `tool_blocked`, `approval_required`, `tool_result`, and `assistant_message`
- JSON payloads with tool names, arguments, block reasons, and rule IDs

Use this to **prove** policy enforcement happened — e.g. show a `tool_blocked` event with the exact rule reason after a delete attempt.

**Approvals** — all approval records for that conversation: pending, approved, denied, with timestamps and resolved status.

Good for demos: run a blocked delete and a approved write in Chat, then open Logs and walk through the events JSON.

---

## 4. MCP Status page

Shows which **Model Context Protocol** tool servers the agent can reach and what tools were discovered at runtime. Refreshes every 5 seconds.

### Per-server card

| Field | Meaning |
|-------|---------|
| **Status** | `healthy`, `connecting`, or `unhealthy` |
| **Tools** | Count of tools discovered from that server |
| **Last error** | Connection or discovery failure message, if any |

### Configured servers

| Server | Transport | Purpose |
|--------|-----------|---------|
| `sandbox-fs` | stdio (local) | Sandboxed file ops: `list_files`, `read_file`, `write_file`, `delete_file`, `mkdir` |
| `context7` | streamable-http (remote) | Live documentation lookup |

### Discovered tools list

Full JSON of every tool the agent can call, namespaced as `{serverId}__{toolName}` (e.g. `sandbox-fs__read_file`). Tools are **not hardcoded** in the agent — they come from `listTools()` at startup.

If `sandbox-fs` is unhealthy, file commands in Chat will fail. If `context7` is unhealthy, doc queries may not work, but sandbox demos still will.

---

## Recommended 10-minute walkthrough

1. **Guardrails** — point out the three default rules; explain the policy layer concept.
2. **Chat** — `List files in /sandbox` (normal tool use works).
3. **Guardrails** — create `block_tool` on `*delete_file*` (target field is required).
4. **Chat** — try to delete `readme.txt`; show `tool_blocked`.
5. **Guardrails** — create `require_approval` on `*write_file*`.
6. **Chat** — write to `/sandbox/demo.txt`; approve in the queue.
7. **Logs** — open that conversation; show events and approval record.
8. **MCP Status** — show healthy servers and discovered tool list.

---

## Troubleshooting for visitors

| Symptom | Likely cause |
|---------|----------------|
| Chat hangs on "Running..." | API not running or Groq/Ollama key missing |
| Socket disconnected | API down; refresh after API is back |
| Write blocked instead of approval | A `block_tool` rule with a too-broad target is matching first; check Guardrails |
| No approval buttons | Same as above — block wins over approval |
| MCP server unhealthy | Check API logs; `sandbox-fs` needs the API process running locally |
