<template>
  <svg
    class="hub-icon"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.35"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <g v-html="path" />
  </svg>
</template>

<script setup lang="ts">
import { computed } from "vue";

const props = withDefaults(defineProps<{ name: string; size?: number }>(), { size: 20 });

/** 图标全部是内联路径：不额外发请求，颜色跟随 currentColor。 */
const ICONS: Record<string, string> = {
  start: '<path d="M12 2.6l1.7 5.2 5.4.1-4.3 3.2 1.6 5.2-4.4-3.1-4.4 3.1 1.6-5.2-4.3-3.2 5.4-.1z"/><circle cx="12" cy="12" r="9.2" opacity=".35"/>',
  continue: '<path d="M7 3.5h10M7 20.5h10M8 3.5c0 4 1.3 5.7 4 7 2.7-1.3 4-3 4-7M8 20.5c0-4 1.3-5.7 4-7 2.7 1.3 4 3 4 7"/><path d="M9.5 17.5c.7.9 1.5 1.4 2.5 1.6 1-.2 1.8-.7 2.5-1.6" opacity=".6"/>',
  character: '<path d="M4 18.5c1.2-4.6 3-7.6 8-9.4 5 1.8 6.8 4.8 8 9.4"/><path d="M8.2 9.4c-.7-4.4 1.1-7.4 3.8-7.4s4.5 3 3.8 7.4"/><path d="M9.4 9.6c1.7 1 3.5 1 5.2 0"/><circle cx="12" cy="14.2" r="1"/>',
  workshop: '<path d="M9 2.8h6M10.2 2.8v5.4L5.4 17c-.9 1.6.2 3.6 2 3.6h9.2c1.8 0 2.9-2 2-3.6l-4.8-8.8V2.8"/><path d="M7 15h10"/><circle cx="10" cy="18" r=".9"/><circle cx="14.2" cy="17.3" r=".6"/>',
  grimoire: '<path d="M12 5.2C9.8 3.9 6.6 3.4 3.2 3.9v15.2c3.4-.5 6.6 0 8.8 1.3 2.2-1.3 5.4-1.8 8.8-1.3V3.9c-3.4-.5-6.6 0-8.8 1.3z"/><path d="M12 5.2v15.2"/><path d="M6 7.5c1.4 0 2.6.2 3.6.6M6 11c1.4 0 2.6.2 3.6.6M14.4 8.1c1-.4 2.2-.6 3.6-.6M14.4 11.6c1-.4 2.2-.6 3.6-.6"/>',
  journal: '<path d="M6 3.2h11.4c.9 0 1.6.7 1.6 1.6v15.4l-3-1.7-3 1.7-3-1.7-3 1.7V4.8c0-.9.1-1.6 1-1.6z"/><path d="M8.5 7.5h7M8.5 11h7M8.5 14.5h4.5"/>',
  skills: '<path d="M12 21V8"/><path d="M12 12.5L7.2 8.6"/><path d="M12 15.5l4.8-3.9"/><circle cx="12" cy="4.2" r="2"/><circle cx="5.6" cy="7.2" r="1.6"/><circle cx="18.4" cy="9.6" r="1.6"/><path d="M9.6 20.6h4.8"/>',
  talents: '<path d="M5 19.5L10.4 5l2.1 6.5L17 7.5l2 12"/><circle cx="10.4" cy="4.6" r="1.4"/><circle cx="17.2" cy="6.8" r="1.2"/><circle cx="19.2" cy="20" r="1.2"/><circle cx="4.8" cy="20" r="1.2"/><path d="M8.2 13.3l4.3 1.2 3.1 3.1" opacity=".65"/>',
  research: '<path d="M9.5 3h5M11 3v6.2L6.2 18c-.7 1.2.2 2.8 1.6 2.8h8.4c1.4 0 2.3-1.6 1.6-2.8L13 9.2V3"/><path d="M8.2 15.4h7.6"/><circle cx="10.6" cy="18.3" r=".8"/><circle cx="13.8" cy="17.5" r=".5"/>',
  spells: '<rect x="3.4" y="6.2" width="10" height="14" rx="1.6" transform="rotate(-8 8.4 13.2)"/><rect x="10.4" y="4.4" width="10" height="14" rx="1.6" transform="rotate(7 15.4 11.4)"/><path d="M13.2 9.2l2.6.4-1.4 2.4 2 .9" opacity=".85"/>',
  storage: '<path d="M4 8.2l8-3.6 8 3.6v10.4l-8 3.4-8-3.4z"/><path d="M4 8.2l8 3.7 8-3.7M12 11.9v10.1"/><path d="M8 6.4l8 3.6v2.4" opacity=".6"/>',
  codex: '<circle cx="12" cy="12" r="9"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21"/><path d="M15.4 8.6l-2 4.8-4.8 2 2-4.8z"/>',
  achievements: '<path d="M7 4.2h10v5a5 5 0 0 1-10 0z"/><path d="M7 5.4H4.2v1.8c0 1.9 1.2 3.2 2.8 3.2M17 5.4h2.8v1.8c0 1.9-1.2 3.2-2.8 3.2"/><path d="M10 14.2h4M12 9.2v5M9 20.2h6M10.2 17.4h3.6"/>',
  settings: '<circle cx="12" cy="12" r="3.1"/><path d="M19.4 14.6a1.7 1.7 0 0 0 .3 1.9l.1.1-2.6 2.6-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-3.6v-.2a1.7 1.7 0 0 0-1.1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1-2.6-2.6.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H3v-3.6h.2a1.7 1.7 0 0 0 1.6-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1L7 3.9l.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.6v-.2h3.6v.2a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 6l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v3.6H21a1.7 1.7 0 0 0-1.6 1z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.4 9.2a2.7 2.7 0 0 1 5.2.8c0 1.8-2.6 2.2-2.6 4"/><circle cx="12" cy="17.4" r=".9" fill="currentColor" stroke="none"/>',
  back: '<path d="M15.5 4.5L7 12l8.5 7.5"/><path d="M7.4 12h13" opacity=".5"/>',
  chevron: '<path d="M9 5.5l6.5 6.5L9 18.5"/>',
  lock: '<rect x="5" y="10.4" width="14" height="10" rx="2"/><path d="M8 10.4V7.8a4 4 0 0 1 8 0v2.6"/><circle cx="12" cy="15.4" r="1.1" fill="currentColor" stroke="none"/>',
  check: '<path d="M4.5 12.5l4.8 4.8L19.5 7"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  gem: '<path d="M12 2.8l7.4 4.9-2.8 11.2L12 21.2l-4.6-2.3L4.6 7.7z"/><path d="M4.6 7.7l7.4 3.6 7.4-3.6M12 11.3v9.9M8.4 4.9l3.6 6.4 3.6-6.4" opacity=".7"/>',
  ore: '<path d="M6.8 8.2l5.2-3.4 5.4 3.6-1.2 8.8-4.2 2.4-4.4-2.2z"/><path d="M6.8 8.2l4.6 2.6 6-2.4M11.4 10.8l.6 8.8" opacity=".7"/>',
  shard: '<path d="M12 2.6l4.8 9.2L12 21.4 7.2 11.8z"/><path d="M7.2 11.8L12 13.6l4.8-1.8M12 13.6v7.8" opacity=".7"/>',
  potion: '<path d="M9.4 3h5.2M10.4 3v5.6L6.4 16c-.9 1.7.3 3.8 2.2 3.8h6.8c1.9 0 3.1-2.1 2.2-3.8l-4-7.4V3"/><path d="M8 14.6h8"/><circle cx="10.2" cy="17.4" r=".8"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.4l3.6 2.2"/>',
  skull: '<path d="M12 2.8c4 0 6.6 2.7 6.6 6.4 0 2.3-1 3.9-2 5v2.6h-9.2v-2.6c-1-1.1-2-2.7-2-5 0-3.7 2.6-6.4 6.6-6.4z"/><circle cx="9.2" cy="10.4" r="1.3" fill="currentColor" stroke="none"/><circle cx="14.8" cy="10.4" r="1.3" fill="currentColor" stroke="none"/><path d="M10.4 14.2v2.6M13.6 14.2v2.6M9.4 19.4v1.8M14.6 19.4v1.8"/>',
  volume: '<path d="M4 9.5h3.5L12 5.4v13.2L7.5 14.5H4z"/><path d="M15.4 9a4.2 4.2 0 0 1 0 6M17.8 6.6a7.6 7.6 0 0 1 0 10.8" opacity=".8"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  user: '<circle cx="12" cy="8" r="3.6"/><path d="M4.8 20.4c.7-4 3.6-6.2 7.2-6.2s6.5 2.2 7.2 6.2"/>',
  flame: '<path d="M12 21c3.7 0 6-2.4 6-5.5 0-4.5-4.4-6.4-4-12.5-2.6 1.3-4 4-4 6.4-1.1-.7-1.7-1.8-1.9-2.9C6.4 8.4 6 10.9 6 13.2 6 18 8.8 21 12 21z"/>',
  snow: '<path d="M12 2.6v18.8M4 7.2l16 9.6M20 7.2L4 16.8"/><path d="M9.4 4.4L12 7l2.6-2.6M9.4 19.6L12 17l2.6 2.6" opacity=".8"/>',
  bolt: '<path d="M13.6 2.4L5.8 13.2h5.1L10.4 21.6l7.8-10.8h-5.1z"/>',
  arcane: '<circle cx="12" cy="12" r="4.6"/><path d="M12 2.4v3M12 18.6v3M2.4 12h3M18.6 12h3M5.2 5.2l2.1 2.1M16.7 16.7l2.1 2.1M18.8 5.2l-2.1 2.1M7.3 16.7l-2.1 2.1"/>',
  leaf: '<path d="M19.6 4.4c-8.2-.5-13 3.3-13 8.6 0 3.3 2.5 5.7 5.7 5.7 5.3 0 7.8-6 7.3-14.3z"/><path d="M5.2 20.4c2.2-4.5 5.2-7.6 9.6-10" opacity=".8"/>',
  star: '<path d="M12 3.2l2.3 6.3 6.5.2-5.2 3.9 1.9 6.2-5.5-3.7-5.5 3.7 1.9-6.2-5.2-3.9 6.5-.2z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 10.6v6"/><circle cx="12" cy="7.4" r=".9" fill="currentColor" stroke="none"/>',
  sword: '<path d="M14.6 3.4l6 6-9.4 9.4-4.4 1.2 1.2-4.4z"/><path d="M4 20l4-4M10.6 8.8l4.6 4.6"/>',
};

const path = computed(() => ICONS[props.name] ?? ICONS.star);
</script>
