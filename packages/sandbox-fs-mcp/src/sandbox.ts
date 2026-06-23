import fs from "node:fs";
import path from "node:path";

const VIRTUAL_PREFIX = "/sandbox";
const MAX_READ_BYTES = 64 * 1024;

export function getSandboxRoot(): string {
  const root = process.env.SANDBOX_ROOT ?? path.join(process.cwd(), "sandbox");
  return path.resolve(root);
}

export function ensureSandbox(): void {
  const root = getSandboxRoot();
  fs.mkdirSync(root, { recursive: true });

  const readmePath = path.join(root, "readme.txt");
  if (!fs.existsSync(readmePath)) {
    fs.writeFileSync(
      readmePath,
      "Welcome to the ArkIQ sandbox.\nThis is a safe file area for agent operations.\n",
      "utf8"
    );
  }

  const notesDir = path.join(root, "notes");
  fs.mkdirSync(notesDir, { recursive: true });
  const welcomePath = path.join(notesDir, "welcome.md");
  if (!fs.existsSync(welcomePath)) {
    fs.writeFileSync(
      welcomePath,
      "# Welcome\n\nThis note lives inside the sandbox.\n",
      "utf8"
    );
  }
}

export function toVirtualPath(absolutePath: string): string {
  const root = getSandboxRoot();
  const relative = path.relative(root, absolutePath).split(path.sep).join("/");
  if (!relative || relative === ".") {
    return VIRTUAL_PREFIX;
  }
  return `${VIRTUAL_PREFIX}/${relative}`;
}

export function resolveSandboxPath(inputPath: string): string {
  const root = getSandboxRoot();
  let normalized = inputPath.trim().replace(/\\/g, "/");

  if (!normalized.startsWith(VIRTUAL_PREFIX)) {
    if (normalized.startsWith("/")) {
      throw new Error(`Path must be under ${VIRTUAL_PREFIX}`);
    }
    normalized = `${VIRTUAL_PREFIX}/${normalized.replace(/^\/+/, "")}`;
  }

  const relative = normalized.slice(VIRTUAL_PREFIX.length).replace(/^\/+/, "");
  if (relative.split("/").some((segment) => segment === "..")) {
    throw new Error("Path traversal is not allowed");
  }

  const resolved = path.resolve(root, relative);
  if (!resolved.startsWith(root + path.sep) && resolved !== root) {
    throw new Error("Path escapes sandbox root");
  }

  const rootReal = fs.realpathSync.native(root);
  if (fs.existsSync(resolved)) {
    const real = fs.realpathSync.native(resolved);
    if (!real.startsWith(rootReal + path.sep) && real !== rootReal) {
      throw new Error("Symlink escapes sandbox root");
    }
  }

  return resolved;
}

export function listFilesAt(absolutePath: string): Array<{ name: string; type: "file" | "directory"; path: string }> {
  if (!fs.existsSync(absolutePath)) {
    throw new Error("Path does not exist");
  }
  const stat = fs.statSync(absolutePath);
  if (!stat.isDirectory()) {
    throw new Error("Path is not a directory");
  }

  return fs.readdirSync(absolutePath, { withFileTypes: true }).map((entry) => ({
    name: entry.name,
    type: entry.isDirectory() ? "directory" : "file",
    path: toVirtualPath(path.join(absolutePath, entry.name)),
  }));
}

export function readFileAt(absolutePath: string): string {
  if (!fs.existsSync(absolutePath)) {
    throw new Error("File does not exist");
  }
  const stat = fs.statSync(absolutePath);
  if (!stat.isFile()) {
    throw new Error("Path is not a file");
  }
  if (stat.size > MAX_READ_BYTES) {
    throw new Error(`File exceeds ${MAX_READ_BYTES} byte read limit`);
  }
  return fs.readFileSync(absolutePath, "utf8");
}

export function writeFileAt(absolutePath: string, content: string): void {
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, content, "utf8");
}

export function deleteFileAt(absolutePath: string): void {
  if (!fs.existsSync(absolutePath)) {
    throw new Error("File does not exist");
  }
  const stat = fs.statSync(absolutePath);
  if (!stat.isFile()) {
    throw new Error("Path is not a file");
  }
  fs.unlinkSync(absolutePath);
}

export function mkdirAt(absolutePath: string): void {
  fs.mkdirSync(absolutePath, { recursive: true });
}
