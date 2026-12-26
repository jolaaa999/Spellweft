<template>
  <span class="habitat" aria-hidden="true">
    <span v-for="piece in pieces" :key="piece.cell" :style="piece.style" />
  </span>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { SCENERY_CROPS } from "../../../game/biomeArt";
import { propThemeFor } from "../../../game/propBiomes";

const props = defineProps<{ biome: string }>();
// 原图不是四等分，按场景实际帧裁切。地貌标本只属于已公开的区域攻略。
const pieces = computed(() => {
  const theme = propThemeFor(props.biome).scenery;
  if (!theme) return [];
  const specimens = theme.crowns.length ? theme.crowns : theme.verge;
  const selection = theme.page === "botanical" ? [3, 6, 0] : [2, 0, 1];
  return selection.map(i => {
    const { cell } = specimens[i];
    const [x, y, w, h] = SCENERY_CROPS[theme.page][cell];
    return {
      cell,
      style: {
        aspectRatio: w + " / " + h,
        backgroundImage: "url(" + import.meta.env.BASE_URL + "assets/art/props/" + theme.page + ".png)",
        backgroundSize: 125400 / w + "% " + 125400 / h + "%",
        backgroundPosition: x * 100 / (1254 - w) + "% " + y * 100 / (1254 - h) + "%",
      },
    };
  });
});
</script>

<style scoped>
.habitat {
  position: relative;
  display: block;
  aspect-ratio: 1.32;
  background: radial-gradient(ellipse at 50% 77%, #0009, #0004 30%, transparent 60%);
}
.habitat > span {
  position: absolute;
  background-repeat: no-repeat;
  filter: drop-shadow(0 4px 5px #080b15aa);
}
.habitat > span:nth-child(1) { width: 37%; left: 0; bottom: 13%; opacity: .8; }
.habitat > span:nth-child(2) { width: 60%; left: 23%; bottom: 10%; }
.habitat > span:nth-child(3) { width: 39%; right: 0; bottom: 4%; }
</style>
