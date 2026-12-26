<script setup lang="ts">
import { bridge } from "../../game/bridge";
import { spellIconUrl } from "../../game/spellIcons";
import WandIcon from "../WandIcon.vue";
import { hud } from "../hud";
import HudMark from "./HudMark.vue";

const takeWand = (): void => { bridge.actions?.takeWandOffer(); };
const dropWand = (): void => { bridge.actions?.declineWandOffer(); };
function chooseAltar(choice: "safe" | "risk"): void {
  hud.altarChoice = choice;
}
</script>

<template>
  <!-- 世界掉落法杖（Wand & Spell 0.3）：显示属性并与手上法杖逐项比较 -->
  <section v-if="hud.wandOffer" class="wand-offer"
           aria-labelledby="loot-name" @pointerdown.stop>
    <div class="wand-offer-head">
      <WandIcon :archetype="hud.wandOffer.archetype" />
      <div>
        <div class="wand-origin"><HudMark icon="compass" /> {{ hud.wandOffer.source }}</div>
        <strong id="loot-name">{{ hud.wandOffer.name }}</strong>
        <span class="wand-rank">{{ hud.wandOffer.rarity }}</span>
        <span>{{ hud.wandOffer.archetype }}</span>
      </div>
    </div>
    <div class="wand-details" tabindex="0" role="group" aria-label="随杖法术和属性比较">
      <ol class="loot-deck" :aria-label="hud.wandOffer.shuffle ? '随机抽取' : '施法顺序'">
        <li v-for="(spell, index) in hud.wandOffer.spells" :key="index" :title="spell.name">
          <img :src="spellIconUrl(spell.spellId, spell.kind)" :alt="spell.name" />
        </li>
      </ol>
      <div class="wand-compare"><span>{{ hud.wandOffer.shuffle ? '乱序施法' : '顺序施法' }}</span>对比当前法杖</div>
      <ul class="wand-offer-stats">
        <li v-for="stat in hud.wandOffer.stats" :key="stat.label">
          <span class="label">{{ stat.label }}</span>
          <span class="value">{{ stat.value }}</span>
          <span class="delta" :class="stat.benefit"
                :aria-label="stat.benefit === 'same' ? '持平' : (stat.delta > 0 ? '增加 ' : '减少 ') + Math.abs(stat.delta) + (stat.benefit === 'up' ? '，更好' : '，更差')">
            {{ stat.delta > 0 ? '+' + stat.delta : stat.delta === 0 ? '＝' : stat.delta }}
          </span>
        </li>
      </ul>
    </div>
    <div>
      <div class="wand-offer-actions">
        <button type="button" class="take" @click="takeWand"><kbd>G</kbd> 拾取</button>
        <button type="button" class="drop" @click="dropWand">暂不拾取</button>
      </div>
      <div class="wand-offer-hint">{{ hud.wandOffer.stashInfo }} · 可回到原处拾取</div>
    </div>
  </section>

  <div v-if="hud.altarPrompt" class="altar-prompt">
    <div class="altar-title">{{ hud.altarPrompt.title }}</div>
    <div class="altar-hint">只能选择一次</div>
    <button type="button" class="altar-option safe" @click="chooseAltar('safe')">
      <kbd>Z</kbd>{{ hud.altarPrompt.safe }}
    </button>
    <button type="button" class="altar-option risk" @click="chooseAltar('risk')">
      <kbd>X</kbd>{{ hud.altarPrompt.risk }}
    </button>
  </div>

  <div v-else-if="hud.journey?.choosing && !hud.wandOffer" class="altar-prompt chest-prompt">
    <div class="altar-title">机关宝箱 · 选一份战利品</div>
    <div class="altar-hint">离开可取消 · {{ hud.journey.hint }}</div>
    <button type="button" class="altar-option safe" @click="chooseAltar('safe')"><kbd>Z</kbd>稳拿 · 矿石与魔晶，回复 8 生命</button>
    <button type="button" class="altar-option risk" @click="chooseAltar('risk')"><kbd>X</kbd>冒险 · 额外结晶与经验，避开红圈</button>
  </div>
