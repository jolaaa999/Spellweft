<template>
  <div class="page-backdrop" aria-hidden="true">
    <div class="page-backdrop-glow" />
    <svg class="page-backdrop-rings" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice">
      <defs>
        <radialGradient id="pageGlow" cx="50%" cy="46%" r="55%">
          <stop offset="0%" stop-color="#599692" stop-opacity=".28" />
          <stop offset="100%" stop-color="#06131a" stop-opacity="0" />
        </radialGradient>
      </defs>
      <rect width="1600" height="900" fill="url(#pageGlow)" />
      <g class="page-rings" fill="none" stroke="#edc47b" stroke-opacity=".13">
        <circle cx="800" cy="420" r="300" />
        <circle cx="800" cy="420" r="252" stroke-dasharray="3 14" />
        <circle cx="800" cy="420" r="188" />
        <path d="M800 120v600M500 420h600M588 208l424 424M1012 208L588 632" stroke-opacity=".07" />
      </g>
      <g fill="#f7edda" opacity=".4">
        <circle cx="140" cy="120" r="1.4" /><circle cx="420" cy="72" r="1" /><circle cx="1180" cy="150" r="1.2" />
        <circle cx="1460" cy="320" r="1.6" /><circle cx="220" cy="640" r="1.1" /><circle cx="1360" cy="720" r="1.3" />
      </g>
    </svg>
    <div class="page-backdrop-arches" />
    <div class="page-backdrop-grain" />
  </div>
</template>
