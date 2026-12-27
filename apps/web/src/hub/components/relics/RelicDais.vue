<script setup lang="ts">
import { ref, useId, watch } from "vue";
import type { RelicCard } from "../../relics/collection";
import RelicIcon from "./RelicIcon.vue";

const props = defineProps<{ card: RelicCard }>();
// 只在当前器物的阶位确实写入后点亮。预览其他已拥有的器物不会重播。
const strike = ref(0);
watch([() => props.card.id, () => props.card.rank] as const, ([id, rank], [before, oldRank]) => {
  strike.value = id === before && rank > oldRank ? rank : 0;
});
const uid = "plinth-" + useId();
const metal = "url(#" + uid + "-metal)";
const slate = "url(#" + uid + "-slate)";
const face = "url(#" + uid + "-face)";
const reflection = "url(#" + uid + "-reflection)";
</script>

<template>
  <div class="sanctum">
    <div class="domain">{{ card.biome }}</div>
    <div class="chamber" aria-hidden="true">
      <svg class="alcove" viewBox="0 0 440 440" preserveAspectRatio="none" fill="none">
        <!-- 远景窗棂和两侧随着器物变色的挂坠。 -->
        <g v-for="side in [-1, 1]" :key="side" :transform="'translate(220 0) scale(' + side + ' 1)'">
          <path d="M0 5Q91 62 202 91L202 412L220 425V0H0Z" fill="#061626" opacity=".61" />
          <path d="M0 13Q69 55 136 75L136 134M33 39V94M71 57V101M108 71V139
                   M0 35Q41 84 159 114V304M184 111V345M0 381L191 325L220 329"
                stroke="currentColor" opacity=".15" stroke-width="1.2" />
          <path d="M0 4Q117 79 210 78V367H224V0H0Z" fill="#06121a" opacity=".4" />
          <path d="M0 5Q70 57 195 87V112L209 132V323L199 339H220M0 21Q92 81 175 94V120L198 140V315"
                stroke="#e5be76" opacity=".27" />
          <path d="M171 114L192 127V102L180 103ZM206 319V145L212 137L218 147V319Z"
                fill="#e6b87c" opacity=".12" />
          <g stroke="#dfb878" opacity=".67">
            <path d="M143 0V59L147 69L143 82L139 69L143 59M163 0V93L169 107L163 125L157 107L163 93" />
            <path d="M153 0V39M174 0V68M163 126V146" stroke-dasharray="1 4" stroke-linecap="round" stroke-width="2"/>
          </g>
          <path d="M163 99L166 107L163 118L160 107ZM141 70L143 65L145 70L143 75Z" fill="currentColor" />
          <circle cx="163" cy="147" r="1.8" fill="#fff4bd" />
        </g>
        <path d="M220 12L328 341H112Z" fill="currentColor" opacity=".045"/>
        <path d="M175 0L276 350H66Z" fill="#fffad6" opacity=".027"/>
      </svg>
      <svg class="orbit" viewBox="0 0 360 360" fill="none">
        <circle cx="180" cy="180" r="150" stroke="currentColor" opacity=".26"/>
        <circle cx="180" cy="180" r="166" stroke="#d8ac66" stroke-dasharray="8 13.73" opacity=".44"/>
        <circle cx="180" cy="180" r="134" stroke="#d7ac6a" opacity=".31"/>
        <circle cx="180" cy="180" r="139" stroke="currentColor" stroke-width="4" stroke-dasharray="1 6.28" opacity=".35" />
        <g v-for="i in 8" :key="i" :transform="'rotate(' + 45 * i + ' 180 180)'">
          <path d="M119 34L155 53L180 12L205 53L241 34M180 12L170 29L180 53L190 29Z" stroke="#d6b279" opacity=".58"/>
          <path d="M180 17L185 30L180 43L175 30Z" fill="currentColor" opacity=".68" />
          <path d="M172 32L134 38L89 68" stroke="#ffd892" opacity=".35" />
          <circle cx="120" cy="36" r="2" fill="#fff0c6" />
        </g>
      </svg>
      <svg class="pedestal" viewBox="0 0 440 142" preserveAspectRatio="none" fill="none">
        <defs>
          <linearGradient :id="uid + '-slate'" x2="1" y2=".05">
            <stop stop-color="#07121e" />
            <stop offset=".18" stop-color="#244052" />
            <stop offset=".4" stop-color="#477074" />
            <stop offset=".57" stop-color="#253d53" />
            <stop offset=".76" stop-color="#0d2839" />
            <stop offset="1" stop-color="#030e1f" />
          </linearGradient>
          <linearGradient :id="uid + '-metal'" x2="1" y2=".14">
            <stop stop-color="#412e26"/>
            <stop offset=".24" stop-color="#a17a47"/>
            <stop offset=".36" stop-color="#f0d091"/>
            <stop offset=".59" stop-color="#bc8946"/>
            <stop offset=".8" stop-color="#714629"/>
            <stop offset="1" stop-color="#af854f"/>
          </linearGradient>
          <radialGradient :id="uid + '-face'">
            <stop stop-color="currentColor" />
            <stop offset=".35" stop-color="#438681" />
            <stop offset=".77" stop-color="#1f3a46" />
            <stop offset="1" stop-color="#40575a" />
          </radialGradient>
          <radialGradient :id="uid + '-reflection'">
            <stop stop-color="#fffdd2" stop-opacity=".92" />
            <stop stop-color="currentColor" offset=".38" stop-opacity=".5" />
            <stop stop-color="currentColor" offset="1" stop-opacity="0" />
          </radialGradient>
        </defs>
        <ellipse cx="220" cy="108" rx="231" ry="32" fill="#040d18" opacity=".63" />
        <path d="M22 81L54 62H386L418 81L412 109L365 124L220 139L75 124L28 109Z" :fill="slate" stroke="#081120" stroke-width="4"/>
        <path d="M23 86L75 100L220 116L365 100L417 86L416 96L363 110L220 125L77 110L24 96Z" :fill="metal" />
        <path d="M54 62L74 55H366L386 62V82L351 100L220 115L89 100L54 82Z" fill="#061a25" stroke="#091122" stroke-width="4"/>
        <path d="M54 68L93 81L220 96L347 81L386 68M33 75L89 91L220 104L351 91L407 75" :stroke="metal" stroke-width="3"/>
        <path d="M72 43H368V71Q359 97 220 98Q81 97 72 71Z" :fill="slate" stroke="#08121e" stroke-width="3"/>
        <path d="M72 47V58Q101 82 220 82Q339 82 368 58V47Z" :fill="metal"/>
        <ellipse cx="220" cy="44" rx="148" ry="28" :fill="face" :stroke="metal" stroke-width="5" />
        <ellipse cx="220" cy="44" rx="128" ry="23" stroke="#f9db91" stroke-width="1.5"/>
        <ellipse cx="220" cy="44" rx="96" ry="17" stroke="currentColor" stroke-width="2.5" stroke-dasharray="4 6"/>
        <ellipse cx="220" cy="44" rx="60" ry="12" stroke="currentColor"/>
        <ellipse cx="220" cy="44" rx="74" ry="10" fill="#05253a" opacity=".58"/>
        <ellipse cx="220" cy="42" rx="112" ry="31" :fill="reflection"/>
        <g v-for="side in [-1,1]" :key="side" :transform="'translate(220 0) scale(' + side + ' 1)'">
          <path d="M45 115L82 95L129 93L150 69L181 65L149 77L137 99L84 102Z" :fill="metal" stroke="#142134" stroke-width="2"/>
          <path d="M14 92Q55 90 107 80" stroke="#cdddb1" stroke-width="3" opacity=".65" stroke-dasharray="1 7"/>
          <path d="M116 87L132 70L143 79L131 97Z" :fill="metal" />
          <path d="M123 85L132 75L137 80L130 91Z" fill="currentColor"/>
        </g>
        <path d="M156 105L200 91L220 103L240 91L284 105L240 101L220 133L200 101Z" :fill="metal" stroke="#1a2535" stroke-width="2"/>
        <g v-for="i in 3" :key="i" :transform="'translate(' + (220 + (i - 2) * 23) + ' ' + (i===2?109:98) + ')'">
          <path d="M0-12L9 0L0 12L-9 0Z" :fill="i <= card.rank ? 'currentColor' : '#142336'" stroke="#f5d18c" stroke-width="1.7"/>
          <path v-if="i <= card.rank" d="M0-8L3 1L0 7L-4 0Z" fill="#fffde5" />
        </g>
      </svg>
      <div class="light" />
      <svg v-if="strike" :key="'strike-' + strike" class="strike" viewBox="0 0 260 260" fill="none">
        <circle cx="130" cy="130" r="92" stroke="#fff3b2" stroke-width="1.3"/>
        <circle cx="130" cy="130" r="96" stroke="currentColor" stroke-dasharray="2 6" stroke-width="4"/>
        <path v-for="i in 12" :key="i" :transform="'rotate(' + (i * 30) + ' 130 130)'"
              d="M130 2L133 25L130 34L127 25Z" fill="#fff5b9"/>
      </svg>
      <div :key="card.id + card.rank" class="treasure">
        <RelicIcon :id="card.id" :rank="card.rank" />
      </div>
      <i v-for="i in 7" :key="i" class="ember" />
    </div>
    <div class="inscription">
      <p>{{ card.lore }}</p>
      <span v-if="card.rank">随行 {{ (card.played ?? 0).toLocaleString('zh-CN') }} 局　·　触发 {{ (card.triggers ?? 0).toLocaleString('zh-CN') }} 次</span>
    </div>
  </div>
</template>

<style scoped src="./dais.css"></style>
