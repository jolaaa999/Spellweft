import { describe, it, expect, vi } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { hud } from "../src/ui/hud";
import ResultOverlay from "../src/ui/ResultOverlay.vue";

vi.mock("../src/hub/state/hubStore", () => ({ hub: { lastSettlement: null, session: { finalized: true }, closing: false, closeError: "" } }));

describe("结算实际耗时", () => {
  it.each(["victory", "gameover"] as const)("%s 超出五分钟也与 HUD 一致", async (phase) => {
    const saved = { phase: hud.phase, elapsedSeconds: hud.elapsedSeconds, stats: hud.stats };
    try {
      Object.assign(hud, { phase, elapsedSeconds: 310, stats: { kills: 1, level: 1, survivedSeconds: 300, finalWand: [] } });
      const html = await renderToString(createSSRApp(ResultOverlay));
      expect(html.match(/5:10/g)).toHaveLength(2);
      expect(hud.stats?.survivedSeconds).toBe(300);
    } finally {
      Object.assign(hud, saved);
    }
  });
});
