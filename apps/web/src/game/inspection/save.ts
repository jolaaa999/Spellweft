import { hud } from "../../ui/hud";
import { dumpSimulationState } from "../save";
import { chipNearPlayer } from "../terrainProbe";
import type { InspectionPort } from "./port";

type Context=Pick<InspectionPort,
  "advanceTicks" | "combat" | "continueRun" | "digNear" | "freeze" | "locationProgress"
  | "markers" | "notify" | "releaseRestoreHold" | "residencyReport" | "saveAndQuit"
  | "saveGate" | "saveService" | "saveTarget" | "startNewRun" | "teleportTo" | "terrainView"
  | "world"
>;

export function saveProbes(host:Context){
  return {
    /**
     * 存档验收钩子（Integration-0.4A）。
     *
     * 只暴露「能触发真实链路」的操作，不提供任何直接改存档数据的手段：
     * saveNow / continueRun 走的都是玩家点按钮时同一条协调器路径。
     * 注意：恢复出来的运行时实例（WorldRuntime / CombatState）不可序列化，
     * 因此这里只回元信息，检查状态请用 digest() / dump() / query 类钩子。
     */
    saves: {
      /** 主菜单当前看到的存档状态 */
      info: async () => {
        const summary = await host.saveService.latestSummary();
        return {
          menu: hud.menu,
          hasSave: hud.menuHasSave,
          menuSaveInfo: hud.menuSaveInfo,
          runId: summary?.runId ?? null,
          revision: summary?.revision ?? null,
          tick: summary?.simulationTick ?? null,
          sizeBytes: summary?.sizeBytes ?? null,
          savedAt: summary?.savedAt ?? null,
          components: host.saveService.componentIds,
        };
      },
      /** 直接走协调器保存（不切菜单），返回结构化报告 */
      saveNow: (reason?: "manual" | "quit" | "auto") => host.saveService.saveNow(reason ?? "manual"),
      /** 走完整 UI 流程：保存并退出 → 回主菜单 */
      saveAndQuit: async () => {
        await host.saveAndQuit();
        return { menu: hud.menu, status: hud.saveStatus };
      },
      /** 走完整 UI 流程：继续冒险（含接管运行时） */
      continueRun: async () => {
        await host.continueRun();
        return { menu: hud.menu, error: hud.menuError, tick: host.combat.run.tick };
      },
      /**
       * 恢复并在「恢复瞬间」停住（Tick 不会往前跑）。
       * 验收脚本用它做严格对照：读到的状态就是存档里的那一刻，
       * 中间不会插入渲染帧（真实玩家路径不等这一下，直接继续玩）。
       */
      continueRunFrozen: async () => {
        await host.continueRun({ keepFrozen: true });
        return { menu: hud.menu, error: hud.menuError, tick: host.combat.run.tick, frozen: host.saveGate.paused };
      },
      unfreeze: () => {
        host.releaseRestoreHold();
        return host.combat.run.tick;
      },
      /**
       * 冻结模拟（精确采样用）。
       * 与「恢复后保持冻结」共用同一个释放通道：验收脚本 freeze 后读状态，
       * 读到的一定是同一 Tick，不会被渲染帧偷跑污染。
       */
      freeze: () => {
        host.releaseRestoreHold();
        host.freeze();
        return host.combat.run.tick;
      },
      frozen: () => host.saveGate.paused,
      /**
       * 原子读取：摘要与全量转储在同一个 JS turn 里取完。
       * 分两次 CDP 求值中间会插入渲染帧，拿到的就是两个不同 Tick 的状态了。
       */
      snapshot: () => ({
        digest: host.saveService.digest(),
        dump: dumpSimulationState(host.saveTarget),
      }),
      /** 底层恢复报告（不含运行时实例，只回元信息） */
      loadLatest: async () => {
        const report = await host.saveService.loadLatest();
        return {
          ok: report.ok,
          code: report.code ?? null,
          message: report.message ?? null,
          tick: report.tick ?? null,
          revision: report.revision ?? null,
          durationMs: report.durationMs,
          warnings: report.warnings,
          hasRestored: Boolean(report.restored),
        };
      },
      startNewRun: () => host.startNewRun(),
      delete: (runId?: string) => host.saveService.deleteSave(runId),
      injectFailure: (
        kind: "quota-exceeded" | "write-failed" | "revision-conflict" | null,
        options?: { times?: number; stage?: "chunks" | "envelope" },
      ) => {
        host.saveService.injectFailure(kind, options);
        return { kind, stage: options?.stage ?? "chunks" };
      },
      /** 权威模拟状态摘要（场景 E 的比对基准） */
      digest: () => host.saveService.digest(),
      /** 全量状态转储（摘要不一致时用它定位第一个差异） */
      dump: () => dumpSimulationState(host.saveTarget),
      /** 按 Tick 数推进模拟（升级自动选项取 offer[0]，两条对照链路完全一致） */
      advanceTicks: (ticks: number): number => host.advanceTicks(ticks),
      /** 挖掉玩家附近一格地形（模拟爆炸破坏），返回该格的单元坐标 */
      digNear: (radius?: number) => host.digNear(radius ?? 3),
      chipNear: () => {
        const stamp = chipNearPlayer(host.world, host.combat.player.position);
        host.terrainView.sync();
        return stamp;
      },
      /**
       * 驻留账目（Integration-0.4B 的核心验收读数）：
       * 常驻/已逐出/已知区块数、逐格字节、暂存压缩字节、网格数、加载与逐出延迟。
       */
      residency: () => host.residencyReport(),
      /** 强制逐出一批（走完整的「先落盘确认再释放」，不是直接抹数据） */
      forceEvict: async (count = 8) => host.world.residency.forceEvict(count),
      /**
       * 加载指定区块（长距离探索验收用）。
       * 必须把「地点发现」也走一遍：否则验收脚本探索出来的世界在账本上是空的，
       * 存档与恢复的摘要会因此不一致——那是脚本制造的差异，不是游戏的问题。
       */
      loadChunk: (chunkX: number, chunkZ: number) => {
        const outcome = host.world.loadChunkNow(chunkX, chunkZ);
        if (outcome !== "blocked" && outcome !== "outside") {
          const activated = host.locationProgress.onChunkLoaded(chunkX, chunkZ);
          if (activated.length > 0) {
            host.notify("发现地点：" + activated.map((location) => location.displayName).join("、"));
          }
        }
        return outcome;
      },
      /** 世界坐标 → 区块坐标（验收脚本要在真实坐标上做断言） */
      chunkOf: (worldX: number, worldZ: number) => host.world.chunkOf(worldX, worldZ),
      /** 区块当前权威校验和（常驻算现值，已逐出用逐出时记录值） */
      checksumOf: (chunkX: number, chunkZ: number) => host.world.knownChunkChecksum(chunkX, chunkZ),
      /** 世界的区块范围（长距离探索不能越界） */
      worldChunks: () => host.world.worldChunks,
      /** 单元坐标 → 世界坐标（验收脚本造传送目标用） */
      cellToWorld: (cellX: number, cellZ: number) => ({
        x: host.world.cellToWorldX(cellX),
        z: host.world.cellToWorldZ(cellZ),
      }),
      /** 一个区块的 span（验收脚本算区块中心用） */
      chunkSpan: () => host.world.grid.layout.chunkSize,
      /** 地点标记健康度：已建标记的区块必须都还常驻（逐出即释放的判据） */
      markerReport: () => ({
        built: host.markers.stats.built,
        total: host.markers.stats.total,
        byKind: host.markers.builtByKind(),
        violations: host.markers.residentViolations(),
      }),
      /** 传送测试入口：先加载 + 校验碰撞，成功才改位置 */
      teleportTo: (worldX: number, worldZ: number) => host.teleportTo(worldX, worldZ),
    },
  };
}
