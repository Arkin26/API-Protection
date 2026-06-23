import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { PolicyRule } from "@arkiq/policy-engine";

export type AppDatabase = DatabaseSync;

export class PolicyStore extends EventEmitter {
  private rules = new Map<string, PolicyRule>();

  constructor(private readonly db: AppDatabase) {
    super();
    this.load();
  }

  private load() {
    const rows = this.db
      .prepare("SELECT * FROM policies ORDER BY created_at ASC")
      .all() as Array<{
      id: string;
      name: string;
      type: PolicyRule["type"];
      enabled: number;
      target: string | null;
      pattern: string | null;
      field: string | null;
      max_tokens: number | null;
      reason: string | null;
      created_at: string;
    }>;

    this.rules.clear();
    for (const row of rows) {
      this.rules.set(row.id, {
        id: row.id,
        name: row.name,
        type: row.type,
        enabled: Boolean(row.enabled),
        target: row.target ?? undefined,
        pattern: row.pattern ?? undefined,
        field: row.field ?? undefined,
        maxTokens: row.max_tokens ?? undefined,
        reason: row.reason ?? undefined,
        createdAt: row.created_at,
      });
    }
  }

  getRules(): PolicyRule[] {
    return [...this.rules.values()];
  }

  getRule(id: string) {
    return this.rules.get(id);
  }

  create(rule: Omit<PolicyRule, "id" | "createdAt">) {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const full: PolicyRule = { ...rule, id, createdAt };
    this.db
      .prepare(
        `INSERT INTO policies (id, name, type, enabled, target, pattern, field, max_tokens, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        full.id,
        full.name,
        full.type,
        full.enabled ? 1 : 0,
        full.target ?? null,
        full.pattern ?? null,
        full.field ?? null,
        full.maxTokens ?? null,
        full.reason ?? null,
        full.createdAt
      );
    this.rules.set(id, full);
    this.emit("policy:updated", full);
    return full;
  }

  update(id: string, patch: Partial<Omit<PolicyRule, "id" | "createdAt">>) {
    const existing = this.rules.get(id);
    if (!existing) {
      throw new Error("Policy not found");
    }
    const definedPatch = Object.fromEntries(
      Object.entries(patch).filter(([, value]) => value !== undefined)
    ) as Partial<Omit<PolicyRule, "id" | "createdAt">>;
    const updated: PolicyRule = { ...existing, ...definedPatch, id, createdAt: existing.createdAt };
    this.db
      .prepare(
        `UPDATE policies SET name=?, type=?, enabled=?, target=?, pattern=?,
         field=?, max_tokens=?, reason=? WHERE id=?`
      )
      .run(
        updated.name,
        updated.type,
        updated.enabled ? 1 : 0,
        updated.target ?? null,
        updated.pattern ?? null,
        updated.field ?? null,
        updated.maxTokens ?? null,
        updated.reason ?? null,
        id
      );
    this.rules.set(id, updated);
    this.emit("policy:updated", updated);
    return updated;
  }

  delete(id: string) {
    this.db.prepare("DELETE FROM policies WHERE id = ?").run(id);
    this.rules.delete(id);
    this.emit("policy:updated", { id });
  }
}

export function initDatabase(dbPath: string) {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS policies (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      target TEXT,
      pattern TEXT,
      field TEXT,
      max_tokens INTEGER,
      reason TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      title TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id)
    );

    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      type TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id)
    );

    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      tool_name TEXT NOT NULL,
      server_id TEXT NOT NULL,
      arguments TEXT NOT NULL,
      status TEXT NOT NULL,
      reason TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );
  `);

  const count = db.prepare("SELECT COUNT(*) as count FROM policies").get() as { count: number };
  if (count.count === 0) {
    const store = new PolicyStore(db);
    store.create({
      name: "Sandbox path validation",
      type: "input_validation",
      enabled: true,
      field: "arguments.path",
      pattern: "^/sandbox/",
      reason: "File paths must stay under /sandbox/",
    });
    store.create({
      name: "Block path traversal",
      type: "argument_sanitizer",
      enabled: true,
      pattern: "(\\.\\./|/etc/|/var/)",
      reason: "Dangerous path patterns are blocked",
    });
    store.create({
      name: "Conversation token budget",
      type: "token_budget",
      enabled: true,
      maxTokens: 50_000,
      reason: "Conversation exceeded token budget",
    });
  }

  return db;
}
