// Rebuild the self-contained illustrated reference from the published Spellweft source.
// Run node tools/resonance/rebuild.mjs <new-output.html> from the project root.
import fs from "node:fs";
import {basename,dirname,resolve,join} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {createRequire} from "node:module";
import {createHash} from "node:crypto";
const here=dirname(fileURLToPath(import.meta.url)), root=resolve(here,"../.."),app=join(root,"apps/web");
const read=p=>fs.readFileSync(p,"utf8"),hash=b=>createHash("sha256").update(b).digest("hex");
const save=(p,b)=>fs.writeFileSync(p,b,{flag:"wx"});
const target=resolve(process.argv[2]||"");
if(!target.endsWith(".html")||fs.existsSync(target)||fs.existsSync(target.slice(0,-5)+".json")) throw Error("Choose a new output HTML path");
const req=createRequire(join(app,"package.json"));
const source=join(app,"src");
const es=createRequire(req.resolve("vite"))("esbuild");
const probe=es.buildSync({
  platform:"node",format:"cjs",bundle:true,write:false,target:"node22",
  define:{"import.meta.env.DEV":"false","import.meta.env.MODE":'"court"'},
  alias:{"@web":source},
  stdin:{contents:read(join(here,"examples.js"))+"\nreturnSamples(examples.map(x=>[measure(x),measure(x,[x.giftsList[0]])]));",loader:"js",resolveDir:app},
});
let measurements;
new Function("require","exports","module","returnSamples",probe.outputFiles[0].text)(req,{},{exports:{}},m=>measurements=m);
const unmatched=measurements.filter(([on,off])=>!on.enabled||on.emitted<=0||off.enabled||off.emitted>0);
console.log("Checked",measurements.length,"in-game comparisons. Unmatched",unmatched.length);
if(unmatched.length || measurements.length!==35) throw Error(JSON.stringify(unmatched));
const {build}=await import(pathToFileURL(req.resolve("vite")).href);
const {default:vue}=await import(pathToFileURL(req.resolve("@vitejs/plugin-vue")).href);
const out=await build({
  root:app,mode:"court",configFile:false,envFile:false,plugins:[vue()],logLevel:"warn",
  resolve:{alias:{"@web":source,vue:req.resolve("vue/dist/vue.runtime.esm-bundler.js")}},
  define:{"process.env.NODE_ENV":JSON.stringify("production")},
  build:{target:"es2022",write:false,copyPublicDir:false,cssCodeSplit:false,
    lib:{entry:join(here,"folio-entry.js"),formats:["iife"],name:"SpellweftChords"},
    rollupOptions:{output:{inlineDynamicImports:true}}},
});
const files=(Array.isArray(out)?out:[out]).flatMap(r=>r.output);
const code=files.find(x=>x.type==="chunk"),style=files.find(x=>x.fileName.endsWith(".css"));
if (files.length!==2 || code.dynamicImports.length || code.imports.length || !style) throw Error(files.map(x=>x.fileName).join(" "));
const used=Object.keys(code.modules).filter(k=>code.modules[k].renderedLength>0).map(k=>k.replaceAll("\\","/"));
for(const k of ["/hub/trial/trialScene.ts","/game/draft/resonance/perform.ts","/game/draft/resonance/score.ts","/vfx/weave/SpellLayer.ts",
  "/combat-core/src/combat.ts","/spell-core/src/evaluator.ts"])if(!used.some(s=>s.endsWith(k)))throw Error(k);
if(used.some(s=>s.endsWith("GameAudioService.ts")||s.endsWith("hubStore.ts")||s.endsWith("game/save/service.ts"))) throw Error("Unexpected service");
const bg=fs.readFileSync(join(app,"public/assets/skill-range/star-court.png"));
const css=String(style.source)+'\n.viewport{background-image:url("data:image/png;base64,'+bg.toString("base64")+'");background-size:cover;background-position:center}';
if(!css.includes("data:image/png;base64,")||css.includes("__PLAZA__")||/<\/style/i.test(css)||/<\/script/i.test(code.code))throw Error("Unexpected sheet or entry");
const notices=["@babylonjs/core/license.md","@babylonjs/core/NOTICE.md","vue/LICENSE"].map(file=>file+"\n\n"+read(join(app,"node_modules",file))).join("\n\n")
  .replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const html=`<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src blob: data:; font-src data:; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="color-scheme" content="dark"><title>咒织 · 共鸣图鉴</title>
<style>${css}</style></head>
<body><div id="app"><p>正在整理星图…</p></div><div id="notices" hidden>${notices}</div><script>${code.code}</script>
</body></html>`;
save(target,html);
const version=basename(target).match(/(?:^|[-_])(RC\d+)(?=\.html$)/i)?.[1].toUpperCase() ?? "local";
const summary={hash:hash(html),bytes:Buffer.byteLength(html),version,simulatedSeconds:8,
 tests:measurements.map(([linked,comparison])=>({linked,comparison})),gameModules:used.filter(s=>s.startsWith(source.replaceAll("\\","/")+"/")).length};
save(target.slice(0,-5)+".json",JSON.stringify(summary,null,2));
console.log(summary.hash,summary.bytes,summary.gameModules);
