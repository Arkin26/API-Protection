export type PolicyRuleType =
  | "block_tool"
  | "require_approval"
  | "input_validation"
  | "token_budget"
  | "argument_sanitizer";

export interface PolicyRule {
  id: string;
  name: string;
  type: PolicyRuleType;
  enabled: boolean;
  /** Tool name glob, server id, or field path depending on rule */
  target?: string;
  /** Regex pattern for validation/sanitizer rules */
  pattern?: string;
  /** JSON-path style field for input validation, e.g. arguments.path */
  field?: string;
  /** Max tokens for token_budget */
  maxTokens?: number;
  reason?: string;
  createdAt: string;
}

export interface ToolCallRequest {
  toolName: string;
  serverId: string;
  arguments: Record<string, unknown>;
  conversationId: string;
  tokensUsedSoFar: number;
}

export type PolicyDecision =
  | { action: "allow" }
  | { action: "block"; reason: string; ruleId: string }
  | { action: "require_approval"; reason: string; ruleId: string };

export interface PolicyStoreReader {
  getRules(): PolicyRule[];
}

function globMatch(pattern: string, value: string): boolean {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`).test(value);
}

function getByPath(obj: Record<string, unknown>, fieldPath: string): unknown {
  const parts = fieldPath.split(".");
  let current: unknown = obj;
  for (const part of parts) {
    if (current == null || typeof current !== "object") {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function collectArgumentStrings(args: Record<string, unknown>): string[] {
  const values: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === "string") {
      values.push(value);
    } else if (Array.isArray(value)) {
      value.forEach(walk);
    } else if (value && typeof value === "object") {
      Object.values(value).forEach(walk);
    }
  };
  walk(args);
  return values;
}

const RULE_PRIORITY: Record<PolicyRuleType, number> = {
  block_tool: 0,
  require_approval: 1,
  argument_sanitizer: 2,
  input_validation: 3,
  token_budget: 4,
};

export class PolicyEngine {
  constructor(private readonly store: PolicyStoreReader) {}

  evaluate(req: ToolCallRequest): PolicyDecision {
    const enabledRules = this.store.getRules().filter((rule) => rule.enabled);
    const matches: Array<{ rule: PolicyRule; decision: PolicyDecision }> = [];

    for (const rule of enabledRules) {
      const decision = this.evaluateRule(rule, req);
      if (decision.action !== "allow") {
        matches.push({ rule, decision });
      }
    }

    if (matches.length === 0) {
      return { action: "allow" };
    }

    matches.sort((a, b) => RULE_PRIORITY[a.rule.type] - RULE_PRIORITY[b.rule.type]);
    return matches[0].decision;
  }

  private evaluateRule(rule: PolicyRule, req: ToolCallRequest): PolicyDecision {
    switch (rule.type) {
      case "block_tool": {
        const target = rule.target?.trim() ?? "";
        if (!target) {
          return { action: "allow" };
        }
        const shortToolName = req.toolName.split("__").pop() ?? req.toolName;
        if (globMatch(target, req.toolName) || globMatch(target, shortToolName)) {
          return {
            action: "block",
            reason: rule.reason ?? `Tool blocked by policy: ${rule.name}`,
            ruleId: rule.id,
          };
        }
        return { action: "allow" };
      }
      case "require_approval": {
        const target = rule.target ?? "*";
        if (globMatch(target, req.toolName) || globMatch(target, req.toolName.split("__").pop() ?? "")) {
          return {
            action: "require_approval",
            reason: rule.reason ?? `Approval required by policy: ${rule.name}`,
            ruleId: rule.id,
          };
        }
        return { action: "allow" };
      }
      case "input_validation": {
        const field = rule.field ?? "arguments.path";
        const pattern = rule.pattern ?? "^/sandbox/";
        const pathField = field.replace(/^arguments\./, "");
        const value = getByPath(req.arguments, pathField);
        if (value == null) {
          return { action: "allow" };
        }
        const regex = new RegExp(pattern);
        const values = Array.isArray(value) ? value : [value];
        for (const item of values) {
          if (typeof item === "string" && !regex.test(item)) {
            return {
              action: "block",
              reason: rule.reason ?? `Input validation failed for ${field}`,
              ruleId: rule.id,
            };
          }
        }
        return { action: "allow" };
      }
      case "argument_sanitizer": {
        const pattern = rule.pattern ?? "(\\.\\./|/etc/|/var/|~\\/|\\\\)";
        const regex = new RegExp(pattern, "i");
        for (const value of collectArgumentStrings(req.arguments)) {
          if (regex.test(value)) {
            return {
              action: "block",
              reason: rule.reason ?? `Dangerous argument blocked by sanitizer: ${rule.name}`,
              ruleId: rule.id,
            };
          }
        }
        return { action: "allow" };
      }
      case "token_budget": {
        const maxTokens = rule.maxTokens ?? 50_000;
        if (req.tokensUsedSoFar >= maxTokens) {
          return {
            action: "block",
            reason: rule.reason ?? `Token budget exceeded (${maxTokens})`,
            ruleId: rule.id,
          };
        }
        return { action: "allow" };
      }
      default:
        return { action: "allow" };
    }
  }
}
