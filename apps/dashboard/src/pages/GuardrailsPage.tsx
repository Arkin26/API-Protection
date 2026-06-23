import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, type PolicyRule } from "../api";

const ruleTypes: PolicyRule["type"][] = [
  "block_tool",
  "require_approval",
  "input_validation",
  "token_budget",
  "argument_sanitizer",
];

const defaultTargetByType: Partial<Record<PolicyRule["type"], string>> = {
  block_tool: "*delete_file*",
  require_approval: "*write_file*",
};

export function GuardrailsPage() {
  const queryClient = useQueryClient();
  const { data: policies = [], isLoading } = useQuery({
    queryKey: ["policies"],
    queryFn: api.getPolicies,
  });

  const [form, setForm] = useState({
    name: "",
    type: "block_tool" as PolicyRule["type"],
    target: "*delete_file*",
    pattern: "",
    field: "arguments.path",
    maxTokens: 50000,
    reason: "",
  });

  const createMutation = useMutation({
    mutationFn: api.createPolicy,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["policies"] }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Partial<PolicyRule> }) => api.updatePolicy(id, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["policies"] }),
  });

  const deleteMutation = useMutation({
    mutationFn: api.deletePolicy,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["policies"] }),
    onError: (error) => {
      window.alert(error instanceof Error ? error.message : "Failed to delete guardrail");
    },
  });

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <section className="card">
        <h2 className="mb-4 text-lg font-semibold">Active guardrails</h2>
        {isLoading ? (
          <p>Loading...</p>
        ) : (
          <div className="space-y-3">
            {policies.map((policy) => (
              <div key={policy.id} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="font-medium">{policy.name}</div>
                    <div className="text-xs text-slate-400">{policy.type}</div>
                    <div className="mt-1 text-sm text-slate-300">
                      {policy.target && <div>Target: {policy.target}</div>}
                      {policy.pattern && <div>Pattern: {policy.pattern}</div>}
                      {policy.field && <div>Field: {policy.field}</div>}
                      {policy.maxTokens && <div>Max tokens: {policy.maxTokens}</div>}
                      {policy.reason && <div>Reason: {policy.reason}</div>}
                    </div>
                  </div>
                  <div className="flex flex-col gap-2">
                    <button
                      className="btn-secondary"
                      onClick={() => updateMutation.mutate({ id: policy.id, body: { enabled: !policy.enabled } })}
                    >
                      {policy.enabled ? "Disable" : "Enable"}
                    </button>
                    <button
                      type="button"
                      className="btn-danger"
                      disabled={deleteMutation.isPending}
                      onClick={() => {
                        if (!window.confirm(`Delete guardrail "${policy.name}"?`)) return;
                        deleteMutation.mutate(policy.id);
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <h2 className="mb-4 text-lg font-semibold">Create rule</h2>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (
              (form.type === "block_tool" || form.type === "require_approval") &&
              !form.target.trim()
            ) {
              return;
            }
            createMutation.mutate({
              name: form.name,
              type: form.type,
              enabled: true,
              target: form.target || undefined,
              pattern: form.pattern || undefined,
              field: form.field || undefined,
              maxTokens: form.type === "token_budget" ? form.maxTokens : undefined,
              reason: form.reason || undefined,
            });
            setForm({
              ...form,
              name: "",
              target: defaultTargetByType[form.type] ?? "",
              pattern: "",
              reason: "",
            });
          }}
        >
          <div>
            <label className="label">Name</label>
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </div>
          <div>
            <label className="label">Type</label>
            <select
              className="input"
              value={form.type}
              onChange={(e) => {
                const type = e.target.value as PolicyRule["type"];
                setForm({
                  ...form,
                  type,
                  target: defaultTargetByType[type] ?? form.target,
                });
              }}
            >
              {ruleTypes.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </div>
          {(form.type === "block_tool" || form.type === "require_approval") && (
            <div>
              <label className="label">Target glob</label>
              <input className="input" placeholder="*delete_file*" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} required />
            </div>
          )}
          {(form.type === "input_validation" || form.type === "argument_sanitizer") && (
            <>
              {form.type === "input_validation" && (
                <div>
                  <label className="label">Field</label>
                  <input className="input" value={form.field} onChange={(e) => setForm({ ...form, field: e.target.value })} />
                </div>
              )}
              <div>
                <label className="label">Pattern</label>
                <input className="input" placeholder="^/sandbox/" value={form.pattern} onChange={(e) => setForm({ ...form, pattern: e.target.value })} />
              </div>
            </>
          )}
          {form.type === "token_budget" && (
            <div>
              <label className="label">Max tokens</label>
              <input className="input" type="number" value={form.maxTokens} onChange={(e) => setForm({ ...form, maxTokens: Number(e.target.value) })} />
            </div>
          )}
          <div>
            <label className="label">Reason</label>
            <input className="input" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
          </div>
          <button className="btn-primary w-full" type="submit">
            Create guardrail
          </button>
        </form>
      </section>
    </div>
  );
}
