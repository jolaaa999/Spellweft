// Local preview of the packaged static site. Keep this server on loopback.
import { createServer } from "node:http";
import { createReadStream, realpathSync, statSync } from "node:fs";
import { extname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const root = realpathSync(fileURLToPath(new URL("./web/", import.meta.url)));
const address = "127.0.0.1";
const port = 5360;
const origin = "http://" + address + ":" + port;
const types = new Map(Object.entries({
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp",
  ".svg": "image/svg+xml", ".wav": "audio/wav", ".ogg": "audio/ogg",
  ".ico": "image/x-icon", ".mp3": "audio/mpeg", ".woff2": "font/woff2", ".glb": "model/gltf-binary",
}));

const server = createServer((req, res) => {
  const reject = status => { res.writeHead(status); res.end(); };
  if (req.headers.host !== address + ":" + port) return reject(400);
  if (req.method !== "GET" && req.method !== "HEAD") return reject(405);
  try {
    const path = decodeURIComponent(new URL(req.url, origin).pathname);
    if (/[\\:\0]/.test(path)) return reject(400);
    const file = realpathSync(resolve(root, path === "/" ? "index.html" : "." + path));
    const rel = relative(root, file);
    if (isAbsolute(rel) || rel.startsWith("..")) return reject(404);
    const type = types.get(extname(file).toLowerCase());
    if (!type) return reject(404);
    const stat = statSync(file);
    if (!stat.isFile()) return reject(404);
    res.writeHead(200, {
      "Content-Type": type, "Content-Length": stat.size,
      "X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache",
    });
    if (req.method === "HEAD") return res.end();
    const stream = createReadStream(file);
    stream.on("error", () => res.destroy());
    res.on("close", () => stream.destroy());
    stream.pipe(res);
  } catch { reject(404); }
});
server.on("error", e => {
  console.error(e.code === "EADDRINUSE" ? "Port 5360 is in use. Check for another running preview." : e.message);
  process.exitCode = 1;
});
server.listen(port, address, () => {
  console.log("Spellweft  " + origin + "/   (Ctrl+C to stop)");
  if (process.platform === "win32" && process.argv.includes("--open")) {
    const open = spawn("explorer.exe", [origin + "/"], { windowsHide: true, stdio: "ignore" });
    open.on("error", () => console.log("Open " + origin + "/ in your browser."));
    open.unref();
  }
});
