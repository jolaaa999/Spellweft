<template>
  <section class="cast-sequence" aria-label="施法预览" tabindex="0">
    <header>
      <h2><HubIcon name="arcane" :size="18" />施法预览</h2>
      <span>{{ preview.shuffle ? "首次洗牌" : "顺序施法" }}</span>
    </header>
    <div class="cycle" role="status">
      <span>满法力起手</span>
      <b>{{ preview.casts.length }} 次</b><b>{{ manaLabel(preview.manaPerCycle) }}</b>
      <b>{{ preview.cycleSeconds }} 秒</b>
    </div>
    <p v-if="preview.shuffle && preview.casts.length" class="order">
      首轮槽序 {{ preview.casts[0].drawOrder.map(i => i + 1).join(" → ") }}
    </p>
    <p v-if="!preview.casts.length" class="absence">装入可施放的法术后，这里会显示每一发的效果。</p>
    <ol>
      <li v-for="cast in preview.casts" :key="cast.index" class="cast">
        <span class="number">{{ cast.index }}</span>
        <div class="summary"><b>{{ manaLabel(cast.manaCost) }}</b>间隔 {{ cast.castDelay }} 秒</div>
        <p v-if="cast.alwaysCast.length">常驻 · {{ cast.alwaysCast.map(s => s.name).join("、") }}</p>
        <p v-for="multi in cast.multicasts" :key="multi.slotIndex">{{ multi.name }} · 额外抽取 {{ multi.extraDraws }} 张</p>
        <template v-for="(item, index) in branches(cast.projectiles)" :key="index">
          <p class="projectile" :class="{ payload: item.depth > 0 }">
            <span v-if="item.condition">{{ item.condition }} → </span>
            <img :src="spellIconUrl(item.shot.spellId, item.shot.trigger ? 'trigger' : 'projectile')" alt="" />
            <strong>{{ item.shot.name }}</strong>
            <span>伤害 {{ item.shot.damage }}</span>
            <span v-if="item.shot.homing">追踪</span>
          </p>
          <p v-if="item.shot.weave" class="weave">{{ weaveNotes(item.shot.weave).join(" · ") }}</p>
          <p v-if="item.shot.modifiers.length">受 {{ item.shot.modifiers.map(m => m.name).join("、") }} 影响</p>
          <p v-if="item.shot.explosion">爆炸伤害 {{ item.shot.explosion.damage }} · 半径 {{ item.shot.explosion.radius }}</p>
          <p v-if="item.shot.trigger && !item.shot.trigger.projectiles.length" class="warning">触发弹没有后续投射物</p>
          <p v-for="mod in item.shot.trigger?.wastedModifiers" :key="mod.slotIndex" class="warning">{{ mod.name }} 未生效</p>
        </template>
        <p v-for="mod in cast.modifiers.filter(m => m.wasted)" :key="mod.slotIndex" class="warning">{{ mod.name }} 未作用到投射物</p>
        <p v-for="skip in [...cast.skipped, ...cast.depleted]" :key="skip.slotIndex" class="warning">
          {{ skip.slotIndex < 0 ? "常驻 " + -skip.slotIndex : "第 " + (skip.slotIndex + 1) + " 槽" }} · {{ skip.reason }}
        </p>
      </li>
    </ol>
    <p v-for="warning in preview.warnings" :key="warning" class="warning">{{ warning }}</p>
    <p v-if="preview.casts.length" class="footnote">
      {{ preview.casts.at(-1)?.endsCycle ? "已计入末次充能" : "仅列出本轮能施放的部分" }}，伤害为法杖基础值。
    </p>
  </section>
</template>

<script setup lang="ts">
import type { PreviewProjectile, WandPreview } from "@spellweft/spell-core";
import { manaLabel, triggerLabel, weaveNotes } from "../../../game/spellReadout";
import { spellIconUrl } from "../../../game/spellIcons";
import HubIcon from "../HubIcon.vue";

defineProps<{ preview: WandPreview }>();

type Branch = { shot: PreviewProjectile; condition: string; depth: number };
function branches(shots: PreviewProjectile[], condition = "", depth = 0): Branch[] {
  return shots.flatMap((shot) => {
    const current = { shot, condition, depth };
    if (!shot.trigger) return [current];
    const on = triggerLabel(shot.trigger.conditions);
    return [current, ...branches(shot.trigger.projectiles, on, depth + 1)];
  });
}
</script>

<style scoped>
.cast-sequence {
  font-size: calc(clamp(13px, .97vw, 15px) * var(--ui-scale));
  color: var(--mist);
  font-variant-numeric: tabular-nums;
}
header, h2, .cycle, .summary, .projectile { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.cast-sequence:focus-visible { outline: 1px solid var(--jade); outline-offset: -2px; }
header { justify-content: space-between; }
h2 { margin: 0; font: 600 1.36em var(--display); letter-spacing: .08em; color: var(--gold-bright); }
header span { font-size: .9em; color: var(--jade); }
.cycle { padding: .85em 0; gap: .32em .8em; border-bottom: 1px solid var(--line-gold); }
.cycle b { color: var(--jade); font: 600 1.1em var(--serif); }
ol { padding: 0; margin: 15px 0 10px; list-style: none; }
.cast { position: relative; padding: 0 0 clamp(14px, 2.5vh, 28px) 37px; }
.cast:last-child { padding-bottom: 5px; }
.cast:not(:last-child)::before {
  content: ""; position: absolute; top: 26px; bottom: 0; left: 13px; width: 1px;
  background: linear-gradient(var(--seam), var(--line-gold));
}
.number {
  display: grid; place-items: center; position: absolute; left: 0; top: 0; width: 26px; height: 26px;
  font: 600 1.09em var(--serif); color: var(--gold-bright); border-radius: 50%; border: 1px solid var(--line-gold);
  background: radial-gradient(ellipse at 50% 90%, #33434b, #11212f);
}
p { margin: 4px 0 0; line-height: 1.5; }
.summary { min-height: 24px; font-size: .96em; gap: 4px 12px; }
.summary b { color: var(--jade); font-weight: 500; }
.projectile { color: var(--gold-bright); gap: .28em .58em; }
.projectile img { width: 1.75em; height: 1.75em; object-fit: contain; }
.projectile strong { color: var(--text); font-size: 1.1em; font-weight: 500; }
.payload { padding-left: 10px; }
.warning { color: var(--sw-warn, #ff9a80); margin-top: 6px; }
.footnote, .order { font-size: .93em; margin-top: 10px; }
.footnote { border-top: 1px solid var(--seam); padding-top: 10px; }
.absence { margin-top: 1.5em; padding: .8em; border-left: 2px solid var(--line-gold); background: #d3ac6b0d; }
.cast .weave { color: #afdecc; overflow-wrap: anywhere; }
</style>
