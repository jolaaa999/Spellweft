import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

/**
 * VFX 的 `src/vfx/tests/*.test.ts` 是 node 直跑的脚本（入口 src/vfx/tests/run.mjs），
 * 内部没有 describe/it；被 vitest 默认 glob 收集后会整体报 "No test suite found"，
 * 让 `pnpm -r test` 变红。这里显式排除，VFX 覆盖仍由它自己的 runner 负责。
 */
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      exclude: ["**/node_modules/**", "**/dist/**", "src/vfx/tests/**"],
    },
  }),
);
