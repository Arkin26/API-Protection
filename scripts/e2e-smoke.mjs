/**
 * End-to-end smoke test for policy hot-reload and MCP discovery.
 * Run with: node scripts/e2e-smoke.mjs
 */
const API = process.env.API_BASE ?? "http://localhost:3001";

async function request(path, init) {
  const response = await fetch(`${API}${path}`, init);
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (!response.ok) {
    throw new Error(`${path} failed: ${response.status} ${text}`);
  }
  return body;
}

async function main() {
  const health = await request("/health");
  console.log("health:", health);

  const mcp = await request("/api/mcp/health");
  console.log(
    "mcp servers:",
    mcp.servers.map((server) => `${server.id}:${server.status}(${server.toolCount})`).join(", ")
  );
  if (!mcp.tools.some((tool) => tool.namespacedName.includes("list_files"))) {
    throw new Error("sandbox-fs tools were not discovered");
  }

  const policies = await request("/api/policies");
  const blockRule = await request("/api/policies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "E2E block delete",
      type: "block_tool",
      enabled: true,
      target: "*delete_file*",
      reason: "E2E test block",
    }),
  });

  const updated = await request(`/api/policies/${blockRule.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled: false }),
  });
  if (updated.enabled !== false) {
    throw new Error("Policy toggle did not apply");
  }

  await request(`/api/policies/${blockRule.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled: true }),
  });

  console.log("policy hot-reload check passed");
  console.log("existing policies:", policies.length);
  console.log("e2e smoke test passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
