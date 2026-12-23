import { randomUUID } from "node:crypto";
import { closeSync, constants, createReadStream, fstatSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Readable } from "node:stream";

export function isWithin(root: string, path: string) {
  const rel = relative(root, path);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

// Existing folders have one path for window and process keys, even when opened through a symlink.
export function realFolder(path: string | undefined): string | undefined {
  if (typeof path !== "string" || !path) return undefined;
  try {
    const real = realpathSync.native(path);
    return statSync(real).isDirectory() ? real : undefined;
  } catch { return undefined; }
}

export function sameDirectory(first: string, second: string) {
  if (!isAbsolute(first) || !isAbsolute(second)) return false;
  try { return relative(realpathSync.native(first), realpathSync.native(second)) === ""; }
  catch { return false; }
}

// Bind the checked path to the opened regular file. Compare again before using the descriptor.
function openRegularFile(root: string, path: string, followLinks: boolean): number | undefined {
  let fd: number | undefined;
  try {
    if (!isWithin(root, path) || realpathSync.native(root) !== root) return undefined;
    const file = realpathSync.native(path);
    if (!isWithin(root, file) || (!followLinks && file !== path) || !lstatSync(file).isFile()) return undefined;
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const opened = fstatSync(fd);
    const current = lstatSync(file);
    if (realpathSync.native(file) !== file || !opened.isFile() || !current.isFile() ||
        opened.dev !== current.dev || opened.ino !== current.ino) {
      closeSync(fd);
      return undefined;
    }
    return fd;
  } catch {
    if (fd !== undefined) closeSync(fd);
    return undefined;
  }
}

export function readSessionFile(root: string, file: string) {
  const fd = openRegularFile(root, file, false);
  if (fd === undefined) return undefined;
  try { return readFileSync(fd, "utf8"); } finally { closeSync(fd); }
}

export function replaceSessionFile(file: string, text: string) {
  const temp = join(dirname(file), `.${randomUUID()}.tmp`);
  const parent = dirname(file);
  if (realpathSync.native(parent) !== parent) throw new Error("The session folder changed.");
  const fd = openSync(temp, "wx", 0o600);
  try {
    try { writeFileSync(fd, text); } finally { closeSync(fd); }
    if (realpathSync.native(parent) !== parent) throw new Error("The session folder changed.");
    renameSync(temp, file);
  } finally {
    if (realpathSync.native(parent) === parent) rmSync(temp, { force: true });
  }
}

const TYPES: Record<string, string> = {
  ".html": "text/html", ".htm": "text/html", ".css": "text/css",
  ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json",
  ".txt": "text/plain", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".wasm": "application/wasm",
  ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".mp4": "video/mp4", ".webm": "video/webm",
};

export function previewFileResponse(root: string, pathname: string, method: string) {
  if (method !== "GET" && method !== "HEAD") return new Response(null, { status: 405 });
  let path: string;
  try {
    const parts = pathname.slice(1).split("/").map(decodeURIComponent);
    if (!pathname.startsWith("/") || parts.some((part) => /[/\\:\0]/.test(part))) return new Response(null, { status: 400 });
    if (!parts.at(-1)) parts[parts.length - 1] = "index.html";
    path = resolve(root, ...parts);
  } catch {
    return new Response(null, { status: 400 });
  }
  const fd = openRegularFile(root, path, true);
  if (fd === undefined) return new Response(null, { status: 404 });
  const headers = {
    "Content-Type": TYPES[extname(path).toLowerCase()] ?? "application/octet-stream",
    "Content-Security-Policy": "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
  };
  if (method === "HEAD") {
    closeSync(fd);
    return new Response(null, { headers });
  }
  return new Response(Readable.toWeb(createReadStream(path, { fd })) as ReadableStream<Uint8Array>, { headers });
}
