<script setup lang="ts">
import { computed } from "vue";
import { NAME_FONTS, PARTICLE_EFFECTS, styleOf, type NameStyle } from "../lib/profileStyle";

// Ник игрока с его стилем: шрифт, цвет или градиент, эффект, частицы.
// Либо передайте userId (стиль подтянется сам), либо готовый override (предпросмотр в редакторе).
// still = «тихий» режим для длинных списков: без анимации и без частиц.
const props = defineProps<{
  userId?: string | null;
  name: string;
  override?: NameStyle | null;
  still?: boolean;
}>();

const ns = computed<NameStyle | null>(() =>
  props.override !== undefined ? props.override : styleOf(props.userId).name_style,
);

const cls = computed(() => {
  const s = ns.value;
  if (!s) return "";
  return [
    "nm",
    `fx-${s.effect}`,
    s.fill === "gradient" || s.effect === "shimmer" ? "clip" : "",
    props.still ? "still" : "",
  ];
});

const css = computed(() => {
  const s = ns.value;
  if (!s) return {};
  const font = NAME_FONTS.find((f) => f.id === s.font);
  const lit = s.fill === "gradient" || s.effect === "shimmer";
  return {
    "--c1": s.c1,
    "--c2": s.c2,
    "--fill": s.fill === "gradient" ? `linear-gradient(90deg, ${s.c1}, ${s.c2})` : s.c1,
    "--sweep": s.fill === "gradient" ? s.c2 : "#ffffff",
    "--stroke": lit ? "rgba(8, 11, 10, 0.75)" : s.c2,
    "--fs": font?.scale ?? 1,
    fontFamily: font?.css ?? "inherit",
  };
});

// ---------- Частицы ----------
const COUNT: Record<string, number> = { redstone: 9, void: 10, nether: 11, enchant: 7 };
const RUNES = "ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊᛏᛒᛖᛗᛚᛜᛞᛟ";

const kind = computed(() => {
  const e = ns.value?.effect;
  return !props.still && e && PARTICLE_EFFECTS.includes(e) ? e : null;
});

// «случайные» числа 0..1 для каждой частицы: одинаковые при каждом показе, чтобы ничего не дёргалось
const frac = (x: number) => x - Math.floor(x);
const bits = computed(() => {
  const k = kind.value;
  if (!k) return [];
  return Array.from({ length: COUNT[k] }, (_, i) => {
    const seed = i * 12.9898 + props.name.length * 3.17;
    return {
      i,
      r1: frac(Math.sin(seed) * 43758.5453),
      r2: frac(Math.sin(seed + 78.233) * 24634.6345),
      r3: frac(Math.sin(seed + 39.425) * 51231.1357),
      glyph: RUNES[Math.floor(frac(Math.sin(seed + 5.5) * 9999.1) * RUNES.length)],
    };
  });
});
</script>

<template>
  <span v-if="kind" class="nm-host" :style="{ '--n': name.length }">
    <span :class="cls" :style="css">{{ name }}</span>
    <span :class="['nm-fx', kind]" aria-hidden="true">
      <i v-for="b in bits" :key="b.i" :style="{ '--r1': b.r1, '--r2': b.r2, '--r3': b.r3 }">{{
        kind === "enchant" ? b.glyph : ""
      }}</i>
    </span>
  </span>
  <span v-else :class="cls" :style="css">{{ name }}</span>
</template>

<style>
/* не scoped: стиль применяется внутри любых родителей (ellipsis в списках работает, т.к. display: inline) */
@property --nm-t {
  syntax: "<angle>";
  inherits: false;
  initial-value: 0deg;
}
@property --nm-k {
  syntax: "<number>";
  inherits: false;
  initial-value: 1;
}

