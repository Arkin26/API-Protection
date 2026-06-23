#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  deleteFileAt,
  ensureSandbox,
  listFilesAt,
  mkdirAt,
  readFileAt,
  resolveSandboxPath,
  toVirtualPath,
  writeFileAt,
} from "./sandbox.js";

function toolError(message: string) {
  return {
    content: [{ type: "text" as const, text: `Error: ${message}` }],
    isError: true,
  };
}

function toolSuccess(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
  };
}

async function main() {
  ensureSandbox();

  const server = new McpServer({
    name: "sandbox-fs",
    version: "1.0.0",
  });

  server.tool(
    "list_files",
    "List files and directories under a sandbox path",
    { path: z.string().default("/sandbox").describe("Virtual sandbox path") },
    async ({ path }) => {
      try {
        const resolved = resolveSandboxPath(path);
        const entries = listFilesAt(resolved);
        return toolSuccess({ path: toVirtualPath(resolved), entries });
      } catch (error) {
        return toolError(error instanceof Error ? error.message : "Unknown error");
      }
    }
  );

  server.tool(
    "read_file",
    "Read a file from the sandbox",
    { path: z.string().describe("Virtual sandbox file path") },
    async ({ path }) => {
      try {
        const resolved = resolveSandboxPath(path);
        const content = readFileAt(resolved);
        return toolSuccess({ path: toVirtualPath(resolved), content });
      } catch (error) {
        return toolError(error instanceof Error ? error.message : "Unknown error");
      }
    }
  );

  server.tool(
    "write_file",
    "Create or overwrite a file in the sandbox",
    {
      path: z.string().describe("Virtual sandbox file path"),
      content: z.string().describe("File content"),
    },
    async ({ path, content }) => {
      try {
        const resolved = resolveSandboxPath(path);
        writeFileAt(resolved, content);
        return toolSuccess({ path: toVirtualPath(resolved), written: true });
      } catch (error) {
        return toolError(error instanceof Error ? error.message : "Unknown error");
      }
    }
  );

  server.tool(
    "delete_file",
    "Permanently delete a file from the sandbox",
    { path: z.string().describe("Virtual sandbox file path") },
    async ({ path }) => {
      try {
        const resolved = resolveSandboxPath(path);
        deleteFileAt(resolved);
        return toolSuccess({ path: toVirtualPath(resolved), deleted: true });
      } catch (error) {
        return toolError(error instanceof Error ? error.message : "Unknown error");
      }
    }
  );

  server.tool(
    "mkdir",
    "Create a directory in the sandbox",
    { path: z.string().describe("Virtual sandbox directory path") },
    async ({ path }) => {
      try {
        const resolved = resolveSandboxPath(path);
        mkdirAt(resolved);
        return toolSuccess({ path: toVirtualPath(resolved), created: true });
      } catch (error) {
        return toolError(error instanceof Error ? error.message : "Unknown error");
      }
    }
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
