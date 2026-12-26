// Run after pnpm -C apps/web build:release. Use a new, empty output path.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const app = join(root, "apps/web");
if (!process.argv[2]) throw Error("Usage: node scripts/package-web.mjs <new-output-folder>");
const dest = resolve(process.argv[2]);
const web = join(dest, "web");
const dist = join(app, "dist");
const html = readFileSync(join(dist, "index.html"), "utf8");
const entry = html.match(/src="\/(assets\/index-[^"]+\.js)"/)?.[1];
if (!entry || !html.includes('<meta name="spellweft-mode" content="release"') || !readFileSync(join(dist, entry)).length) {
  throw Error("Expected a local-profile build. Run pnpm -C apps/web build:release first.");
}
if (existsSync(join(dist, "assets/art/vfx"))) {
  throw Error("Obsolete spell textures found in dist. Rebuild from this worktree.");
}
mkdirSync(dest);
cpSync(dist, web, { recursive: true, errorOnExist: true, force: false });
const notices = join(web, "credits");
mkdirSync(notices);
for (const [source, target] of [
  ["@babylonjs/core/license.md", "babylon-license.md"], ["@babylonjs/core/NOTICE.md", "babylon-notice.md"],
  ["vue/LICENSE", "vue-license.txt"],
]) copyFileSync(join(app, "node_modules", source), join(notices, target));
// 仓库说明使用源码目录，打包后所有资源和许可都跟随静态站点移动。
const credits = readFileSync(join(root, "docs/ASSETS-WEB.md"), "utf8")
  .replaceAll("](public/licenses/", "](")
  .replaceAll("](audio-0.1/ASSET_LICENSES.md)", "](audio-sources.md)")
  .replaceAll("](../apps/web/public/assets/audio/", "](../assets/audio/");
writeFileSync(join(notices, "art-and-sound.md"), credits);
for (const [source, target] of [
  ["docs/audio-0.1/ASSET_LICENSES.md", "audio-sources.md"],
  ["docs/concepts.md", "concepts.md"],
]) copyFileSync(join(root, source), join(notices, target));
copyFileSync(join(root, "scripts/serve-release.mjs"), join(dest, "serve-release.mjs"));
copyFileSync(join(root, "docs/PLAY-WEB.md"), join(dest, "README.md"));
writeFileSync(join(dest, "Play.cmd"), [
  "@echo off", "cd /d \"%~dp0\"", "if exist Spellweft.exe (", "  start \"\" \"%~dp0Spellweft.exe\"", "  exit /b", ")",
  "node serve-release.mjs --open", "if errorlevel 1 pause", "",
].join("\r\n"));

// Package the existing icon bytes without resampling them. Windows accepts a PNG inside an ICO.
function iconFromPng(png) {
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  if (png.readUInt32BE(0) !== 0x89504e47 || width < 1 || width !== height || width > 256)
    throw Error("The launcher icon must be a square PNG up to 256 px.");
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header[6] = header[7] = width % 256;
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(header.length, 18);
  return Buffer.concat([header, png]);
}

// 静态站点也提供同一图标，使纯网页打包和桌面包内的 web 目录一致。
const icon = join(web, "spellweft.ico");
writeFileSync(icon, iconFromPng(readFileSync(join(web, "assets/art/library/icons/mage-avatar.png"))), { flag: "wx" });

if (process.platform === "win32" && !process.argv.includes("--web-only")) {
  const dotnet = join(process.env.SystemRoot ?? "C:\\Windows", "Microsoft.NET");
  const compiler = ["Framework64", "Framework"].map(arch => join(dotnet, arch, "v4.0.30319", "csc.exe")).find(path => existsSync(path));
  if (!compiler) throw Error("Missing .NET Framework C# compiler. Use --web-only for a static distribution.");
  const compiled = spawnSync(compiler, [
    "/nologo", "/target:winexe", "/platform:anycpu", "/optimize+", "/codepage:65001", "/utf8output",
    "/reference:System.Drawing.dll", "/reference:System.Windows.Forms.dll",
    "/win32icon:" + icon, "/out:" + join(dest, "Spellweft.exe"), join(root, "scripts/SpellweftLauncher.cs"),
  ], { stdio: "inherit", windowsHide: true });
  if (compiled.error) throw compiled.error;
  if (compiled.status !== 0) throw Error("Cannot build Spellweft.exe");
}
console.log("Packaged " + dest);