.nm {
  color: var(--c1);
  font-size: calc(1em * var(--fs, 1));
  font-synthesis: none; /* у пиксельных и декоративных шрифтов нет жирного: не рисуем «ненастоящий» */
}
/* градиент или блик: заливаем текст фоном */
.nm.clip {
  color: transparent;
  background: var(--fill);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-box-decoration-break: clone;
  box-decoration-break: clone;
}
/* filter, а не text-shadow: тень не просвечивает сквозь прозрачные буквы градиента */
.nm.fx-glow {
  filter: drop-shadow(0 0 5px color-mix(in srgb, var(--c1) 65%, transparent))
    drop-shadow(0 0 1px color-mix(in srgb, var(--c1) 80%, transparent));
}
.nm.fx-neon {
  color: color-mix(in srgb, var(--c1) 45%, #fff);
  filter: drop-shadow(0 0 2px var(--c1)) drop-shadow(0 0 7px var(--c1)) drop-shadow(0 0 16px var(--c2));
}
.nm.fx-neon.clip {
  color: transparent;
}
.nm.fx-outline {
  -webkit-text-stroke: 1px var(--stroke);
  paint-order: stroke fill;
}
.nm.fx-pop {
  filter: drop-shadow(1px 1px 0 var(--c2)) drop-shadow(2px 2px 0 var(--c2));
}
.nm.fx-shimmer {
  background: linear-gradient(110deg, var(--c1) 30%, var(--sweep) 50%, var(--c1) 70%);
  background-size: 250% 100%;
  /* shorthand background сбрасывает clip, поэтому задаём его заново */
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: nm-sweep 2.6s linear infinite;
}
.nm.fx-shimmer.still {
  animation: none;
  background-position: 0 0;
}
@keyframes nm-sweep {
  from {
    background-position: 150% 0;
  }
  to {
    background-position: -50% 0;
  }
}

/* лёгкая подсветка эффектов Minecraft: остаётся и в списках, где частиц нет */
.nm.fx-redstone {
  filter: drop-shadow(0 0 4px rgba(255, 43, 43, 0.5));
}
.nm.fx-void {
  filter: drop-shadow(0 0 5px rgba(166, 75, 255, 0.6));
}
.nm.fx-nether {
  filter: drop-shadow(0 2px 5px rgba(255, 122, 26, 0.55));
}
.nm.fx-enchant {
  filter: drop-shadow(0 0 4px rgba(157, 107, 255, 0.55));
}

/* ---------- Частицы вокруг ника ---------- */
.nm-host {
  position: relative;
  display: inline-block;
  max-width: 100%;
}
.nm-fx {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.nm-fx i {
  position: absolute;
  display: block;
  font-style: normal;
  pointer-events: none;
  opacity: 0; /* без анимации (reduced motion) частиц просто нет */
}

/* Редстоун: красные пиксели вращаются вокруг ника по эллипсу */
.nm-fx.redstone i {
  left: 50%;
  top: 50%;
  width: calc(0.14em + var(--r2) * 0.1em);
  height: calc(0.14em + var(--r2) * 0.1em);
  min-width: 2px;
  min-height: 2px;
  background: color-mix(in srgb, #ff2b2b calc(55% + var(--r1) * 45%), #8a0000);
  box-shadow: 0 0 0.35em #ff2b2b;
  --a0: calc(var(--r1) * 360deg);
  --rx: calc(var(--n) * 0.3em + 0.55em);
  --ry: calc(0.7em + var(--r2) * 0.25em);
  translate: calc(cos(var(--nm-t) + var(--a0)) * var(--rx) - 50%)
    calc(sin(var(--nm-t) + var(--a0)) * var(--ry) - 50%);
  opacity: 1;
  animation: nm-orbit calc(3.2s + var(--r3) * 1.6s) linear infinite;
}
@keyframes nm-orbit {
  to {
    --nm-t: 360deg;
  }
}

/* Эндер: фиолетовые частицы портала по спирали стягиваются к нику и гаснут */
.nm-fx.void i {
  left: 50%;
  top: 50%;
  width: calc(0.12em + var(--r2) * 0.1em);
  height: calc(0.12em + var(--r2) * 0.1em);
  min-width: 2px;
  min-height: 2px;
  background: color-mix(in srgb, #d9a8ff calc(30% + var(--r1) * 70%), #6a1bff);
  box-shadow: 0 0 0.4em #a64bff;
  --a0: calc(var(--r1) * 360deg);
  --rx: calc(var(--n) * 0.34em + 0.9em);
  --ry: 1.05em;
  translate: calc(cos(var(--nm-t) + var(--a0)) * var(--rx) * var(--nm-k) - 50%)
    calc(sin(var(--nm-t) + var(--a0)) * var(--ry) * var(--nm-k) - 50%);
  animation: nm-suck calc(2.2s + var(--r3) * 1.6s) cubic-bezier(0.4, 0, 0.8, 0.6) infinite;
  animation-delay: calc(var(--r2) * -3.5s);
}
@keyframes nm-suck {
  0% {
    --nm-t: 0deg;
    --nm-k: 1;
    opacity: 0;
  }
  15% {
    opacity: 1;
  }
  85% {
    opacity: 0.9;
  }
  100% {
    --nm-t: 200deg;
    --nm-k: 0;
    opacity: 0;
  }
}

/* Огонь Незера: язык пламени вдоль нижней кромки и искры, которые поднимаются и гаснут */
.nm-fx.nether::after {
  content: "";
  position: absolute;
  left: -0.05em;
  right: -0.05em;
  bottom: -0.08em;
  height: 0.16em;
  background: linear-gradient(90deg, #c9230a, #ff8a1f, #ffd24a, #ff8a1f, #c9230a);
  filter: blur(1px);
  opacity: 0.85;
}
.nm-fx.nether i {
  bottom: 0.02em;
  left: calc(var(--r1) * 100%);
  width: calc(0.14em + var(--r2) * 0.1em);
  height: calc(0.14em + var(--r2) * 0.1em);
  min-width: 2px;
  min-height: 2px;
  background: #ffd24a;
  box-shadow: 0 0 0.3em #ff7a1a;
  animation: nm-flame calc(0.9s + var(--r2) * 0.9s) ease-out infinite;
  animation-delay: calc(var(--r3) * -1.8s);
}
@keyframes nm-flame {
  0% {
    transform: translate(0, 0.1em) scale(1);
    background: #fff1a8;
    opacity: 0;
  }
  15% {
    opacity: 1;
  }
  60% {
    background: #ff8a1f;
  }
  100% {
    transform: translate(calc((var(--r1) - 0.5) * 0.6em), -1.15em) scale(0.3);
    background: #c9230a;
    opacity: 0;
  }
}

/* Зачарование: руны парят вверх, как над столом зачарований */
.nm-fx.enchant i {
  bottom: 0;
  left: calc(var(--r1) * 100%);
  font-size: 0.55em;
  line-height: 1;
  font-family: "Segoe UI Historic", "Noto Sans Runic", "Segoe UI Symbol", sans-serif;
  color: color-mix(in srgb, #b9f5d0 55%, #c8a6ff);
  text-shadow: 0 0 0.45em #9d6bff;
  animation: nm-rise calc(2s + var(--r2) * 1.6s) ease-out infinite;
  animation-delay: calc(var(--r3) * -3.4s);
}
@keyframes nm-rise {
  0% {
    transform: translateY(0.3em);
    opacity: 0;
  }
  20% {
    opacity: 1;
  }
  100% {
    transform: translateY(-1.7em);
    opacity: 0;
  }
}
</style>