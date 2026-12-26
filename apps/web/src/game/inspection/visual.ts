import { findAutoTarget,castOriginOf,spawnSkillProjectile } from "@spellweft/combat-core";
import { biomePropAudit } from "../propBiomes";
import { FolioActors } from "../visual/folio/actors";
import type { InspectionPort } from "./port";

type Context=Pick<InspectionPort,
  "art" | "audio" | "characterSystem" | "characters" | "combat" | "materials" | "props"
  | "terrainView" | "vfx" | "vfxError" | "worldBridge"
>;

export function visualProbes(host:Context){
  return {
    /**
     * 角色渲染位置 vs 权威位置（Art-Fix-0.4 位置突变场景的回归判据）。
     * 表现层用指数平滑跟随权威坐标，传送/重生这类瞬变必须**首帧对齐**；
     * 这个钩子让验收能直接在渲染帧里量偏差，而不是靠肉眼看截图（ISSUE-20261029-049）。
     * 只读，不参与任何游戏逻辑。
     */
    /** animated = 逐帧动画层；static = 退回旧静态精灵层；none = 几何体占位 */
    characterSystem: () => host.characterSystem(),
    folio: () => host.characters instanceof FolioActors ? host.characters.debug : null,
    characterRender: () => {
      const render = host.characters?.getPlayerPosition() ?? null;
      const authoritative = host.combat.player.position;
      if (!render) return { render: null, auth: { x: authoritative.x, z: authoritative.z }, dev: null };
      return {
        render: { x: render.x, z: render.z },
        auth: { x: authoritative.x, z: authoritative.z },
        dev: Math.hypot(render.x - authoritative.x, render.z - authoritative.z),
      };
    },
    /** 美术接入状态：浏览器验收直接读这里，不靠截图猜 */
    /** 群系 → 道具图集/白名单自检（美术接入验收看这里，不用截图猜） */
    propBiomes: () => biomePropAudit(),
    // DEV-only 只读：道具散布各环节计数（定位"图元不出现"用，不进正式 UI）
    propStats: () => host.props?.debugStats() ?? null,
    // 计数仅来自本局实际输入和已提交的绘制批次。
    vfx: () => host.vfx?.getStats() ?? null,
    vfxStats: () => host.vfx?.getStats() ?? null,
    vfxInfo: () => ({ search: window.location.search, hasVfx: host.vfx !== null, error: host.vfxError }),
    /**
     * DEV-only 探针：按元素发一颗**真实**投射物（combat-core 的 spawnSkillProjectile 生产路径），
     * 用来验收火焰、冰霜、雷电和爆炸的实际事件、几何和运动。
     * 注意：这里只负责制造一次真实命中，不直接调用任何 VFX 接口，也不改伤害/元素/反应规则。
     */
    vfxProbe: (element: string, withExplosion = false, damage = 6) => {
    const target = findAutoTarget(host.combat);
    const origin = castOriginOf(host.combat, 1.2);
    let dx = 0;
    let dy = 0;
    let dz = 1;
    if (target) {
      dx = target.position.x - origin.x;
      dy = target.position.y + 0.4 - origin.y;
      dz = target.position.z - origin.z;
    }
    const len = Math.hypot(dx, dy, dz) || 1;
    spawnSkillProjectile(host.combat, {
      spellId: "dev.vfx-probe",
      element: element as Parameters<typeof spawnSkillProjectile>[1]["element"],
      origin,
      direction: { x: dx / len, y: dy / len, z: dz / len },
      speed: 48,
      damage,
      radius: 0.35,
      lifetime: 1.6,
      explosion: withExplosion ? { radius: 2.2, damage: 10, falloff: 0.5 } : null,
    });
    return { ok: true, hasTarget: Boolean(target) };
    },
    art: () => ({
      loaded: host.art !== null,
      materials: host.materials !== null,
      characters: host.characters !== null,
      props: host.props?.count ?? 0,
      terrainMeshes: host.terrainView.stats,
    }),
    /** 音频状态快照（Game Audio 0.1 验收：解锁/总线/音乐/并发/播放计数） */
    audio: () => host.audio.getDebugState(),
    audioDrops: () => host.audio.getDropReasons(),
    audioClips: () => host.audio.getClipDiagnostics(),
    /** 离线渲染单个音效并返回音色指纹（不经过扬声器，可在无头浏览器里验收） */
    audioRender: (id: string) => host.audio.renderSoundOffline(id as Parameters<typeof host.audio.renderSoundOffline>[0]),
    /** 地形破坏反馈汇总（Integration-World-0.1 验收：碎石/扬尘是否真的由 World 事件驱动） */
    terrainFeedback: () => host.worldBridge.stats,
  };
}
