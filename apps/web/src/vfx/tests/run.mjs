/**
 * 测试入口：node apps/web/src/vfx/tests/run.mjs
 *
 * 为什么用 Vite 的 ssrLoadModule 而不是 vitest：
 * - apps/web 没有 vitest 依赖，为了跑测试去改 package.json / lockfile
 *   会和其它并行分支抢文件（本轮明确不允许改动 vfx 之外的东西）；
 * - Vite 本来就在 apps/web 的依赖里，直接用它转译 TS 是零新增依赖的方案；
 * - 顺便让测试和真实构建走同一套解析规则（含 workspace 包的 TS 源码直出）。
 */
import { createServer } from "vite";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "../../..");

const cases = [
  "/src/vfx/tests/budget.test.ts",
  "/src/vfx/tests/element.test.ts",
  "/src/vfx/tests/trail.test.ts",
  "/src/vfx/tests/manager.test.ts",
  "/src/vfx/tests/noita.test.ts",
  "/src/vfx/tests/hit-atlas.test.ts",
];

const server = await createServer({
  root: webRoot,
  configFile: path.join(webRoot, "vite.config.ts"),
  server: { middlewareMode: true },
  appType: "custom",
  logLevel: "error",
  ssr: { noExternal: [/@spellweft/, /@babylonjs/] },
});

let passed = 0;
let failed = 0;
const failures = [];

try {
  for (const id of cases) {
    const module = await server.ssrLoadModule(id);
    const results = await module.run();
    console.log("\n" + id.replace("/src/vfx/tests/", "▶ "));
    for (const result of results) {
      if (result.ok) {
        passed += 1;
        console.log("  ✔ " + result.name);
      } else {
        failed += 1;
        failures.push({ file: id, ...result });
        console.log("  ✘ " + result.name);
        console.log("    " + String(result.message).split("\n").slice(0, 4).join("\n    "));
      }
    }
  }
} catch (error) {
  console.error("测试加载失败:", error && error.stack ? error.stack : error);
  failed += 1;
}

console.log(`\n合计：${passed} 通过 / ${failed} 失败`);
// 直接退出：Vite 的 middleware server 在 SSR 模块仍在运行时关闭会抛 "invoke was called before connect"
process.exit(failed === 0 ? 0 : 1);
