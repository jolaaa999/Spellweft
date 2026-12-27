<script setup lang="ts">
import { computed, useId } from "vue";
import { SKIES } from "../../../game/passage/skies";
import type { ExpeditionBiome } from "../../../game/expedition/types";
import { constellations, ridges, silhouettes } from "./horizon";

const props = defineProps<{ area: ExpeditionBiome }>();
const sky = computed(() => SKIES[props.area]);
const hills = computed(() => ridges(props.area));
const forms = computed(() => silhouettes(props.area));
const k = "horizon-" + useId();
const href = (suffix: string) => "url(#" + k + "-" + suffix + ")";
</script>

<template>
  <svg class="realm-sky" viewBox="0 0 1600 800" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient :id="k+'-dusk'" x2="0" y2="1">
        <stop :stop-color="sky.top" /><stop offset=".43" :stop-color="sky.ridge" />
        <stop offset=".68" :stop-color="sky.horizon"/><stop offset="1" :stop-color="sky.ink"/>
      </linearGradient>
      <linearGradient :id="k+'-fall'" x2="0" y2="1">
        <stop :stop-color="sky.ink" stop-opacity="0"/><stop offset=".48" :stop-color="sky.ink" stop-opacity=".88"/>
        <stop offset=".96" stop-color="#06111c"/>
      </linearGradient>
      <radialGradient :id="k+'-nimbus'">
        <stop :stop-color="sky.horizon" stop-opacity=".86"/><stop offset=".55" :stop-color="sky.horizon" stop-opacity=".23"/>
        <stop offset="1" :stop-color="sky.mist" stop-opacity="0"/>
      </radialGradient>
      <g :id="k+'-trees'" fill="currentColor">
        <path d="M-13 0Q-4-66 -24-129L-73-182 -27-149 -6-104 -8-185 8-220 6-157 41-184 67-237 52-178 7-133 6-73 25-95 58-101 20-80 12-49 28 0Z"/>
        <path d="M-109-149Q-133-176-90-196C-107-223-61-249-27-227C-19-280 73-278 69-225Q129-225 100-176L54-175 23-165 10-174 -17-164 -32-190 -60-170Z"/>
        <path d="M-58-217Q-12-260 36-237L71-203 55-199 40-220 15-201 1-220 -16-208Z" :fill="sky.mist" opacity=".2"/>
        <path d="M48-185q5 19-4 49M65-189q-1 38-15 79M-70-192q-5 42 12 70" stroke="currentColor" fill="none" stroke-width="3"/>
      </g>
      <g :id="k+'-crane'" stroke="currentColor" fill="currentColor">
        <path d="M-116 0L-57-51-28-150 36-94 78-181 124 0Z"/>
        <path d="M-60-35 3-254 57-33 M-39-159 26-159M-96-226 129-275 127-250-93-204Z" fill="none" stroke-width="12"/>
        <path d="M-88-220 4-302 120-266 M-54-112 38-136 -32-190 16-230 M105-259V-141" fill="none" stroke-width="5"/>
        <path d="M85-151h40l-5 30H91Z" />
        <path d="M96-144h15l-4 10H99Z" :fill="sky.horizon"/>
      </g>
      <g :id="k+'-caps'" fill="currentColor">
        <path d="M-55 0C-25-44 17-132 -18-183L26-185C45-63-15-35 24 0ZM34 0Q119-48 79-101L98-101Q139-42 69 0Z"/>
        <path d="M-110-160C-133-205-58-210-35-280C-13-361 25-260 61-235C172-168 83-125-110-160Z"/>
        <path d="M-93-169Q-34-194 97-171Q-6-116-93-169Z" :fill="sky.horizon" opacity=".57"/>
        <path d="M37-91C61-120 82-165 104-147S126-105 157-101Q180-77 37-91Z"/>
        <ellipse cx="-32" cy="-237" rx="7" ry="11" :fill="sky.horizon"/><ellipse cx="44" cy="-201" rx="13" ry="8" :fill="sky.mist" />
      </g>
      <g :id="k+'-ice'" fill="currentColor">
        <path d="M-89-3 -110-114 -48-135 -24-276 19-177 41-204 67-327 95-241 115-14Z"/>
        <path d="M-80-6 -48-135 -24-276 -4-148 -33-168 -51-92 M67-327 82-174 59-204 25-111 41-204Z" :fill="sky.mist" opacity=".46"/>
        <path d="M-39-215 -24-276 -4-180 -22-218 -17-183Z M52-239 67-327 95-241 73-272 73-232 66-266Z" fill="#d8f8ff" opacity=".62"/>
        <path d="M-75 0 -54-53 -82-43 -62-93 -77-83 -64-128 -72-121 -54-187 -29-119 -39-127 -22-86 -38-94 -14-42 -40-53 -29 0Z"/>
      </g>
      <g :id="k+'-bell'" fill="currentColor">
        <path fill-rule="evenodd" d="M-89 10V-112H-57V-172H-49V-261H-27L-6-323 13-263 38-261V-172H55V-93H86V10ZM-26-230V-177H18V-230Q-4-271-26-230Z M-12-81V-21H4V-81Q-4-100-12-81Z"/>
        <path d="M-68-248 -33-283 -24-276 -8-343 21-280 39-288 59-244 7-260Z M-74-157H57L39-142H-59Z"/>
        <path d="M-18-190C-11-222-7-194-5-234L4-221 12-188Z" :fill="sky.horizon"/>
        <path d="M-46-139V-36M29-132V-32" :stroke="sky.mist" opacity=".42" stroke-width="3"/>
      </g>
      <g :id="k+'-fins'" fill="currentColor">
        <path d="M-140-62Q-74-69-6-289Q1-241-5-182Q91-237 121-296Q87-172 20-115Q82-137 155-104Q63-115 24-39L-38 0Z"/>
        <path d="M-15-249Q-36-136-120-69Q-57-109-15-249Z M0-159Q70-211 94-244Q66-154-23-114Z" :fill="sky.mist" opacity=".42"/>
        <path d="M-98-300-77-326-51-305-76-239Z" />
        <path d="M-98-300-77-326-77-284Z" :fill="sky.horizon" opacity=".8"/>
      </g>
    </defs>
    <path d="M0 0H1600V800H0Z" :fill="href('dusk')"/>
    <circle cx="1000" cy="279" r="440" :fill="href('nimbus')"/>
    <circle cx="1000" cy="279" r="125" :fill="sky.horizon" opacity=".59"/>
    <g :stroke="sky.horizon" opacity=".42" fill="none">
      <circle cx="1000" cy="279" r="138"/><ellipse cx="1000" cy="279" rx="342" ry="79" transform="rotate(-18 1000 279)" />
    </g>
    <g fill="#ffefc5">
      <path v-for="(star,i) in constellations" :key="i" :transform="star.transform"
            :d="star.bright ? 'M0-7 1-1 6 0 1 1 0 7 -1 1 -6 0 -1-1Z' : 'M0-2 1.5 0 0 2 -1.5 0Z'" :opacity="star.bright ? .95 : .58"/>
    </g>
    <g class="mountains">
      <path :d="hills[0]" :fill="sky.mist" opacity=".68"/>
      <path :d="hills[1]" :fill="sky.ridge" opacity=".77"/>
      <path d="M0 407 Q420 283 749 449T1600 333L1600 484Q1303 549 783 463T0 437Z" :fill="sky.horizon" opacity=".11"/>
    </g>
    <g class="silhouettes">
      <use v-for="(figure,i) in forms" :key="i" :transform="figure.transform" :color="i%3 ? sky.ink : sky.ridge"
           :href="'#'+k+'-'+({forest:'trees',ice:'ice',ruins:'bell',fungal:'caps',abyss:'fins',mine:'crane'}[area])" />
      <path :d="hills[2]" :fill="sky.ink"/>
      <path d="M0 551Q490 514 899 629Q1340 734 1600 473V800H0Z" :fill="sky.ridge" opacity=".45"/>
      <path d="M0 591Q374 602 644 653Q1100 710 1600 540V800H0Z" :fill="sky.ink"/>
    </g>
    <path d="M0 269H1600V800H0Z" :fill="href('fall')"/>
  </svg>
</template>

<style scoped>
.realm-sky { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; }
@media (prefers-reduced-motion: no-preference) {
  .mountains { animation: distance 1.6s cubic-bezier(.19,.76,.2,1) both; }
  .silhouettes { animation: approach 1.6s cubic-bezier(.19,.76,.2,1) both; transform-origin: 50% 78%; }
  @keyframes distance { from { transform: translateY(23px); } }
  @keyframes approach { from { transform: scale(.9) translateY(48px); } }
}
</style>
