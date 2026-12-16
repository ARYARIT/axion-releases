<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

const props = defineProps<{ modelValue: string }>();
const emit = defineEmits<{ (e: "update:modelValue", v: string): void }>();

const PRESETS = ["#ef762d", "#3fa7ff", "#5fbf5a", "#a566ff", "#e5484d", "#f1c66e", "#5fd7e0", "#ff6fb1"];

const open = ref(false);
const root = ref<HTMLElement | null>(null);
const svEl = ref<HTMLElement | null>(null);

const h = ref(0);
const s = ref(0);
const v = ref(1);
let lastEmitted = "";

const clamp = (x: number) => Math.min(1, Math.max(0, x));

function hsvToHex(hh: number, ss: number, vv: number) {
  const f = (n: number) => {
    const k = (n + hh / 60) % 6;
    return vv - vv * ss * Math.max(0, Math.min(k, 4 - k, 1));
  };
  const to = (x: number) => Math.round(x * 255).toString(16).padStart(2, "0");
  return `#${to(f(5))}${to(f(3))}${to(f(1))}`;
}

function hexToHsv(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let hue = 0;
  if (d) {
    if (max === r) hue = ((g - b) / d) % 6;
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  return { h: hue, s: max ? d / max : 0, v: max };
}

function loadFrom(hex: string) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return;
  const c = hexToHsv(hex);
  // у серых цветов оттенок не определён, поэтому оставляем прежний
  if (c.s > 0 && c.v > 0) h.value = c.h;
  s.value = c.s;
  v.value = c.v;
}

watch(
  () => props.modelValue,
  (val) => {
    if (val.toLowerCase() !== lastEmitted) loadFrom(val);
  },
  { immediate: true },
);

const current = computed(() => hsvToHex(h.value, s.value, v.value));
const svBg = computed(
  () => `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${h.value} 100% 50%))`,
);

function commit() {
  lastEmitted = current.value;
  emit("update:modelValue", current.value);
}

let dragging = false;
function svMove(e: PointerEvent) {
  const r = svEl.value!.getBoundingClientRect();
  s.value = clamp((e.clientX - r.left) / r.width);
  v.value = 1 - clamp((e.clientY - r.top) / r.height);
  commit();
}
function svDown(e: PointerEvent) {
  dragging = true;
  svEl.value!.setPointerCapture(e.pointerId);
  svMove(e);
}
function svDrag(e: PointerEvent) {
  if (dragging) svMove(e);
}
function onHue(e: Event) {
  h.value = Number((e.target as HTMLInputElement).value);
  commit();
}
function onHex(e: Event) {
  const el = e.target as HTMLInputElement;
  const val = "#" + el.value.replace(/[^0-9a-f]/gi, "").slice(0, 6);
  if (val.length === 7) {
    loadFrom(val);
    commit();
  }
  el.value = current.value.slice(1);
}
function pickPreset(c: string) {
  loadFrom(c);
  commit();
}

function outside(e: PointerEvent) {
  if (open.value && root.value && !root.value.contains(e.target as Node)) open.value = false;
}
onMounted(() => document.addEventListener("pointerdown", outside));
onBeforeUnmount(() => document.removeEventListener("pointerdown", outside));
</script>

<template>
  <div ref="root" class="cp">
    <button class="cp-swatch" type="button" :style="{ background: modelValue }" @click="open = !open"></button>
    <div v-if="open" class="cp-pop">
      <div ref="svEl" class="cp-sv" :style="{ background: svBg }" @pointerdown="svDown" @pointermove="svDrag" @pointerup="dragging = false">
        <i class="cp-knob" :style="{ left: s * 100 + '%', top: (1 - v) * 100 + '%', background: current }"></i>
      </div>
      <input class="cp-hue" type="range" min="0" max="360" :value="h" @input="onHue" />
      <label class="cp-row">
        <span>#</span>
        <input class="cp-hex" :value="current.slice(1)" maxlength="6" spellcheck="false" @change="onHex" />
        <i class="cp-preview" :style="{ background: current }"></i>
      </label>
      <div class="cp-presets">
        <button v-for="c in PRESETS" :key="c" type="button" :style="{ background: c }" @click="pickPreset(c)"></button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.cp {
  position: relative;
  display: inline-block;
}
.cp-swatch {
  width: 40px;
  height: 28px;
  border: 1px solid var(--line, #3a2a22);
  cursor: pointer;
  padding: 0;
}
.cp-pop {
  position: absolute;
  z-index: 60;
  top: calc(100% + 8px);
  left: 0;
  width: 232px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px;
  color: #eee;
  background: var(--panel, #120d0c);
  border: 1px solid var(--line, #3a2a22);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.6);
}
.cp-sv {
  position: relative;
  height: 140px;
  cursor: crosshair;
  touch-action: none;
  border: 1px solid var(--line, #3a2a22);
}
.cp-knob {
  position: absolute;
  width: 14px;
  height: 14px;
  margin: -7px 0 0 -7px;
  border: 2px solid #fff;
  border-radius: 50%;
  box-shadow: 0 0 0 1px #000;
  pointer-events: none;
}
.cp-hue {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 12px;
  margin: 0;
  background: linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00);
  border: 1px solid var(--line, #3a2a22);
  outline: none;
}
.cp-hue::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 8px;
  height: 18px;
  background: #fff;
  border: 1px solid #000;
  cursor: pointer;
}
.cp-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.cp-hex {
  flex: 1;
  min-width: 0;
  padding: 5px 8px;
  font: inherit;
  color: #eee;
  background: var(--bg-deep, #0a0706);
  border: 1px solid var(--line, #3a2a22);
  text-transform: lowercase;
}
.cp-preview {
  width: 28px;
  height: 28px;
  border: 1px solid var(--line, #3a2a22);
}
.cp-presets {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.cp-presets button {
  width: 22px;
  height: 22px;
  padding: 0;
  cursor: pointer;
  border: 1px solid var(--line, #3a2a22);
}
.cp-presets button:hover {
  border-color: #fff;
}
</style>