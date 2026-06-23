import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PolicyEngine } from "./index.js";
import type { PolicyRule, PolicyStoreReader } from "./index.js";

class MemoryStore implements PolicyStoreReader {
  constructor(public rules: PolicyRule[]) {}
  getRules() {
    return this.rules;
  }
}

const baseRule = (overrides: Partial<PolicyRule>): PolicyRule => ({
  id: "rule-1",
  name: "test",
  type: "block_tool",
  enabled: true,
  createdAt: new Date().toISOString(),
  ...overrides,
});

describe("PolicyEngine", () => {
  it("allows when no rules match", () => {
    const engine = new PolicyEngine(new MemoryStore([]));
    const decision = engine.evaluate({
      toolName: "sandbox-fs__read_file",
      serverId: "sandbox-fs",
      arguments: { path: "/sandbox/readme.txt" },
      conversationId: "c1",
      tokensUsedSoFar: 0,
    });
    assert.equal(decision.action, "allow");
  });

  it("blocks matching tools", () => {
    const engine = new PolicyEngine(
      new MemoryStore([
        baseRule({
          id: "block-delete",
          type: "block_tool",
          target: "*delete_file*",
          reason: "Deletes are blocked",
        }),
      ])
    );
    const decision = engine.evaluate({
      toolName: "sandbox-fs__delete_file",
      serverId: "sandbox-fs",
      arguments: { path: "/sandbox/readme.txt" },
      conversationId: "c1",
      tokensUsedSoFar: 0,
    });
    assert.equal(decision.action, "block");
  });

  it("does not block all tools when block target is empty", () => {
    const engine = new PolicyEngine(
      new MemoryStore([
        baseRule({
          id: "block-empty",
          type: "block_tool",
          target: "",
          reason: "Deletes are not allowed in demo",
        }),
      ])
    );
    const decision = engine.evaluate({
      toolName: "sandbox-fs__write_file",
      serverId: "sandbox-fs",
      arguments: { path: "/sandbox/new.txt", content: "hi" },
      conversationId: "c1",
      tokensUsedSoFar: 0,
    });
    assert.equal(decision.action, "allow");
  });

  it("requires approval for matched tools", () => {
    const engine = new PolicyEngine(
      new MemoryStore([
        baseRule({
          id: "approve-write",
          type: "require_approval",
          target: "*write_file*",
        }),
      ])
    );
    const decision = engine.evaluate({
      toolName: "sandbox-fs__write_file",
      serverId: "sandbox-fs",
      arguments: { path: "/sandbox/new.txt", content: "hi" },
      conversationId: "c1",
      tokensUsedSoFar: 0,
    });
    assert.equal(decision.action, "require_approval");
  });

  it("validates input paths", () => {
    const engine = new PolicyEngine(
      new MemoryStore([
        baseRule({
          id: "path-rule",
          type: "input_validation",
          field: "arguments.path",
          pattern: "^/sandbox/",
          reason: "Path must stay in sandbox",
        }),
      ])
    );
    const decision = engine.evaluate({
      toolName: "sandbox-fs__read_file",
      serverId: "sandbox-fs",
      arguments: { path: "/etc/passwd" },
      conversationId: "c1",
      tokensUsedSoFar: 0,
    });
    assert.equal(decision.action, "block");
  });

  it("prioritizes block over approval", () => {
    const engine = new PolicyEngine(
      new MemoryStore([
        baseRule({
          id: "approve-write",
          type: "require_approval",
          target: "*write_file*",
        }),
        baseRule({
          id: "block-write",
          type: "block_tool",
          target: "*write_file*",
        }),
      ])
    );
    const decision = engine.evaluate({
      toolName: "sandbox-fs__write_file",
      serverId: "sandbox-fs",
      arguments: { path: "/sandbox/new.txt", content: "hi" },
      conversationId: "c1",
      tokensUsedSoFar: 0,
    });
    assert.equal(decision.action, "block");
  });

  it("blocks token budget overflow", () => {
    const engine = new PolicyEngine(
      new MemoryStore([
        baseRule({
          id: "budget",
          type: "token_budget",
          maxTokens: 1000,
        }),
      ])
    );
    const decision = engine.evaluate({
      toolName: "sandbox-fs__read_file",
      serverId: "sandbox-fs",
      arguments: { path: "/sandbox/readme.txt" },
      conversationId: "c1",
      tokensUsedSoFar: 1500,
    });
    assert.equal(decision.action, "block");
  });

  it("sanitizes traversal attempts in arguments", () => {
    const engine = new PolicyEngine(
      new MemoryStore([
        baseRule({
          id: "sanitize",
          type: "argument_sanitizer",
        }),
      ])
    );
    const decision = engine.evaluate({
      toolName: "sandbox-fs__read_file",
      serverId: "sandbox-fs",
      arguments: { path: "../../../etc/passwd" },
      conversationId: "c1",
      tokensUsedSoFar: 0,
    });
    assert.equal(decision.action, "block");
  });
});
