import vue from "@vitejs/plugin-vue";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { defineConfig, type Plugin, type ResolvedConfig } from "vite";

// 公开资源目录还为历史回归保留首版命中素材。只从发行输出排除，不删除原件。
function proceduralEffects(): Plugin {
  let config: ResolvedConfig;
  return {
    name: "spellweft-procedural-effects",
    apply: "build",
    configResolved(resolved) { config = resolved; },
    generateBundle(_options, output) {
      for (const file of Object.values(output)) {
        if (file.type !== "chunk") continue;
        for (const id of Object.keys(file.modules)) {
          const path = id.replaceAll("\\", "/").split("?")[0];
          if (/\/src\/(?:vfx\/(?:hit\/|tests\/|VfxPool\.ts|ParticlePresets\.ts|ImpactVfx\.ts|ProjectileVfx\.ts|noita\/)|game\/(?:spellVfx\.ts|vfx\/))/.test(path)) {
            this.error("战斗构建意外依赖历史粒子或图集模块 " + path);
          }
        }
      }
    },
    writeBundle(options) {
      const source = config.publicDir;
      if (!source || !options.dir) return;
      const target = resolve(config.root, options.dir);
      const sprites = join(source, "assets/art/vfx");
      const oldRewards = join(source, "assets/art/ui/weaver-rewards.png");
      const manifest = join(source, "assets/art/manifest.json");
      cpSync(source, target, {
        recursive: true, force: false, dereference: false,
        filter: (path) => {
          const absolute = resolve(path);
          return absolute !== sprites && absolute !== oldRewards && absolute !== manifest;
        },
      });
      const art = JSON.parse(readFileSync(manifest, "utf8"));
      for (const [key, atlas] of Object.entries(art.atlases as Record<string, { file: string }>)) {
        if (atlas.file.startsWith("vfx/")) delete art.atlases[key];
      }
      writeFileSync(join(target, "assets/art/manifest.json"), JSON.stringify(art));
    },
  };
}

export default defineConfig({
  plugins: [vue(), proceduralEffects()],
  // 工作区内的包直接导出 TypeScript 源码，交给 Vite 转译。
  // 因此必须阻止依赖预打包把它们当成 node_modules 里的成品 JS 处理。
  optimizeDeps: {
    exclude: [
      "@spellweft/spell-core",
      "@spellweft/combat-core",
      "@spellweft/game-data",
      "@spellweft/world-runtime",
      "@spellweft/world-core",
      "@spellweft/worldgen-core",
      "@spellweft/progression-core",
      "@spellweft/save-core",
    ],
  },
  server: {
    port: 5173,
    strictPort: false,
  },
  build: {
    target: "es2022",
    copyPublicDir: false,
  },
});
