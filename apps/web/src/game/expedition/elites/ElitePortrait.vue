<template>
  <svg viewBox="0 0 160 160" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <defs>
      <linearGradient :id="id + 'gold'" x2=".25" y2="1">
        <stop stop-color="#fff1a0"/><stop offset=".43" stop-color="#ffba4b"/><stop offset="1" stop-color="#8d432b"/>
      </linearGradient>
      <linearGradient :id="id + 'coat'" x2=".1" y2=".95">
        <stop :stop-color="tint"/><stop offset=".6" :stop-color="mid"/><stop offset="1" :stop-color="dark"/>
      </linearGradient>
      <linearGradient :id="id + 'shade'" x2=".22" y2="1">
        <stop :stop-color="mid"/><stop offset="1" :stop-color="dark"/>
      </linearGradient>
      <radialGradient :id="id + 'glass'" cx=".38" cy=".32" r=".72">
        <stop stop-color="#fffae2"/><stop offset=".45" :stop-color="tint"/><stop offset="1" :stop-color="mid"/>
      </radialGradient>
    </defs>

    <!-- 枝灯鹿王。两侧鹿角从枝灯旁向外舒展。 -->
    <g v-if="biome === 'forest'">
      <g v-for="s in sides" :key="s" :transform="mirror(s)">
        <path d="M69 74C55 55 29 61 28 18Q32 37 41 39Q49 40 50 19Q57 32 47 47L60 53Q55 32 71 30Q61 40 68 55L76 68Z"
              :fill="gold" stroke="#723829" stroke-width="1.6"/>
        <path d="M37 53Q11 48 10 30Q18 44 34 42Z" :fill="gold"/>
        <path d="M27 35Q12 31 17 13Q29 18 27 35M50 22Q44 14 55 7Q58 17 50 22M50 40Q55 28 66 26Q64 36 50 40" :fill="coat"/>
        <path d="M64 84Q33 87 24 64Q46 59 65 74Z" fill="#b76f39" stroke="#63302a" stroke-width="2"/>
        <path d="M55 76Q41 79 32 69Q46 68 55 76" fill="#ffda8a"/>
      </g>
      <path d="M51 91Q80 76 109 91L126 135Q99 146 80 152Q61 146 34 135Z" :fill="shade"/>
      <g v-for="s in sides" :key="s" :transform="mirror(s)">
        <path d="M62 89Q42 92 25 108L41 107L22 125L48 120L38 138L74 116Z" :fill="coat" :stroke="dark" stroke-width="2"/>
        <path d="M35 118L60 99M47 129L62 111" stroke="#dbed94" stroke-width="1.6"/>
      </g>
      <path d="M80 59Q45 58 51 89L66 110L71 123H89L94 110L109 89Q115 58 80 59Z"
            fill="#aa5931" stroke="#56322d" stroke-width="2.4"/>
      <path d="M80 69L73 91L64 111Q80 134 96 111L87 91Z" fill="#f6c07c"/>
      <g v-for="s in sides" :key="s" :transform="mirror(s)">
        <path d="M55 82L74 88L61 94Z" fill="#48212a"/>
        <path d="M58 85L69 89L62 91Z" fill="#c6ff99"/>
        <path d="M53 75L71 84" stroke="#ffdf83" stroke-width="3"/>
      </g>
      <path d="M70 111Q80 104 90 111L80 119Z" fill="#47222b"/>
      <path d="M80 27L93 49L80 68L67 49Z" :fill="gold" stroke="#ffe98c" stroke-width="2"/>
      <path d="M80 36L86 48L80 59L74 48Z" fill="#fff8ab"/>
      <path d="M80 119L87 131L100 133L87 138L80 150L73 138L60 133L73 131Z" :fill="gold"/>
    </g>

    <!-- 熔钻甲王。半侧面的三层甲壳、铆钉和铜色螺纹。 -->
    <g v-else-if="biome === 'mine'">
      <g v-for="s in sides" :key="s" :transform="mirror(s)">
        <path d="M43 76L36 38L53 33L64 67Z" :fill="shade" stroke="#422335" stroke-width="3"/>
        <path d="M33 37L56 30L58 39L34 46Z" :fill="gold"/>
        <path d="M40 35L37 18L50 28L52 19L53 32Z" fill="#ff7a24"/>
        <path d="M56 68L21 62L6 94L28 77L39 88L14 98L10 125L32 108L42 118L24 135L44 131L61 106Z"
              :fill="shade" stroke="#3c2436" stroke-width="3"/>
        <path d="M18 97L26 108M23 65L31 77" stroke="#ffbb53" stroke-width="5"/>
      </g>
      <path d="M28 89Q20 46 80 34Q140 46 132 89L113 119H47Z" :fill="coat" stroke="#3c2436" stroke-width="3"/>
      <path d="M33 73Q68 22 127 73M40 82Q78 48 120 82" fill="none" stroke="#ffcc6c" stroke-width="3"/>
      <path d="M80 35V77" stroke="#723730" stroke-width="4"/>
      <path d="M26 93Q34 65 80 71Q126 65 134 93L122 117L80 126L38 117Z" fill="#39304a" stroke="#673038" stroke-width="3"/>
      <g v-for="s in sides" :key="s" :transform="mirror(s)">
        <circle cx="38" cy="73" r="4" :fill="gold"/>
        <path d="M34 77Q56 75 72 91L41 88Z" :fill="gold"/>
        <path d="M43 87L63 91Q53 103 43 87" fill="#ff6622" stroke="#ffce69" stroke-width="1.7"/>
        <path d="M41 101Q25 128 61 143L48 124L57 130L48 102Z" :fill="gold"/>
      </g>
      <ellipse cx="80" cy="111" rx="24" ry="21" :stroke="gold" stroke-width="7"/>
      <path d="M59 112Q76 98 101 112L76 154Z" fill="#66566a" stroke="#332738" stroke-width="2"/>
      <path d="M58 111Q92 112 101 121Q80 120 63 119ZM62 123Q79 124 94 133L67 131ZM67 135L86 142H71Z" :fill="gold"/>
    </g>

    <!-- 烛孢月蛾。两对鳞翅与烛孢眼斑。 -->
    <g v-else-if="biome === 'fungal'">
      <g v-for="s in sides" :key="s" :transform="mirror(s)">
        <path d="M79 89Q16 71 20 120L36 129L39 143Q61 148 79 102Z" :fill="shade" :stroke="dark" stroke-width="3"/>
        <path d="M66 101Q47 98 36 122Q54 123 66 101" fill="#f78491"/>
        <path d="M72 94Q3 101 6 28Q30 13 71 71Z" :fill="coat" :stroke="dark" stroke-width="3"/>
        <path d="M66 83L9 34M50 89L21 60M68 81L32 31" :stroke="dark" stroke-width="1.7" opacity=".65"/>
        <path d="M17 55Q19 30 43 43Q56 57 45 72Q24 79 17 55" :fill="gold"/>
        <path d="M23 55Q25 39 41 48Q51 62 38 68Q25 69 23 55" :fill="dark"/>
        <path d="M32 49Q29 60 43 61Q32 67 28 58Z" fill="#fff6b3"/>
        <circle cx="42" cy="115" r="6" :fill="gold"/>
        <path d="M75 63Q66 7 46 21Q40 27 47 31" :stroke="gold" stroke-width="3"/>
        <circle cx="47" cy="31" r="5" :fill="glass"/>
      </g>
      <path d="M59 88Q80 70 101 88L94 121L80 148L66 121Z" :fill="shade"/>
      <path d="M67 124Q80 132 93 124L80 148Z" :fill="gold"/>
      <path d="M60 71L49 85L59 88L54 99L68 98L77 108L87 100L104 103L99 89L110 83L98 74Z" fill="#ffdbab"/>
      <ellipse cx="80" cy="70" rx="23" ry="21" :fill="shade" :stroke="dark" stroke-width="2"/>
      <ellipse v-for="x in [70,90]" :key="x" :cx="x" cy="72" rx="4" ry="7" fill="#81fff3"/>
      <path d="M80 48L85 58L80 65L75 58Z" :fill="gold"/>
      <ellipse cx="80" cy="104" rx="11" ry="15" :fill="gold" stroke="#c9474e" stroke-width="2"/>
      <path d="M80 95Q68 110 80 113Q89 111 80 95" fill="#fffcaf"/>
    </g>

    <!-- 霜矛雪鸮。霜矛的边线与右侧翎羽错开。 -->
    <g v-else-if="biome === 'ice'">
      <path d="M70 51Q7 65 15 127L29 114L29 140L46 127L67 150L91 131L110 143L105 119L127 130L113 73Z"
            :fill="shade" :stroke="dark" stroke-width="2"/>
      <path d="M30 65L8 112L23 104L18 125L44 106L60 66M92 70L122 108L115 79L105 64" :fill="coat"/>
      <path d="M38 79Q65 74 97 79Q106 124 67 143Q30 122 38 79Z" :fill="glass"/>
      <path d="M55 101L67 110L79 101M53 115L67 125L81 115" :stroke="mid" stroke-width="4"/>
      <path d="M26 50L24 13L50 31Q68 22 87 32L111 13L103 50Q126 78 67 94Q13 83 26 50Z"
            :fill="coat" :stroke="dark" stroke-width="2"/>
      <g v-for="s in sides" :key="s" :transform="mirror(s,67)">
        <path d="M67 55L23 34L30 52Q17 78 60 85Z" fill="#e9fcff"/>
        <path d="M62 55L32 45Q22 66 44 72Q61 75 62 55" :fill="dark"/>
        <ellipse cx="46" cy="59" rx="7" ry="9" :fill="gold"/>
        <circle cx="48" cy="55" r="3" fill="#fff9b4"/>
        <path d="M28 23L48 40L29 33Z" fill="#e4fcff"/>
      </g>
      <path d="M59 68L67 63L75 68L67 84Z" :fill="gold"/>
      <path d="M67 28L75 42L67 56L59 42Z" :fill="gold"/>
      <path d="M119 147L136 46" :stroke="dark" stroke-width="7"/>
      <path d="M117 142L134 44" :stroke="gold" stroke-width="2"/>
      <path d="M132 78L116 39L127 47L143 8L143 48L155 43Z" :fill="coat" stroke="#62e0ff" stroke-width="1.8"/>
      <path d="M143 11L132 71L128 47Z" fill="#f0fdff"/>
      <path d="M117 67L145 70L130 81Z" :fill="gold"/>
      <path d="M95 107L121 96L131 105L122 119L98 117Z" :fill="shade"/>
    </g>

    <!-- 暮钟司铎。钟唇、日晷、钟舌和单侧横锤。 -->
    <g v-else-if="biome === 'ruins'">
      <circle cx="72" cy="53" r="43" :stroke="gold" stroke-width="4"/>
      <circle cx="72" cy="53" r="36" :stroke="gold" stroke-width="3" stroke-dasharray="3 8"/>
      <path d="M28 56L33 51L38 56L33 63ZM72 3L77 12L72 20L67 12Z" :fill="gold"/>
      <path d="M60 59Q35 55 28 87L12 126L31 121L31 139L77 99L106 141L110 116L124 123L107 70L91 59Z" fill="#8d2948"/>
      <path d="M42 43L72 13L102 43L95 72H49Z" :fill="shade" :stroke="dark" stroke-width="3"/>
      <path d="M38 49L43 40L72 30L101 40L106 49Z" :fill="gold"/>
      <path d="M72 25L83 40L72 57L61 40Z" fill="#b02a42" stroke="#ffd87d" stroke-width="2"/>
      <path d="M58 51L63 52L61 61ZM86 51L81 52L83 61Z" fill="#ffdb65"/>
      <circle cx="71" cy="132" r="13" :fill="gold"/>
      <path d="M48 66L95 66Q100 100 116 115Q73 138 28 115Q44 99 48 66Z" :fill="coat" :stroke="dark" stroke-width="3"/>
      <path d="M47 69Q72 79 97 69M37 106Q72 126 107 106M29 117Q72 139 115 117" :stroke="gold" stroke-width="6"/>
      <path d="M72 81L81 95L72 111L63 95ZM47 83L54 92L47 102L42 93ZM96 83L101 93L96 102L89 92Z" :fill="gold"/>
      <path d="M33 75L19 84L20 104" stroke="#ffce63" stroke-width="2.6"/>
      <ellipse cx="20" cy="108" rx="8" ry="12" :fill="gold"/>
      <g transform="rotate(14 125 79)">
        <path d="M127 50V128" stroke="#3b253c" stroke-width="9"/>
        <path d="M126 50V128" :stroke="gold" stroke-width="3"/>
        <path d="M106 39H148V70H106Z" :fill="shade" stroke="#602b35" stroke-width="3"/>
        <path d="M104 34H113V75H104ZM141 34H150V75H141ZM127 43L136 54L127 65L118 54Z" :fill="gold"/>
        <circle cx="127" cy="95" r="9" :fill="dark"/>
      </g>
    </g>

    <!-- 夜潮星鳐。尾灯和背鳍穿过两片深色主翼之间的空隙。 -->
    <g v-else>
      <path d="M76 89C78 53 130 62 99 20" :stroke="dark" stroke-width="13"/>
      <path d="M76 89C78 53 130 62 99 20" :stroke="coat" stroke-width="7"/>
      <path d="M85 14L99 26L112 9L108 29L96 36Z" :fill="gold"/>
      <circle cx="98" cy="20" r="10" :fill="glass"/>
      <g v-for="s in sides" :key="s" :transform="mirror(s)">
        <path d="M77 68Q51 74 5 43Q9 93 54 113L68 123Z" :fill="coat" :stroke="dark" stroke-width="3"/>
        <path d="M8 47Q28 80 53 86Q29 85 8 47" fill="#5dd6d3"/>
        <path d="M11 68Q30 90 54 97Q27 95 11 68" fill="#bd86e6"/>
        <ellipse cx="42" cy="77" rx="9" ry="6" transform="rotate(32 42 77)" :fill="dark" stroke="#7be6dd" stroke-width="2"/>
        <path d="M42 71L44 76L50 77L44 79L42 83L40 78L34 77L40 76Z" fill="#ffedb4"/>
      </g>
      <path d="M80 37L92 74Q127 94 112 114L80 132L48 114Q33 94 68 74Z" :fill="shade"/>
      <path d="M80 37L86 65L80 80L74 65Z" fill="#64e4df"/>
      <path d="M53 115Q80 130 107 115" stroke="#66ddd9" stroke-width="3"/>
      <g v-for="s in sides" :key="s" :transform="mirror(s)">
        <path d="M55 97Q14 108 54 148Q42 117 65 113Z" :fill="coat" :stroke="dark" stroke-width="2"/>
        <path d="M40 124L51 118" :stroke="gold" stroke-width="4"/>
        <path d="M53 94L72 104Q60 110 53 94Z" fill="#93ffff"/>
        <circle cx="56" cy="85" r="2.6" fill="#e8ffff"/>
        <circle cx="49" cy="90" r="1.8" fill="#ffdf99"/>
      </g>
      <path d="M80 70L85 88L96 91L85 94L80 111L75 94L64 91L75 88Z" :fill="gold"/>
      <path d="M80 81L83 91L80 102L77 91Z" fill="#f4fdff"/>
    </g>
  </svg>
</template>

<script setup lang="ts">
import { computed, useId } from "vue";
import type { ExpeditionBiome } from "../types";
import { eliteInfo } from "./index";

const props = defineProps<{ biome: ExpeditionBiome }>();
const sides = [-1, 1];
const mirror = (s: number, x = 80) => s < 0 ? "translate(" + x * 2 + " 0) scale(-1 1)" : "";
const accents: Record<ExpeditionBiome, [string, string]> = {
  forest: ["#548f42", "#153f3c"], mine: ["#bd592b", "#372338"], fungal: ["#e05b91", "#492054"],
  ice: ["#5baade", "#233562"], ruins: ["#448676", "#332039"], abyss: ["#744bb4", "#261d53"],
};
const tint = computed(() => eliteInfo(props.biome).color);
const mid = computed(() => accents[props.biome][0]);
const dark = computed(() => accents[props.biome][1]);
const id = useId();
const gold = "url(#" + id + "gold)", coat = "url(#" + id + "coat)";
const shade = "url(#" + id + "shade)", glass = "url(#" + id + "glass)";
</script>
