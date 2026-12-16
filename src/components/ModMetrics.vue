<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { Flame, Package, Rocket, X } from "@lucide/vue";
import { profileOf, type PerfNode, type Profile } from "../lib/modPerf";
import { t } from "../lib/i18n";

const props = defineProps<{ nodes: PerfNode[]; packName: string }>();
const emit = defineEmits<{ (e: "close"): void }>();

type Mode = "load" | "boost";
type Res = "all" | "cpu" | "gpu" | "ram";
const RES = ["all", "cpu", "gpu", "ram"] as const;

const mode = ref<Mode>("load");
const res = ref<Res>("all");
const picked = ref<string | null>(null);
const showAll = ref(false);
const brokenIcons = reactive(new Set<string>());

const closing = ref(false);
function close() {
  if (closing.value) return;
  closing.value = true;
  setTimeout(() => emit("close"), 160);
}

const items = computed(() => props.nodes.filter((n) => n.enabled).map((n) => ({ n, p: profileOf(n) })));
const disabledCount = computed(() => props.nodes.filter((n) => !n.enabled).length);

function val(p: Profile, r: Res, m: Mode) {
  const v = r === "all" ? (m === "boost" ? p.cpu + p.gpu : p.cpu + p.gpu + p.ram) : p[r];
  return m === "load" ? Math.max(v, 0) : Math.max(-v, 0);
}

const totals = computed(() => {
  const sum: Record<Res, number> = { all: 0, cpu: 0, gpu: 0, ram: 0 };
  for (const { p } of items.value) for (const r of RES) sum[r] += val(p, r, mode.value);
  return sum;
});

const CAPS: Record<Mode, Record<Res, number>> = {
  load: { all: 250, cpu: 80, gpu: 60, ram: 110 },
  boost: { all: 45, cpu: 25, gpu: 25, ram: 20 },
};
const fill = (r: Res) => Math.min(1, totals.value[r] / CAPS[mode.value][r]);
const RING = 2 * Math.PI * 32;

function levelOf(r: Res) {
  const f = fill(r);
  if (mode.value === "load") return t(f < 0.25 ? "Низкая" : f < 0.5 ? "Средняя" : f < 0.75 ? "Высокая" : "Очень высокая");
  return t(f < 0.05 ? "Нет эффекта" : f < 0.3 ? "Небольшое" : f < 0.6 ? "Заметное" : "Сильное");
}

const resTitle = (r: Res) => (r === "all" ? (mode.value === "boost" ? "FPS" : t("ОБЩАЯ")) : r.toUpperCase());
const resSub = (r: Res) =>
  t(
    r === "all"
      ? mode.value === "boost"
        ? "прирост кадров"
        : "суммарно"
      : r === "cpu"
        ? "процессор"
        : r === "gpu"
          ? "видеокарта"
          : "память",
  );

const ranked = computed(() =>
  items.value
    .map((x) => ({ n: x.n, p: x.p, v: val(x.p, res.value, mode.value) }))
    .filter((x) => x.v > 0.05)
    .sort((a, b) => b.v - a.v),
);
const total = computed(() => ranked.value.reduce((s, x) => s + x.v, 0));
const maxV = computed(() => ranked.value[0]?.v ?? 1);
const LIMIT = 14;
const visible = computed(() => (showAll.value ? ranked.value : ranked.value.slice(0, LIMIT)));

const R = 54;
const CIRC = 2 * Math.PI * R;
const PAL: Record<Mode, string[]> = {
  load: ["#ff5a4e", "#ef762d", "#ffc46b", "#ff8d84", "#d9a441", "#b8693a", "#4a5550"],
  boost: ["#5ee6d0", "#4fc27a", "#8be0a4", "#2fb5a0", "#a5f0d6", "#3d9f7a", "#4a5550"],
};
const segs = computed(() => {
  const list = ranked.value;
  if (!list.length || total.value <= 0) return [];
  const pal = PAL[mode.value];
  const top = list.slice(0, 6);
  const rest = total.value - top.reduce((s, x) => s + x.v, 0);
  const parts = [
    ...top.map((x, i) => ({ label: x.n.name, v: x.v, color: pal[i] })),
    ...(rest > 0.05 ? [{ label: t("Остальные"), v: rest, color: pal[6] }] : []),
  ];
  let acc = 0;
  return parts.map((p) => {
    const len = (p.v / total.value) * CIRC;
    const seg = {
      ...p,
      pct: Math.round((p.v / total.value) * 100),
      dash: `${Math.max(len - 2, 0.5)} ${CIRC}`,
      off: -acc,
    };
    acc += len;
    return seg;
  });
});

