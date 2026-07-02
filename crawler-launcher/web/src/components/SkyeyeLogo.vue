<template>
  <span class="skyeye-logo" aria-label="东风天眼">
    <svg class="skyeye-logo__frame" viewBox="0 0 72 48" aria-hidden="true">
      <path class="skyeye-logo__fill" d="M4.5 24C17.4 6.2 43.9 4.1 67.5 24C48.9 43.9 19.1 42.1 4.5 24Z" />
      <path class="skyeye-logo__line" d="M4.5 24C17.4 6.2 43.9 4.1 67.5 24" />
      <path class="skyeye-logo__line" d="M4.5 24C19.1 42.1 48.9 43.9 67.5 24" />
      <path class="skyeye-logo__cut" d="M5 24L14.4 17.7" />
      <path class="skyeye-logo__cut" d="M67 24L57.6 17.7" />
    </svg>
    <span class="skyeye-logo__iris" aria-hidden="true">
      <img class="skyeye-logo__iris-mark" :src="dongfengLogo" alt="" />
    </span>
  </span>
</template>

<script setup lang="ts">
import dongfengLogo from '../assets/dongfeng-double-swallow-logo.png';
</script>

<style scoped>
.skyeye-logo {
  position: relative;
  width: var(--skyeye-logo-width, 76px);
  height: var(--skyeye-logo-height, 50px);
  display: block;
  filter: var(--skyeye-logo-filter, drop-shadow(0 0 18px rgba(64, 158, 255, 0.34)));
}
.skyeye-logo__frame {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
}
.skyeye-logo__fill {
  fill: rgba(4, 18, 36, 0.72);
  stroke: rgba(65, 175, 255, 0.26);
  stroke-width: 1;
}
.skyeye-logo__line {
  fill: none;
  stroke: #d9f3ff;
  stroke-width: var(--skyeye-logo-line-width, 3);
  stroke-linecap: round;
  stroke-linejoin: round;
}
.skyeye-logo__cut {
  fill: none;
  stroke: #57c8ff;
  stroke-width: 1.8;
  stroke-linecap: round;
  opacity: 0.9;
}
.skyeye-logo__iris {
  position: absolute;
  left: 50%;
  top: 50%;
  width: var(--skyeye-logo-iris-size, 32px);
  height: var(--skyeye-logo-iris-size, 32px);
  overflow: hidden;
  border-radius: 50%;
  border: 1.5px solid #7edcff;
  background: #061327;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.78), 0 0 16px rgba(36, 182, 255, 0.72), inset 0 0 7px rgba(36, 182, 255, 0.36);
  transform: translate(-50%, -50%);
}
.skyeye-logo__iris::after {
  content: '';
  position: absolute;
  left: var(--skyeye-logo-glint-left, 7px);
  top: var(--skyeye-logo-glint-top, 6px);
  width: var(--skyeye-logo-glint-size, 4px);
  height: var(--skyeye-logo-glint-size, 4px);
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.72);
  box-shadow: 0 0 6px rgba(255, 255, 255, 0.58);
}
.skyeye-logo__iris-mark {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 110%;
  height: 106%;
  object-fit: cover;
  transform: translate(-50%, -50%);
}
</style>
