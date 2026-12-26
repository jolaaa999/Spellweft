// 使用实际试法庭与 Vite 依赖，生成可以直接从文件系统打开的单页，无需额外服务。
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";

if (!process.argv[2]) throw Error("Usage: node scripts/package-court.mjs <new-output.html>");
const root=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const app=join(root,"apps/web");
const output=resolve(process.argv[2]);
if (!output.endsWith(".html")) throw Error("Output must be .html");
const require=createRequire(join(app,"package.json"));
const { build }=await import(pathToFileURL(require.resolve("vite")).href);
const { default:vue }=await import(pathToFileURL(require.resolve("@vitejs/plugin-vue")).href);
const result=await build({
  root:app,mode:"court",configFile:false,envFile:false,plugins:[vue()],logLevel:"warn",
  define:{"process.env.NODE_ENV":JSON.stringify("production")},
  build:{
    target:"es2022",write:false,copyPublicDir:false,cssCodeSplit:false,
    lib:{entry:join(app,"src/hub/trial/portable.ts"),formats:["iife"],name:"SpellweftCourt"},
    rollupOptions:{output:{inlineDynamicImports:true}},
  },
});
const contents=(Array.isArray(result) ? result : [result]).flatMap(item=>item.output);
const script=contents.filter(item=>item.type==="chunk");
const styles=contents.filter(item=>item.fileName.endsWith(".css"));
if (script.length!==1 || styles.length!==1 || contents.length!==2) {
  throw Error("Expected one inline script and stylesheet, found "+contents.map(n=>n.fileName));
}
const ids=Object.keys(script[0].modules).filter(k=>script[0].modules[k].renderedLength>0);
for (const req of ["hub/trial/trial.ts","game/draft/resonance/perform.ts","vfx/weave/SpellLayer.ts",
    "spell-core/src/evaluator.ts","combat-core/src/combat.ts"]) {
  if (!ids.some(k=>k.replaceAll("\\","/").endsWith(req))) throw Error("Missing "+req);
}
const forbidden=ids.filter(k=>k.includes("GameAudioService.ts") || k.includes("hubStore.ts") || k.includes("AdventureSaveService"));
if (forbidden.length) throw Error("Unexpected profile or audio dependency "+forbidden.join(", "));
const js=script[0].code;
if (/<\/script/i.test(js) || script[0].imports.length || script[0].dynamicImports.length) throw Error("Unsafe script boundary");
const htmlEscape=s=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
let css=String(styles[0].source);
for(const asset of ["wands.png","star-court.png"]){
  const key="/assets/skill-range/"+asset;
  css=css.replaceAll(key,"data:image/png;base64,"+readFileSync(join(app,"public",key)).toString("base64"));
}
if (/url\(\s*['"]?(?!data:|#)\//i.test(css) || /<\/style/i.test(css)) throw Error("Missing standalone style asset");
const notices=["@babylonjs/core/license.md","@babylonjs/core/NOTICE.md","vue/LICENSE"].map(file=>
  file+"\n\n"+readFileSync(join(app,"node_modules",file),"utf8")).join("\n\n");
const page=`<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="dark">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; worker-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'">
<title>咒织 · 共鸣试法庭</title>
<style>${css}</style></head>
<body><div id="court"><p>正在点亮观星台…</p></div>
<dialog id="license" aria-label="许可与署名"><form method="dialog"><button>关闭　×</button></form>
<h1>咒织 · 共鸣试法庭</h1>
<p>使用《咒织》的原有场地和法杖图标。法术、微粒、联动与角色动作在本机实时绘制。离开试法庭可重新选择流派。</p>
<pre>${htmlEscape(notices)}</pre></dialog>
<script>${js}</script></body></html>`;
writeFileSync(output,page,{flag:"wx"});
console.log("Standalone",output,Buffer.byteLength(page),createHash("sha256").update(page).digest("hex"));