const detail = computed(() => {
  const f = picked.value;
  const hit = f ? items.value.find((i) => i.n.file === f) : null;
  if (hit) return hit;
  const top = ranked.value[0];
  return top ? { n: top.n, p: top.p } : null;
});
const AXIS = [
  { k: "cpu", label: "CPU" },
  { k: "gpu", label: "GPU" },
  { k: "ram", label: "RAM" },
] as const;
const barW = (v: number) => (Math.min(Math.abs(v), 10) / 10) * 50;
const fmt = (v: number) => (v > 0.05 ? "+" : v < -0.05 ? "−" : "") + Math.abs(v).toFixed(1);
const subtitle = computed(() => t("«{name}» · учтено включённых модов: {n}", { name: props.packName, n: items.value.length }));
const moreLabel = computed(() => (showAll.value ? t("Свернуть список") : t("Показать все ({n})", { n: ranked.value.length })));
const disabledNote = computed(() => t("Выключенные моды не учитываются: {n}.", { n: disabledCount.value }));

watch([mode, res], () => {
  picked.value = null;
  showAll.value = false;
});

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") close();
}
onMounted(() => window.addEventListener("keydown", onKey));
onBeforeUnmount(() => window.removeEventListener("keydown", onKey));
</script>

<template>
  <Teleport to="body">
    <div class="mm-backdrop" :class="{ closing }" @mousedown.self="close()">
      <div class="mm-box" :class="mode" role="dialog" aria-modal="true" :aria-label="t('Метрики нагрузки')">
        <header class="mm-head">
          <div>
            <h2>{{ mode === "load" ? t("Нагрузка на систему") : t("Что ускоряет игру") }}</h2>
            <p>{{ subtitle }}</p>
          </div>

          <div class="mm-switch" role="tablist">
            <span class="mm-thumb" :style="{ transform: mode === 'boost' ? 'translateX(100%)' : 'translateX(0)' }"></span>
            <button type="button" :class="{ on: mode === 'load' }" @click="mode = 'load'">
              <Flame :size="15" /> {{ t("Нагружают") }}
            </button>
            <button type="button" :class="{ on: mode === 'boost' }" @click="mode = 'boost'">
              <Rocket :size="15" /> {{ t("Ускоряют") }}
            </button>
          </div>

          <button class="mm-x" type="button" :aria-label="t('Закрыть')" @click="close()"><X :size="18" /></button>
        </header>

        <div class="mm-cards">
          <button
            v-for="r in RES"
            :key="r"
            type="button"
            class="mm-card"
            :class="{ on: res === r }"
            @click="res = r"
          >
            <svg viewBox="0 0 80 80" class="mm-ring">
              <circle cx="40" cy="40" r="32" class="track" />
              <circle
                cx="40"
                cy="40"
                r="32"
                class="val"
                :stroke-dasharray="`${fill(r) * RING} ${RING}`"
                transform="rotate(-90 40 40)"
              />
              <text x="40" y="44" text-anchor="middle">{{ Math.round(fill(r) * 100) }}%</text>
            </svg>
            <div class="mm-card-info">
              <b>{{ resTitle(r) }}</b>
              <small>{{ resSub(r) }}</small>
              <span class="lvl">{{ levelOf(r) }}</span>
            </div>
          </button>
        </div>

        <div class="mm-main">
          <section class="mm-list">
            <div v-if="!ranked.length" class="mm-empty">
              <Package :size="30" />
              <template v-if="mode === 'boost'">
                <b>{{ t("Ускорителей не найдено") }}</b>
                <span>{{ t("Среди включённых модов нет известных оптимизаторов для этого ресурса. Обычно ставят Sodium/Embeddium, Lithium, FerriteCore, ModernFix, а на 1.12.2 FoamFix, VanillaFix, BetterFPS.") }}</span>
              </template>
              <template v-else>
                <b>{{ t("Заметной нагрузки нет") }}</b>
                <span>{{ t("Ни один включённый мод не нагружает этот ресурс.") }}</span>
              </template>
            </div>

            <div v-else :key="mode + res" class="mm-rows">
              <div
                v-for="(x, i) in visible"
                :key="x.n.file"
                class="mm-row"
                :class="{ on: detail?.n.file === x.n.file, est: !x.p.known }"
                @click="picked = x.n.file"
              >
                <span class="mm-rank">{{ i + 1 }}</span>
                <img
                  v-if="x.n.icon && !brokenIcons.has(x.n.file)"
                  :src="x.n.icon"
                  alt=""
                  class="mm-ico"
                  @error="brokenIcons.add(x.n.file)"
                />
                <span v-else class="mm-ico ph"><Package :size="13" /></span>
                <div class="mm-bar-col">
                  <div class="mm-name">
                    <span>{{ x.n.name }}</span>
                    <em v-if="!x.p.known" :title="t('Нет в базе, приблизительная оценка')">{{ t("~оценка") }}</em>
                  </div>
                  <div class="mm-track">
                    <i
                      class="mm-fill"
                      :style="{ width: Math.max(4, (x.v / maxV) * 100) + '%', animationDelay: i * 30 + 'ms' }"
                    ></i>
                  </div>
                </div>
                <span class="mm-val">
                  <b>{{ x.v.toFixed(1) }}</b>
                  <small>{{ Math.round((x.v / total) * 100) }}%</small>
                </span>
              </div>

              <button v-if="ranked.length > LIMIT" type="button" class="mm-more" @click="showAll = !showAll">
                {{ moreLabel }}
              </button>
            </div>
          </section>

          <aside class="mm-side">
            <div v-if="segs.length" class="mm-donut">
              <svg viewBox="0 0 140 140" class="mm-donut-svg">
                <circle cx="70" cy="70" :r="R" class="d-track" />
                <circle
                  v-for="s in segs"
                  :key="s.label"
                  cx="70"
                  cy="70"
                  :r="R"
                  class="d-seg"
                  :stroke="s.color"
                  :stroke-dasharray="s.dash"
                  :stroke-dashoffset="s.off"
                  transform="rotate(-90 70 70)"
                />
                <text x="70" y="66" text-anchor="middle" class="d-big">{{ ranked.length }}</text>
                <text x="70" y="82" text-anchor="middle" class="d-small">
                  {{ mode === "load" ? t("нагружают") : t("ускоряют") }}
                </text>
              </svg>
              <ul class="mm-legend">
                <li v-for="s in segs" :key="s.label">
                  <i :style="{ background: s.color }"></i>
                  <span>{{ s.label }}</span>
                  <b>{{ s.pct }}%</b>
                </li>
              </ul>
            </div>

            <div v-if="detail" class="mm-detail">
              <div class="mm-d-head">
                <img
                  v-if="detail.n.icon && !brokenIcons.has(detail.n.file)"
                  :src="detail.n.icon"
                  alt=""
                  class="mm-ico big"
                  @error="brokenIcons.add(detail.n.file)"
                />
                <span v-else class="mm-ico big ph"><Package :size="22" /></span>
                <div>
                  <b>{{ detail.n.name }}</b>
                  <small>{{ detail.n.version ? "v" + detail.n.version : detail.n.file }}</small>
                </div>
              </div>
              <p class="mm-note">{{ t(detail.p.note) }}</p>
              <div v-for="a in AXIS" :key="a.k" class="mm-ax">
                <span>{{ a.label }}</span>
                <div class="mm-ax-track">
                  <i
                    :class="detail.p[a.k] < 0 ? 'neg' : 'pos'"
                    :style="{ width: barW(detail.p[a.k]) + '%' }"
                  ></i>
                </div>
                <b :class="detail.p[a.k] < 0 ? 'neg' : detail.p[a.k] > 0.05 ? 'pos' : ''">{{ fmt(detail.p[a.k]) }}</b>
              </div>
              <small class="mm-ax-hint">
                <i class="pos"></i>{{ t("нагрузка") }} <i class="neg"></i>{{ t("экономия") }}
              </small>
            </div>
          </aside>
        </div>

        <footer class="mm-foot">
          {{ t("Это оценка по встроенной базе известных модов (для остальных по названию), а не замер. Для точных цифр используйте профайлер, например spark.") }}<template v-if="disabledCount"> {{ disabledNote }}</template>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.mm-backdrop {
  position: fixed;
  inset: 0;
  z-index: 970;
  display: grid;
  place-items: center;
  padding: 24px;
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 60%) 82%, transparent);
  animation: mm-fade 0.2s var(--ease-out);
}
.mm-box {
  --acc: #ff7a45;
  --acc2: #ff5a4e;
  --soft: rgba(255, 90, 78, 0.14);
  --line: rgba(255, 122, 69, 0.4);
  width: min(1040px, 100%);
  height: min(740px, calc(100vh - 48px));
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 20px;
  color: #edf2e7;
  background:
    radial-gradient(ellipse at 85% -10%, var(--soft), transparent 55%),
    color-mix(in srgb, var(--panel, #111614), #000 30%);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  box-shadow: 6px 6px 0 var(--bg-deep);
  animation: mm-pop 0.3s var(--ease-spring);
}
.mm-box.boost {
  --acc: #5ee6d0;
  --acc2: #4fc27a;
  --soft: rgba(94, 230, 208, 0.12);
  --line: rgba(94, 230, 208, 0.4);
}

.mm-head {
  display: flex;
  align-items: flex-start;
  gap: 16px;
}
.mm-head > div:first-child {
  flex: 1;
  min-width: 0;
}
.mm-head h2 {
  margin: 0;
  font-size: 20px;
}
.mm-head p {
  margin: 4px 0 0;
  font-size: 13px;
  color: #8a968c;
}
.mm-x {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  color: #edf2e7;
  background: transparent;
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  cursor: pointer;
}

.mm-switch {
  position: relative;
  display: grid;
  grid-template-columns: 1fr 1fr;
  padding: 3px;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
}
.mm-thumb {
  position: absolute;
  top: 3px;
  bottom: 3px;
  left: 3px;
  width: calc(50% - 3px);
  background: linear-gradient(135deg, var(--acc2), var(--acc));
  box-shadow: 0 0 14px var(--line, #343f38);
  transition: transform 0.28s var(--ease-spring);
}
.mm-switch button {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 28px;
  padding: 0 14px;
  font-size: 13px;
  font-weight: 600;
  color: #8a968c;
  background: transparent;
  border: 0;
  cursor: pointer;
  white-space: nowrap;
  transition: color 0.2s;
}
.mm-switch button.on {
  color: color-mix(in srgb, var(--panel, #111614), #000 40%);
}

.mm-cards {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
}
.mm-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  color: inherit;
  text-align: left;
  font: inherit;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
  cursor: pointer;
  transition: border-color 0.2s, background 0.2s, box-shadow 0.2s;
}
.mm-card:hover {
  background: color-mix(in srgb, var(--panel, #111614), #fff 2%);
}
.mm-card.on {
  border-color: var(--acc);
  background: linear-gradient(135deg, var(--soft), transparent 70%), color-mix(in srgb, var(--panel, #111614), #000 40%);
  box-shadow: 0 0 18px var(--soft);
}
.mm-ring {
  flex: none;
  width: 64px;
  height: 64px;
}
.mm-ring .track {
  fill: none;
  stroke: color-mix(in srgb, var(--panel, #111614), #fff 8%);
  stroke-width: 7;
}
.mm-ring .val {
  fill: none;
  stroke: var(--acc);
  stroke-width: 7;
  stroke-linecap: round;
  filter: drop-shadow(0 0 4px var(--acc));
  transition: stroke-dasharray 0.6s var(--ease-out), stroke 0.3s;
}
.mm-ring text {
  font-size: 15px;
  font-weight: 700;
  fill: #edf2e7;
}
.mm-card-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.mm-card-info b {
  font-size: 15px;
  letter-spacing: 0.5px;
}
.mm-card-info small {
  font-size: 11px;
  color: #8a968c;
}
.mm-card-info .lvl {
  align-self: flex-start;
  margin-top: 3px;
  padding: 0 7px;
  font-size: 11px;
  font-weight: 700;
  line-height: 18px;
  color: var(--acc);
  border: 1px solid var(--line, #343f38);
}

.mm-main {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 14px;
}
.mm-list {
  min-height: 0;
  overflow-y: auto;
  padding: 8px;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
}
.mm-side {
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.mm-empty {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 24px;
  text-align: center;
  font-size: 13px;
  line-height: 1.5;
  color: #6f7b72;
}
.mm-empty b {
  font-size: 15px;
  color: #b3bdb3;
}
.mm-rows {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.mm-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 8px;
  border-left: 3px solid transparent;
  cursor: pointer;
  transition: background 0.15s;
}
.mm-row:hover {
  background: color-mix(in srgb, var(--panel, #111614), #fff 4%);
}
.mm-row.on {
  background: var(--soft);
  border-left-color: var(--acc);
}
.mm-rank {
  flex: none;
  width: 20px;
  font-size: 12px;
  color: #6f7b72;
  text-align: right;
}
.mm-ico {
  flex: none;
  width: 28px;
  height: 28px;
  object-fit: cover;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
}
.mm-ico.ph {
  display: grid;
  place-items: center;
  color: #8a968c;
}
.mm-ico.big {
  width: 44px;
  height: 44px;
  box-shadow: 2px 2px 0 var(--bg-deep);
}
.mm-bar-col {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.mm-name {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 13px;
}
.mm-name span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mm-name em {
  flex: none;
  font-size: 10px;
  font-style: normal;
  color: #8a968c;
}
.mm-track {
  height: 8px;
  background: color-mix(in srgb, var(--panel, #111614), #fff 3%);
  overflow: hidden;
}
.mm-fill {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, var(--acc2), var(--acc));
  box-shadow: 0 0 10px var(--line, #343f38);
  transform-origin: left;
  animation: mm-grow 0.6s var(--ease-out) both;
}
.mm-row.est .mm-fill {
  opacity: 0.55;
}
.mm-val {
  flex: none;
  width: 56px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  line-height: 1.2;
}
.mm-val b {
  font-size: 13px;
  color: var(--acc);
}
.mm-val small {
  font-size: 11px;
  color: #6f7b72;
}
.mm-more {
  margin: 8px auto 4px;
  padding: 7px 16px;
  font-size: 13px;
  color: #edf2e7;
  background: transparent;
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  cursor: pointer;
}
.mm-more:hover {
  background: color-mix(in srgb, var(--panel, #111614), #fff 8%);
}

.mm-donut {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
}
.mm-donut-svg {
  flex: none;
  width: 110px;
  height: 110px;
}
.d-track {
  fill: none;
  stroke: color-mix(in srgb, var(--panel, #111614), #fff 3%);
  stroke-width: 16;
}
.d-seg {
  fill: none;
  stroke-width: 16;
  animation: mm-fade 0.5s ease-out both;
}
.d-big {
  font-size: 24px;
  font-weight: 800;
  fill: #edf2e7;
}
.d-small {
  font-size: 9px;
  fill: #8a968c;
}
.mm-legend {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.mm-legend li {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
}
.mm-legend li i {
  flex: none;
  width: 8px;
  height: 8px;
}
.mm-legend li span {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #b3bdb3;
}
.mm-legend li b {
  color: #edf2e7;
}

.mm-detail {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
}
.mm-d-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.mm-d-head > div {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.mm-d-head b {
  font-size: 15px;
}
.mm-d-head small {
  overflow: hidden;
  font-size: 11px;
  color: #8a968c;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mm-note {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: #b3bdb3;
}
.mm-ax {
  display: grid;
  grid-template-columns: 34px 1fr 40px;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.mm-ax > span {
  color: #8a968c;
}
.mm-ax > b {
  text-align: right;
  color: #6f7b72;
}
.mm-ax > b.pos {
  color: #ff8d84;
}
.mm-ax > b.neg {
  color: #4fc27a;
}
.mm-ax-track {
  position: relative;
  height: 8px;
  background: color-mix(in srgb, var(--panel, #111614), #fff 3%);
}
.mm-ax-track::after {
  content: "";
  position: absolute;
  top: -2px;
  bottom: -2px;
  left: 50%;
  width: 1px;
  background: color-mix(in srgb, var(--line, #343f38), #fff 12%);
}
.mm-ax-track i {
  position: absolute;
  top: 0;
  bottom: 0;
  transition: width 0.4s var(--ease-out);
}
.mm-ax-track i.pos {
  left: 50%;
  background: linear-gradient(90deg, var(--accent), #ff5a4e);
  box-shadow: 0 0 8px rgba(255, 90, 78, 0.5);
}
.mm-ax-track i.neg {
  right: 50%;
  background: linear-gradient(270deg, #5ee6d0, #4fc27a);
  box-shadow: 0 0 8px rgba(94, 230, 208, 0.45);
}
.mm-ax-hint {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: #6f7b72;
}
.mm-ax-hint i {
  width: 8px;
  height: 8px;
}
.mm-ax-hint i.pos {
  background: #ff5a4e;
}
.mm-ax-hint i.neg {
  margin-left: 8px;
  background: #4fc27a;
}

.mm-foot {
  font-size: 11px;
  color: #6f7b72;
}

.mm-backdrop.closing {
  animation: mm-fade-out 0.16s ease-in forwards;
  pointer-events: none;
}
.mm-backdrop.closing .mm-box {
  animation: mm-pop-out 0.16s ease-in forwards;
}
@media (max-width: 860px) {
  .mm-cards {
    grid-template-columns: repeat(2, 1fr);
  }
  .mm-main {
    grid-template-columns: 1fr;
    overflow-y: auto;
  }
  .mm-list {
    min-height: 320px;
  }
}
@keyframes mm-grow {
  from { transform: scaleX(0); }
}
@keyframes mm-fade {
  from { opacity: 0; }
}
@keyframes mm-pop {
  from { opacity: 0; transform: translateY(20px) scale(0.96); }
}
@keyframes mm-fade-out {
  to { opacity: 0; }
}
@keyframes mm-pop-out {
  to { opacity: 0; transform: translateY(10px) scale(0.97); }
}
</style>