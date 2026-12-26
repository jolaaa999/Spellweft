<script setup lang="ts">
import { spellIconUrl } from "../game/spellIcons";
import { manaLabel } from "../game/spellReadout";
import type { HudPreviewProjectile } from "./hud";

/**
 * 递归渲染「投射物 → 触发载荷 → 更深载荷」的层级。
 * 深度上限由 Spell Core 的执行预算保证（默认最深 4 层），所以这里不需要额外防护。
 */
defineOptions({ name: "PreviewTree" });

withDefaults(defineProps<{ projectiles: HudPreviewProjectile[]; depth?: number }>(), { depth: 0 });

/** 元素中文名：预览里用文字 + 颜色双重区分，色盲玩家也能读 */
const ELEMENT_LABELS: Record<string, string> = {
  fire: "火",
  ice: "冰",
  lightning: "雷",
  poison: "毒",
  arcane: "奥术",
};

function elementLabel(element: string): string {
  return ELEMENT_LABELS[element] ?? element;
}
</script>

<template>
  <div class="tree">
    <template v-for="(projectile, index) in projectiles" :key="index">
      <div class="row">
        <img :src="spellIconUrl(projectile.spellId, projectile.trigger ? 'trigger' : 'projectile')" alt="" width="28" height="28" />
        <span class="name">{{ projectile.name }}</span>
        <span class="elem" :class="'elem-' + projectile.element">{{ elementLabel(projectile.element) }}</span>
        <span class="stat">伤害 {{ projectile.damage }}</span>
        <span class="stat">速度 {{ projectile.speed }}</span>
        <span v-if="projectile.homing" class="tag">追踪</span>
        <span v-if="projectile.explosion" class="tag exp" title="命中或存活结束时产生范围伤害">
          爆炸半径 {{ projectile.explosion.radius }} · {{ projectile.explosion.damage }}
        </span>
        <span v-if="projectile.modifiers.length > 0" class="mods">{{ projectile.modifiers.join(" + ") }}</span>
      </div>

      <p v-if="projectile.effects.length" class="effects">{{ projectile.effects.join(" · ") }}</p>
      <div v-if="projectile.trigger" class="payload">
        <div class="payload-head">
          ↳ {{ projectile.trigger.condition }}释放
          <span class="cond">{{ manaLabel(projectile.trigger.manaCost) }} · 第 {{ projectile.trigger.depth }} 层</span>
        </div>
        <PreviewTree :projectiles="projectile.trigger.projectiles" :depth="(depth ?? 0) + 1" />
        <div v-for="(wasted, wastedIndex) in projectile.trigger.wasted" :key="wastedIndex" class="wasted">
          载荷内浪费：{{ wasted }}
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.tree { font-size: max(13px,.92em); }
.tree .tree { font-size: inherit; }
.row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  padding: 1px 0;
}

.name { color: var(--sw-paper); font-size: 1.07em; font-weight: 600; }

.row .stat {
  display: inline;
  padding: 0;
  border: none;
  color: #bfd3d5;
  background: none;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.row .stat + .stat { padding-left: .65em; border-left: 1px solid var(--sw-rule); }

.tag {
  color: #38bdf8;
  border: 1px solid rgba(56, 189, 248, 0.4);
  border-radius: 4px;
  padding: 0 4px;
}

.mods {
  color: #d2a8ff;
}

/* 爆炸标签用暖色：与追踪（蓝）、修正器（紫）区分开，玩家一眼能认出「这个会炸一片」 */
.tag.exp {
  color: #fbbf24;
  border-color: rgba(251, 191, 36, 0.45);
}

.elem {
  padding: 0 4px;
  border-radius: 4px;
  font-weight: 600;
}
.elem-fire { background: rgba(249, 115, 22, 0.22); color: #fb923c; }
.elem-ice { background: rgba(103, 232, 249, 0.2); color: #67e8f9; }
.elem-lightning { background: rgba(167, 139, 250, 0.22); color: #a78bfa; }
.elem-poison { background: rgba(132, 204, 22, 0.2); color: #a3e635; }
.elem-arcane { background: rgba(148, 163, 184, 0.2); color: #cbd5e1; }

.cond {
  margin-left: 6px;
  padding: 0 4px;
  border-radius: 4px;
  background: rgba(251, 191, 36, 0.18);
  color: #fbbf24;
}

.payload {
  border-left: 1px solid rgba(167, 139, 250, 0.45);
  padding-left: 8px;
  margin: 5px 0 5px 10px;
}

.payload-head {
  color: #d0b8ff;
}

.wasted {
  color: #fbbf24;
}
.effects { margin: .12em 0 .4em 36px; color: var(--sw-jade); text-wrap: pretty; }
</style>