</template>

<style scoped>
button { font: inherit; color: inherit; cursor: pointer; }
button:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; }
button:hover { filter: brightness(1.15); }
button:active { filter: brightness(1.28); }
kbd { padding: 1px 4px; border: 1px solid #e6cf9d77; border-radius: 3px; color: var(--ivory); font: 600 1em/1.1 var(--serif); }
.chest-prompt .altar-hint { max-width: 29em; white-space: normal; line-height: 1.4; }
.altar-prompt {
  position: absolute;
  left: 50%;
  bottom: calc(var(--gutter) + 90px);
  transform: translateX(-50%);
  pointer-events: auto;
  width: min(364px, var(--mid-width));
  padding: .9em 1.12em;
  background: var(--slate);
  border: 1px solid var(--brass);
  box-shadow: inset 0 0 0 3px #0d2726, 0 4px 22px #020c18ad;
  border-radius: 4px 14px;
}
.altar-title { color: var(--ivory); font: 700 1.28em var(--display); }
.altar-hint, .wand-offer-hint { color: var(--ash); margin-top: .4em; }
.altar-option, .wand-offer-actions button {
  display: flex;
  align-items: center;
  gap: .8em;
  padding: .55em .72em;
  margin-top: .65em;
  width: 100%;
  border-radius: 3px;
  border: 1px solid #9be5ca87;
  background: #163d35;
  text-align: left;
}
.altar-option.risk { background: #3d2127; border-color: #ea988197; }
.wand-offer {
  position: absolute;
  left: var(--gutter);
  top: 49%;
  transform: translateY(-50%);
  z-index: 5;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  width: clamp(256px, 23vw, 316px);
  max-height: calc(100% - 260px);
  box-sizing: border-box;
  padding: 1em 1.15em .8em;
  pointer-events: auto;
  isolation: isolate;
  background: radial-gradient(ellipse at 9% 0, #34605895, transparent 55%), var(--slate);
  border: 1px solid #d5b47a;
  border-radius: 3px 18px;
  box-shadow: inset 0 0 0 3px #0a2121, inset 0 0 0 4px #c2b5843d, 0 6px 24px #0112159c;
}
.wand-offer-head, .wand-offer-actions, .wand-origin, .wand-compare { display: flex; align-items: center; }
.wand-origin { gap: .38em; font-size: .94em; color: var(--ash); }
.wand-offer-head { gap: 1em; color: var(--mint); }
.wand-offer-head .wand-art {
  width: 4.1em;
  border-radius: 50%;
  background-color: #051818b0;
  box-shadow: 0 0 0 1px var(--brass), 0 0 0 4px #02181a97, 0 0 20px #63ebd539;
}
#loot-name { display: block; margin: .18em 0; color: var(--ivory); font: 700 1.42em var(--display); }
.wand-rank { color: var(--brass); margin-right: .75em; }
.wand-details { overflow: auto; scrollbar-width: thin; scrollbar-color: #c3ac75 #18302d; }
.loot-deck { display: flex; margin: .85em 0 .35em; padding: 0; gap: 3px; list-style: none; }
.loot-deck li {
  flex: 0 1 2.7em;
  min-width: 0;
  background: #070e1bad;
  border: 1px solid #dec78359;
  border-radius: 3px;
}
.loot-deck img { display: block; width: 100%; aspect-ratio: 1; }
.wand-compare { justify-content: space-between; font-size: .92em; color: var(--ash); }
.wand-offer-stats { margin: .38em 0 0; padding: .3em 0; list-style: none; border-block: 1px solid #dfc58f52; }
.wand-offer-stats li {
  display: grid;
  grid-template-columns: 1fr 1.35fr 3.4em;
  align-items: center;
  gap: .35em;
  padding: .14em .3em;
}
.wand-offer-stats li:nth-child(odd) { background: #98d1b00b; }
.wand-offer-stats .label { color: var(--ash); }
.wand-offer-stats .value { text-align: right; overflow-wrap: anywhere; }
.wand-offer-stats .delta { text-align: right; color: #a9bfbb; font-weight: 700; }
.wand-offer-stats .delta.up { color: var(--mint); }
.wand-offer-stats .delta.down { color: #ffa58f; }
.wand-offer-actions { gap: .65em; }
.wand-offer-actions button { justify-content: center; min-height: 2.6em; }
.wand-offer-actions button.drop { background: #1a3033; border-color: #aec6bd70; }
.wand-offer-hint { text-align: center; font-size: .95em; }
@media (max-width: 850px), (max-height: 650px) {
  .wand-offer { width: min(264px, 41vw); max-height: calc(100% - 225px); padding: .8em .95em; }
  .wand-offer-head .wand-art { width: 3.4em; }
  #loot-name { font-size: 1.28em; }
  .wand-offer-stats li { padding-block: .08em; }
}
@media (max-width: 560px) {
  .wand-offer { width: min(255px, 69vw); top: auto; bottom: 144px; transform: none; max-height: calc(100% - 250px); }
}
/* 战斗不会因为发现掉落而暂停。矮屏优先保留血条、瞄准区域和常驻操作键。 */
@media (max-height: 530px) and (min-width: 561px) {
  .altar-prompt {
    top: 110px;
    left: var(--gutter);
    bottom: auto;
    transform: none;
    width: min(276px,38vw);
    max-height: calc(100% - 226px);
    box-sizing: border-box;
    padding: .65em .86em;
    overflow: auto;
    font-size: 12px;
  }
  .altar-option { min-height: 32px; padding: .4em .52em; margin-top: .4em; }
  .wand-offer {
    top: 105px;
    transform: none;
    max-height: calc(100% - 224px);
    padding: .55em .85em;
    font-size: 11px;
    gap: .35em;
  }
  .wand-offer-head { gap: .75em; }
  .wand-offer-head .wand-art { width: 3.1em; }
  #loot-name { margin: 0; font-size: 1.18em; }
  .loot-deck { margin: .12em 0; }
  .loot-deck li { flex-basis: 2em; }
  .wand-compare { justify-content: flex-start; gap: .85em; }
  .wand-offer-stats { margin-top: .1em; padding: .12em 0; }
  .wand-offer-stats li { padding-block: 0; }
  .wand-offer-actions button { min-height: 2.45em; padding-block: .3em; }
  .wand-offer-hint { margin-top: .18em; }
}
@media (max-height: 460px) and (min-width: 610px) {
  .wand-offer-stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .14em .45em; }
  .wand-offer-stats li { display: flex; gap: .22em; padding: .09em .14em; }
  .wand-offer-stats li:nth-child(odd) { background: transparent; }
  .wand-offer-stats li:nth-child(4n + 1),
  .wand-offer-stats li:nth-child(4n + 2) { background: #98d1b00b; }
  .wand-offer-stats .label { flex: none; }
  .wand-offer-stats .value { margin-left: auto; }
  .wand-offer-stats .delta { min-width: 2.2em; font-size: .96em; }
  .wand-offer-stats li:last-child { grid-column: 1 / -1; }
}
@media (max-height: 420px) and (min-width: 561px) {
  .wand-offer-hint { display: none; }
  .wand-origin { font-size: .9em; }
  .wand-offer-head > div { display: flex; align-items: baseline; flex-wrap: wrap; }
  .wand-origin { width: 100%; }
  .wand-rank { margin-left: .65em; }
  .wand-compare { display: none; }
}
.wand-details:focus-visible { outline: 1px solid var(--mint); outline-offset: 1px; }
@media (max-width: 560px), (max-width: 680px) and (min-height: 531px) {
  .altar-prompt { width: min(90vw, 315px); }
}
</style>
