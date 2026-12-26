/**
 * 元素档案的纯数据测试（零引擎依赖）。
 *
 * 这里守住「新增元素只需要加一条数据」这个承诺：
 * 容量必须被档位预算夹住、配色必须合法、命中要素引用的预设必须真实存在。
 * 一旦有人手滑写了个不存在的预设 id，这里会立刻失败，而不是等到运行时报错。
 */
import { assert, assertEqual, assertInRange, TestRunner } from "./harness";
import {
  DUST_HIT_STYLE,
  ELEMENT_PROFILES,
  FALLBACK_ELEMENT,
  getElementProfile,
  isKnownElement,
  listElementProfiles,
  profileParticleCost,
  scaleProfileToTier,
} from "../ElementPresets";
import { PARTICLE_PRESETS, TIER_PARTICLE_COST, TIER_PLANS } from "../ParticlePresets";

const ELEMENT_IDS = ["fire", "ice", "lightning", "arcane", "poison"];

export async function run() {
  const runner = new TestRunner();

  runner.test("五个元素都有档案（含 poison），且 id/label 唯一", () => {
    const labels = new Set<string>();
    for (const id of ELEMENT_IDS) {
      const profile = ELEMENT_PROFILES[id];
      assert(Boolean(profile), id + " 必须有档案");
      assertEqual(profile.id, id, "档案 id 必须与键一致");
      assert(profile.label.length > 0, id + " 必须有中文标签");
      labels.add(profile.label);
    }
    assertEqual(labels.size, ELEMENT_IDS.length, "标签不重复");
    assertEqual(listElementProfiles().length, ELEMENT_IDS.length, "listElementProfiles 数量一致");
  });

  runner.test("未知元素退回中性档案，而不是不画", () => {
    assertEqual(isKnownElement("fire"), true, "已知元素");
    assertEqual(isKnownElement("poison"), true, "poison 已是已知元素（游戏数据里已有 spell.thorn / spell.spore）");
    assertEqual(isKnownElement("shadow"), false, "真正未知的元素");
    const fallback = getElementProfile("shadow");
    // 钉死字面值而不是拿 FALLBACK_ELEMENT 去比 FALLBACK_ELEMENT：
    // 后者是恒真断言（把常量改成 "fire" 也照样绿），这正是 V-15 要修的假绿通道。
    assertEqual(FALLBACK_ELEMENT, "arcane", "回退元素就是奥术（字面值钉死）");
    assertEqual(fallback.id, "arcane", "未知元素回退到奥术档案（字面值钉死）");
    assert(fallback.id !== "fire", "绝不能回退成火系：未知元素被画成火球会直接误导玩家");
    assertEqual(fallback, ELEMENT_PROFILES.arcane, "回退返回的就是 arcane 档案本体（不是另一份拷贝）");
  });

  runner.test("每个元素的粒子容量都被档位预算夹住", () => {
    for (const id of ELEMENT_IDS) {
      const profile = ELEMENT_PROFILES[id];
      for (const tier of ["full", "lite", "minimal"] as const) {
        const cost = profileParticleCost(profile, tier);
        assert(
          cost <= TIER_PARTICLE_COST[tier],
          `${id} 在 ${tier} 档的额度不得超过全局预算表（${cost} <= ${TIER_PARTICLE_COST[tier]}）`,
        );
      }
      assert(profileParticleCost(profile, "full") >= profileParticleCost(profile, "lite"), id + " 满配额度不小于轻量");
      assertEqual(profileParticleCost(profile, "minimal"), 0, id + " 核心档不占粒子额度");
    }
  });

  runner.test("低档位真的会降容量与发射率，而不是只改档位名", () => {
    const full = scaleProfileToTier(ELEMENT_PROFILES.fire, "full");
    const lite = scaleProfileToTier(ELEMENT_PROFILES.fire, "lite");
    const minimal = scaleProfileToTier(ELEMENT_PROFILES.fire, "minimal");
    assert(lite.auraCapacity < full.auraCapacity, "轻量档容量更小");
    assert(lite.auraEmitRate < full.auraEmitRate, "轻量档发射率更低");
    assertEqual(lite.sparksCapacity, 0, "轻量档没有次要粒子");
    assertEqual(minimal.auraCapacity, 0, "核心档没有粒子");
    assertEqual(TIER_PLANS.minimal.trailPoints, 0, "核心档不画尾迹");
  });

  runner.test("元素的粒子预设与命中要素都存在（不留死引用）", () => {
    for (const id of ELEMENT_IDS) {
      const profile = ELEMENT_PROFILES[id];
      assert(Boolean(PARTICLE_PRESETS[profile.aura.presetId]), id + " 的主粒子预设必须存在");
      if (profile.sparks) {
        assert(Boolean(PARTICLE_PRESETS[profile.sparks.presetId]), id + " 的次要粒子预设必须存在");
      }
      if (profile.hit.debrisPreset) {
        assert(Boolean(PARTICLE_PRESETS[profile.hit.debrisPreset]), id + " 的命中碎屑预设必须存在");
      }
      assert(profile.hit.debrisCount > 0, id + " 命中碎屑数量必须为正");
      assertInRange(profile.hit.weight, 0.5, 1.5, id + " 命中强度在合理区间");
    }
    assert(Boolean(PARTICLE_PRESETS[DUST_HIT_STYLE.debrisPreset ?? ""]), "尘土命中风格的碎石预设必须存在");
  });

  runner.test("元素之间在观感参数上确实不同（不是同一套换色）", () => {
    const fire = ELEMENT_PROFILES.fire;
    const ice = ELEMENT_PROFILES.ice;
    const lightning = ELEMENT_PROFILES.lightning;
    assertEqual(fire.aura.presetId !== ice.aura.presetId, true, "火与冰用不同粒子预设");
    assert(ice.aura.tailBias < fire.aura.tailBias, "冰雾比火焰更少「逆航向喷射」");
    assert(lightning.trail.jagged > fire.trail.jagged * 3, "闪电的折线抖幅远大于火焰");
    assert(lightning.trail.jaggedRate > fire.trail.jaggedRate * 2, "闪电的折线重播种频率更高");
    assert(lightning.trail.width < fire.trail.width, "电弧比火尾更细");
    assertEqual(ELEMENT_PROFILES.arcane.sparks, null, "奥术只有主粒子（微光）");
  });

  runner.test("尾迹配色停靠点合法：t 递增、首尾 alpha 正确", () => {
    for (const id of ELEMENT_IDS) {
      const stops = ELEMENT_PROFILES[id].trail.colors;
      assert(stops.length >= 3, id + " 尾迹至少三个停靠点");
      assertEqual(stops[stops.length - 1].t, 1, id + " 末尾停靠点在 t=1");
      assertEqual(stops[0].alpha, 0, id + " 尾部完全透明");
      assertEqual(stops[stops.length - 1].alpha, 1, id + " 头部不透明");
      for (let i = 1; i < stops.length; i += 1) {
        assert(stops[i].t > stops[i - 1].t, id + " 停靠点必须按 t 递增");
      }
    }
  });

  return runner.run();
}
