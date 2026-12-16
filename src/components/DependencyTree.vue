<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { Activity, Package, Search, X } from "@lucide/vue";
import ModMetrics from "./ModMetrics.vue";
import { dependentsOf, requirementsOf, type GraphNode } from "../lib/modGraph";
import { intlLocale, t } from "../lib/i18n";

const props = defineProps<{ packId: number; packName: string }>();
const emit = defineEmits<{ (e: "close"): void; (e: "changed"): void }>();

const api = (window as any).api;

// подставляет значения с маркерами и режет готовую строку по ним: нечётные куски можно оформить отдельным тегом
function parts(key: string, params: Record<string, string | number>) {
  const wrapped = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, `\u0001${v}\u0001`]));
  return t(key, wrapped).split("\u0001");
}

const closing = ref(false);
function close() {
  if (closing.value) return;
  closing.value = true;
  setTimeout(() => emit("close"), 160);
}

const nodes = ref<GraphNode[]>([]);
const loading = ref(true);
const error = ref("");
const busy = ref(false);
const showMetrics = ref(false);
const selected = ref<string | null>(null);
const filter = ref("");
const showIso = ref(true);
const brokenIcons = reactive(new Set<string>());
// «Виртуально отключённые» моды: клик по узлу включает/выключает мод в симуляции
const simOff = reactive(new Set<string>());

const byFile = computed(() => new Map(nodes.value.map((n) => [n.file, n])));
const byName = (a: GraphNode, b: GraphNode) => a.name.localeCompare(b.name, intlLocale());
const q = computed(() => filter.value.trim().toLowerCase());
const matches = (n: GraphNode) => n.name.toLowerCase().includes(q.value) || n.file.toLowerCase().includes(q.value);

// ---------- Симуляция ----------
const broken = computed(() => {
  const s = new Set<string>();
  for (const f of simOff) {
    for (const n of dependentsOf(nodes.value, f)) if (!simOff.has(n.file)) s.add(n.file);
  }
  return s;
});

// ---------- Выбранный мод ----------
const sel = computed(() => (selected.value ? (byFile.value.get(selected.value) ?? null) : null));
const breaks = computed(() => (sel.value?.enabled ? dependentsOf(nodes.value, sel.value.file) : []));
const needs = computed(() => (sel.value && !sel.value.enabled ? requirementsOf(nodes.value, sel.value.file) : null));
const needsOn = computed(() => new Set((needs.value?.off ?? []).map((n) => n.file)));
const directRequires = computed(() =>
  (sel.value?.requires ?? []).map((f) => byFile.value.get(f)).filter((x): x is GraphNode => !!x).sort(byName),
);
const directUsers = computed(() =>
  (sel.value?.requiredBy ?? []).map((f) => byFile.value.get(f)).filter((x): x is GraphNode => !!x).sort(byName),
);

const stats = computed(() => ({
  total: nodes.value.length,
  linked: nodes.value.filter((n) => n.requires.length || n.requiredBy.length).length,
  problems: nodes.value.filter((n) => n.enabled && n.missing.length).length,
}));

// ---------- Раскладка графа ----------
const GAP_X = 240;
const GAP_Y = 68;
const ISO_COLS = 12;
const ISO_GAP = 72;

type Placed = { n: GraphNode; x: number; y: number; r: number; linked: boolean };

// Связанные моды раскладываются по слоям: слева те, кто зависит, справа — библиотеки.
const linkedLayout = computed(() => {
  const pos = new Map<string, { x: number; y: number }>();
  const all = byFile.value;
  const linked = nodes.value.filter(
    (n) => n.requires.some((f) => all.has(f)) || n.requiredBy.some((f) => all.has(f)),
  );
  const set = new Set(linked.map((n) => n.file));

  const comp = new Set<string>();
  const comps: GraphNode[][] = [];
  for (const n of linked) {
    if (comp.has(n.file)) continue;
    const list: GraphNode[] = [];
    const stack = [n];
    comp.add(n.file);
    while (stack.length) {
      const c = stack.pop()!;
      list.push(c);
      for (const f of [...c.requires, ...c.requiredBy]) {
        if (!set.has(f) || comp.has(f)) continue;
        comp.add(f);
        stack.push(all.get(f)!);
      }
    }
    comps.push(list);
  }
  comps.sort((a, b) => b.length - a.length);

  let yOff = 0;
  for (const list of comps) {
    const depth = new Map(list.map((n) => [n.file, 0] as const));
    for (let i = 0; i < list.length; i++) {
      let changed = false;
      for (const n of list) {
        for (const f of n.requires) {
          if (!depth.has(f)) continue;
          const want = Math.min(depth.get(f)! + 1, list.length);
          if (want > depth.get(n.file)!) {
            depth.set(n.file, want);
            changed = true;
          }
        }
      }
      if (!changed) break;
    }
    const maxD = Math.max(...depth.values());
    const layers: GraphNode[][] = Array.from({ length: maxD + 1 }, () => []);
    for (const n of [...list].sort(byName)) layers[maxD - depth.get(n.file)!].push(n);

    const idx = new Map<string, number>();
    const reindex = () => layers.forEach((l) => l.forEach((n, i) => idx.set(n.file, i)));
    reindex();
    for (let s = 0; s < 4; s++) {
      for (const l of layers) {
        const score = (n: GraphNode) => {
          const nb = [...n.requires, ...n.requiredBy].filter((f) => idx.has(f) && f !== n.file);
          return nb.length ? nb.reduce((a, f) => a + idx.get(f)!, 0) / nb.length : idx.get(n.file)!;
        };
        const sc = new Map(l.map((n) => [n.file, score(n)] as const));
        l.sort((a, b) => sc.get(a.file)! - sc.get(b.file)!);
        reindex();
      }
    }

    const h = Math.max(...layers.map((l) => l.length));
    layers.forEach((l, li) => {
      const off = ((h - l.length) * GAP_Y) / 2;
      l.forEach((n, i) => pos.set(n.file, { x: li * GAP_X, y: yOff + off + i * GAP_Y }));
    });
    yOff += h * GAP_Y + 40;
  }
  return { pos, height: yOff };
});

const drawn = computed<Placed[]>(() => {
  const { pos, height } = linkedLayout.value;
  const out: Placed[] = [];
  for (const n of nodes.value) {
    const p = pos.get(n.file);
    if (p) out.push({ n, x: p.x, y: p.y, r: 20, linked: true });
  }
  const iso = nodes.value
    .filter((n) => !pos.has(n.file))
    .filter((n) => (q.value ? matches(n) : showIso.value))
    .sort(byName);
  const top = height + (pos.size ? 30 : 0);
  iso.forEach((n, i) =>
    out.push({
      n,
      x: (i % ISO_COLS) * ISO_GAP,
      y: top + Math.floor(i / ISO_COLS) * ISO_GAP,
      r: 15,
      linked: false,
    }),
  );
  return out;
});

const placedBy = computed(() => new Map(drawn.value.map((d) => [d.n.file, d])));

function curve(a: Placed, b: Placed) {
  const dx = b.x - a.x;
  if (Math.abs(dx) < 1) {
    const c = 90;
    return `M${a.x} ${a.y}C${a.x + c} ${a.y},${b.x + c} ${b.y},${b.x} ${b.y}`;
  }
  const m = dx / 2;
  return `M${a.x} ${a.y}C${a.x + m} ${a.y},${b.x - m} ${b.y},${b.x} ${b.y}`;
}

const edges = computed(() => {
  const out: { key: string; d: string; cls: Record<string, boolean> }[] = [];
  const hasSim = simOff.size > 0;
  for (const a of drawn.value) {
    if (!a.linked) continue;
    for (const f of a.n.requires) {
      const b = placedBy.value.get(f);
      if (!b) continue;
      const hot = broken.value.has(a.n.file) && (simOff.has(f) || broken.value.has(f));
      const focus = selected.value === a.n.file || selected.value === f;
      out.push({
        key: `${a.n.file}>${f}`,
        d: curve(a, b),
        cls: {
          hot,
          focus: focus && !hot,
          dim: (hasSim && !hot) || (!!q.value && !(matches(a.n) || matches(b.n))),
          off: !a.n.enabled || !b.n.enabled,
        },
      });
    }
  }
  return out;
});

function stateOf(n: GraphNode, linked: boolean) {
  return {
    linked,
    sel: selected.value === n.file,
    sim: simOff.has(n.file),
    broken: broken.value.has(n.file),
    off: !n.enabled,
    need: selected.value !== n.file && needsOn.value.has(n.file),
    warn: n.enabled && n.missing.length > 0,
    faded: !!q.value && !matches(n),
  };
}

const short = (s: string) => (s.length > 18 ? s.slice(0, 17) + "…" : s);
const initialOf = (s: string) => (s.trim()[0] ?? "?").toUpperCase();
const cross = (r: number) => {
  const k = r * 0.45;
  return `M${-k} ${-k}L${k} ${k}M${k} ${-k}L${-k} ${k}`;
};

// ---------- Камера: перетаскивание и масштаб ----------
const svgEl = ref<SVGSVGElement | null>(null);
const tx = ref(0);
const ty = ref(0);
const k = ref(1);

function fit() {
  const el = svgEl.value;
  const list = drawn.value;
  if (!el || !list.length) return;
  const { width: w, height: h } = el.getBoundingClientRect();
  const xs = list.map((d) => d.x);
  const ys = list.map((d) => d.y);
  const minX = Math.min(...xs) - 70;
  const maxX = Math.max(...xs) + 70;
  const minY = Math.min(...ys) - 60;
  const maxY = Math.max(...ys) + 70;
  const bw = maxX - minX;
  const bh = maxY - minY;
  k.value = Math.max(0.15, Math.min(w / bw, h / bh, 1.2));
  tx.value = (w - bw * k.value) / 2 - minX * k.value;
  ty.value = (h - bh * k.value) / 2 - minY * k.value;
}

function onWheel(e: WheelEvent) {
  const el = svgEl.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;
  const f = e.deltaY < 0 ? 1.12 : 1 / 1.12;
  const nk = Math.min(3, Math.max(0.15, k.value * f));
  tx.value = mx - ((mx - tx.value) * nk) / k.value;
  ty.value = my - ((my - ty.value) * nk) / k.value;
  k.value = nk;
}

let drag: { x: number; y: number; tx: number; ty: number } | null = null;
let didDrag = false;

function onMove(e: PointerEvent) {
  if (!drag) return;
  const dx = e.clientX - drag.x;
  const dy = e.clientY - drag.y;
  if (!didDrag && Math.hypot(dx, dy) > 4) didDrag = true;
  if (didDrag) {
    tx.value = drag.tx + dx;
    ty.value = drag.ty + dy;
  }
}
function onUp() {
  drag = null;
  window.removeEventListener("pointermove", onMove);
  window.removeEventListener("pointerup", onUp);
}
function onDown(e: PointerEvent) {
  if (e.button !== 0) return;
  didDrag = false;
  drag = { x: e.clientX, y: e.clientY, tx: tx.value, ty: ty.value };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
}

// ---------- Действия ----------
function onNode(n: GraphNode) {
  if (didDrag) return;
  selected.value = n.file;
  if (!n.enabled) return;
  if (simOff.has(n.file)) simOff.delete(n.file);
  else simOff.add(n.file);
}

function onBgClick() {
  if (didDrag) return;
  selected.value = null;
}

function select(f: string) {
  selected.value = f;
}

function resetSim() {
  simOff.clear();
}

async function load() {
  loading.value = true;
  error.value = "";
  try {
    const r = await api.contentGraph(props.packId);
    if (!r.ok) {
      error.value = r.error;
      nodes.value = [];
      return;
    }
    nodes.value = r.data;
    if (selected.value && !byFile.value.has(selected.value)) selected.value = null;
    for (const f of [...simOff]) if (!byFile.value.has(f)) simOff.delete(f);
  } catch {
    error.value = t("Не удалось прочитать моды сборки");
  } finally {
    loading.value = false;
  }
}

async function setEnabled(files: string[], enabled: boolean) {
  if (busy.value || !files.length) return;
  busy.value = true;
  error.value = "";
  try {
    for (const f of files) {
      const r = await api.contentToggle(props.packId, "mod", f, enabled);
      if (!r.ok) {
        error.value = r.error;
        break;
      }
      if (f === selected.value) selected.value = r.data;
    }
  } catch {
    error.value = t("Не удалось изменить состояние");
  } finally {
    await load();
    emit("changed");
    busy.value = false;
  }
}

async function applySim() {
  const files = [...simOff, ...broken.value];
  simOff.clear();
  await setEnabled(files, false);
}

watch([showIso, q], () => nextTick(fit));

function onKey(e: KeyboardEvent) {
  if (showMetrics.value) return;
  if (e.key === "Escape") close();
}
onMounted(async () => {
  window.addEventListener("keydown", onKey);
  await load();
  await nextTick();
  fit();
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKey);
  onUp();
});
</script>

<template>
  <Teleport to="body">
    <div class="dt-backdrop" :class="{ closing }" @mousedown.self="close()">
      <div class="dt-box" role="dialog" aria-modal="true" :aria-label="t('Дерево зависимостей')">
        <header class="dt-head">
          <div>
            <h2>{{ t("Дерево зависимостей") }}</h2>
            <p>
              {{ t("«{name}» · модов: {total} · со связями: {linked}", { name: packName, total: stats.total, linked: stats.linked }) }}
              <template v-if="stats.problems"> · <span class="dt-warn-text">{{ t("не хватает зависимостей: {n}", { n: stats.problems }) }}</span></template>
            </p>
          </div>
          <div class="dt-head-actions">
            <button
              v-if="nodes.length"
              type="button"
              class="dt-metrics-btn"
              @click="showMetrics = true"
            >
              <Activity :size="15" /> {{ t("Нагрузка") }}
            </button>
            <button class="dt-x" type="button" :aria-label="t('Закрыть')" @click="close()"><X :size="18" /></button>
          </div>
        </header>

        <p v-if="error" class="dt-err">{{ error }}</p>

        <div v-if="loading" class="dt-empty">{{ t("Читаем моды…") }}</div>
        <div v-else-if="!nodes.length" class="dt-empty">
          <Package :size="30" />
          <span>{{ t("В сборке пока нет модов") }}</span>
        </div>

        <div v-else class="dt-cols">
          <section class="dt-left">
            <div class="dt-tools">
              <label class="dt-search">
                <Search :size="15" />
                <input v-model="filter" type="search" :placeholder="t('Найти мод')" />
              </label>
              <button type="button" class="dt-ghost" :class="{ on: showIso }" @click="showIso = !showIso">{{ t("Без связей") }}</button>
              <button type="button" class="dt-ghost" @click="fit">{{ t("Вписать") }}</button>
            </div>

            <div class="dt-legend">
              <span><i class="lg ok"></i>{{ t("включён") }}</span>
              <span><i class="lg sim"></i>{{ t("отключаете") }}</span>
              <span><i class="lg bad"></i>{{ t("перестанет работать") }}</span>
              <span><i class="lg need"></i>{{ t("нужен для включения") }}</span>
              <span><i class="lg off"></i>{{ t("выключен") }}</span>
            </div>

            <div class="dt-graph">
              <svg
                ref="svgEl"
                class="dt-svg"
                @pointerdown="onDown"
                @wheel.prevent="onWheel"
                @click="onBgClick"
              >
                <defs>
                  <clipPath id="dt-clip" clipPathUnits="objectBoundingBox">
                    <circle cx=".5" cy=".5" r=".5" />
                  </clipPath>
                  <filter id="dt-glow" x="-60%" y="-60%" width="220%" height="220%">
                    <feGaussianBlur stdDeviation="3.5" result="b" />
                    <feMerge>
                      <feMergeNode in="b" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                  <pattern
                    id="dt-grid"
                    width="44"
                    height="44"
                    patternUnits="userSpaceOnUse"
                    :patternTransform="`translate(${tx} ${ty}) scale(${k})`"
                  >
                    <path d="M44 0H0V44" fill="none" stroke="rgba(94,230,208,0.07)" stroke-width="1" />
                  </pattern>
                </defs>
                <rect width="100%" height="100%" fill="url(#dt-grid)" />

                <g :transform="`translate(${tx} ${ty}) scale(${k})`">
                  <g v-for="e in edges" :key="e.key" class="dt-edge" :class="e.cls">
                    <path class="under" :d="e.d" />
                    <path class="flow" :d="e.d" />
                  </g>

                  <g
                    v-for="d in drawn"
                    :key="d.n.file"
                    class="dt-node"
                    :class="stateOf(d.n, d.linked)"
                    :transform="`translate(${d.x} ${d.y})`"
                    @click.stop="onNode(d.n)"
                  >
                    <title>{{ d.n.name }}</title>
                    <circle class="halo" :r="d.r + 8" />
                    <circle class="body" :r="d.r" />
                    <image
                      v-if="d.n.icon && !brokenIcons.has(d.n.file)"
                      class="pic"
                      :href="d.n.icon"
                      :x="-d.r + 3"
                      :y="-d.r + 3"
                      :width="(d.r - 3) * 2"
                      :height="(d.r - 3) * 2"
                      clip-path="url(#dt-clip)"
                      preserveAspectRatio="xMidYMid slice"
                      @error="brokenIcons.add(d.n.file)"
                    />
                    <text v-else class="ini" text-anchor="middle" dominant-baseline="central">{{ initialOf(d.n.name) }}</text>
                    <path v-if="simOff.has(d.n.file)" class="cross" :d="cross(d.r)" />
                    <text class="lbl" :y="d.r + 16" text-anchor="middle">{{ short(d.n.name) }}</text>
                    <g v-if="d.linked && d.n.requiredBy.length" class="cnt" :transform="`translate(${d.r * 0.8} ${-d.r * 0.8})`">
                      <circle r="8" />
                      <text text-anchor="middle" dominant-baseline="central">{{ d.n.requiredBy.length }}</text>
                    </g>
                    <g v-if="d.n.enabled && d.n.missing.length" class="wbadge" :transform="`translate(${d.r * 0.8} ${d.r * 0.8})`">
                      <circle r="8" />
                      <text text-anchor="middle" dominant-baseline="central">!</text>
                    </g>
                  </g>
                </g>
              </svg>

              <div v-if="!drawn.length" class="dt-noresult">
                <Package :size="28" />
                <span>{{ q ? t("Ничего не найдено") : t("Связей между модами нет. Включите «Без связей».") }}</span>
              </div>

              <div class="dt-hint">{{ t("Колесо — масштаб · перетаскивание — сдвиг · клик по моду — отключить/вернуть") }}</div>
            </div>
          </section>

          <section class="dt-right">
            <div v-if="simOff.size" class="dt-box-info" :class="broken.size ? 'bad' : 'good'">
              <h4>{{ t("Режим проверки") }}</h4>
              <p>
                {{ t("Отключаете: {n}", { n: simOff.size }) }}
                <template v-if="broken.size"> · <template v-for="(s, i) in parts('перестанут работать: {n}', { n: broken.size })" :key="i"><b v-if="i % 2">{{ s }}</b><template v-else>{{ s }}</template></template></template>
                <template v-else> · {{ t("ничего не сломается") }}</template>
              </p>
              <div class="dt-actions row">
                <button type="button" class="dt-btn danger" :disabled="busy" @click="applySim">
                  {{ t("Отключить по-настоящему ({n})", { n: simOff.size + broken.size }) }}
                </button>
                <button type="button" class="dt-btn ghost" :disabled="busy" @click="resetSim">{{ t("Сбросить") }}</button>
              </div>
            </div>

            <div v-if="!sel" class="dt-pick">
              <Package :size="34" />
              <p>{{ t("Нажмите на мод в графе: он «отключится», а все, что без него не заработает, загорится красным.") }}</p>
            </div>

            <template v-else>
              <div class="dt-card">
                <img
                  v-if="sel.icon && !brokenIcons.has(sel.file)"
                  :src="sel.icon"
                  alt=""
                  class="dt-ico big"
                  @error="brokenIcons.add(sel.file)"
                />
                <span v-else class="dt-ico big ph"><Package :size="24" /></span>
                <div class="dt-card-info">
                  <b>{{ sel.name }}</b>
                  <small>{{ sel.version ? "v" + sel.version + " · " : "" }}{{ sel.file }}</small>
                  <span class="dt-chip" :class="sel.enabled ? 'on' : 'off'">{{ sel.enabled ? t("Включён") : t("Отключён") }}</span>
                </div>
              </div>

              <div v-if="sel.enabled" class="dt-box-info" :class="breaks.length ? 'bad' : 'good'">
                <template v-if="breaks.length">
                  <h4>{{ t("Если отключить, перестанут работать: {n}", { n: breaks.length }) }}</h4>
                  <ul class="dt-list">
                    <li v-for="n in breaks" :key="n.file" @click="select(n.file)">
                      <img v-if="n.icon && !brokenIcons.has(n.file)" :src="n.icon" alt="" class="dt-ico sm" @error="brokenIcons.add(n.file)" />
                      <span v-else class="dt-ico sm ph"><Package :size="12" /></span>
                      <span>{{ n.name }}</span>
                    </li>
                  </ul>
                </template>
                <template v-else>
                  <h4>{{ t("Ничего не сломается") }}</h4>
                  <p>{{ t("От этого мода не зависит ни один включённый мод.") }}</p>
                </template>
              </div>

              <div v-else class="dt-box-info" :class="needs && (needs.off.length || needs.missing.length) ? 'warn' : 'good'">
                <template v-if="needs && (needs.off.length || needs.missing.length)">
                  <h4>{{ t("Чтобы включить, нужны ещё моды") }}</h4>
                  <ul class="dt-list">
                    <li v-for="n in needs.off" :key="n.file" @click="select(n.file)">
                      <span class="dt-ico sm ph"><Package :size="12" /></span>
                      <span>{{ n.name }} <em>({{ t("выключен") }})</em></span>
                    </li>
                    <li v-for="m in needs.missing" :key="m" class="miss">
                      <span class="dt-ico sm ph">?</span>
                      <span>{{ m }} <em>({{ t("не установлен") }})</em></span>
                    </li>
                  </ul>
                </template>
                <template v-else>
                  <h4>{{ t("Можно включать") }}</h4>
                  <p>{{ t("Все нужные моды уже включены.") }}</p>
                </template>
              </div>

              <div v-if="!sel.enabled" class="dt-actions">
                <button type="button" class="dt-btn" :disabled="busy" @click="setEnabled([sel.file], true)">{{ t("Включить") }}</button>
                <button
                  v-if="needs && needs.off.length"
                  type="button"
                  class="dt-btn"
                  :disabled="busy"
                  @click="setEnabled([sel.file, ...needs.off.map((n) => n.file)], true)"
                >
                  {{ t("Включить вместе с нужными ({n})", { n: needs.off.length }) }}
                </button>
              </div>

              <div v-if="sel.missing.length" class="dt-box-info bad">
                <h4>{{ t("Не найдены в сборке") }}</h4>
                <ul class="dt-list">
                  <li v-for="m in sel.missing" :key="m" class="miss">
                    <span class="dt-ico sm ph">?</span>
                    <span>{{ m }}</span>
                  </li>
                </ul>
              </div>

              <div class="dt-group">
                <h4>{{ t("Зависит от ({n})", { n: directRequires.length }) }}</h4>
                <p v-if="!directRequires.length" class="dt-muted">{{ t("Ни от каких модов не зависит") }}</p>
                <ul class="dt-list plain">
                  <li v-for="n in directRequires" :key="n.file" :class="{ dim: !n.enabled }" @click="select(n.file)">
                    <img v-if="n.icon && !brokenIcons.has(n.file)" :src="n.icon" alt="" class="dt-ico sm" @error="brokenIcons.add(n.file)" />
                    <span v-else class="dt-ico sm ph"><Package :size="12" /></span>
                    <span>{{ n.name }}</span>
                    <em v-if="!n.enabled">{{ t("выкл") }}</em>
                  </li>
                </ul>
              </div>

              <div class="dt-group">
                <h4>{{ t("Нужен для ({n})", { n: directUsers.length }) }}</h4>
                <p v-if="!directUsers.length" class="dt-muted">{{ t("Другим модам не нужен") }}</p>
                <ul class="dt-list plain">
                  <li v-for="n in directUsers" :key="n.file" :class="{ dim: !n.enabled }" @click="select(n.file)">
                    <img v-if="n.icon && !brokenIcons.has(n.file)" :src="n.icon" alt="" class="dt-ico sm" @error="brokenIcons.add(n.file)" />
                    <span v-else class="dt-ico sm ph"><Package :size="12" /></span>
                    <span>{{ n.name }}</span>
                    <em v-if="!n.enabled">{{ t("выкл") }}</em>
                  </li>
                </ul>
              </div>
            </template>
          </section>
        </div>

        <footer class="dt-foot">
          {{ t("Зависимости читаются из файлов модов (fabric.mod.json, mods.toml и др.). Необязательные зависимости не учитываются.") }}
        </footer>
      </div>
    </div>
    <ModMetrics v-if="showMetrics" :nodes="nodes" :pack-name="packName" @close="showMetrics = false" />
  </Teleport>
</template>

<style scoped>
.dt-backdrop {
  position: fixed;
  inset: 0;
  z-index: 950;
  display: grid;
  place-items: center;
  padding: 24px;
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 60%) 80%, transparent);
  animation: dt-fade 0.2s var(--ease-out);
}
.dt-box {
  width: min(1100px, 100%);
  height: min(760px, calc(100vh - 48px));
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 20px;
  color: #edf2e7;
  background: var(--panel, #111614);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  box-shadow: 6px 6px 0 var(--bg-deep);
  animation: dt-pop 0.3s var(--ease-spring);
}
.dt-head {
  display: flex;
  justify-content: space-between;
  gap: 16px;
}
.dt-head h2 {
  margin: 0;
  font-size: 20px;
}
.dt-head p {
  margin: 4px 0 0;
  font-size: 13px;
  color: #8a968c;
}
.dt-warn-text {
  color: #ffc46b;
}
.dt-x {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  color: #edf2e7;
  background: transparent;
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  cursor: pointer;
}
.dt-head-actions {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
.dt-metrics-btn {
  height: 34px;
  padding: 0 12px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: #5ee6d0;
  background: rgba(94, 230, 208, 0.08);
  border: 1px solid #2f7f72;
  cursor: pointer;
  transition: background 0.15s, box-shadow 0.15s;
}
.dt-metrics-btn:hover {
  background: rgba(94, 230, 208, 0.16);
  box-shadow: 0 0 12px rgba(94, 230, 208, 0.25);
}
.dt-err {
  margin: 0;
  font-size: 14px;
  color: #ff8d84;
}
.dt-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  font-size: 14px;
  color: #6f7b72;
}
.dt-cols {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: 14px;
}
.dt-left,
.dt-right {
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dt-right {
  overflow-y: auto;
  padding: 12px;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
}
.dt-tools {
  display: flex;
  gap: 8px;
}
.dt-search {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 10px;
  color: #8a968c;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
}
.dt-search:focus-within {
  border-color: #5ee6d0;
}
.dt-search input {
  flex: 1;
  height: 100%;
  font-size: 14px;
  color: #edf2e7;
  background: transparent;
  border: 0;
  outline: 0;
}
.dt-ghost {
  height: 36px;
  padding: 0 12px;
  font-size: 13px;
  color: #edf2e7;
  background: transparent;
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  cursor: pointer;
}
.dt-ghost:hover {
  background: color-mix(in srgb, var(--panel, #111614), #fff 8%);
}
.dt-ghost.on {
  color: #5ee6d0;
  border-color: #2f7f72;
  background: rgba(94, 230, 208, 0.08);
}

.dt-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  font-size: 12px;
  color: #8a968c;
}
.dt-legend span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.lg {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 2px solid;
}
.lg.ok { border-color: #5ee6d0; box-shadow: 0 0 6px #5ee6d0; }
.lg.sim { border-color: #8a968c; border-style: dashed; }
.lg.bad { border-color: #ff5a4e; background: #3a1512; box-shadow: 0 0 6px #ff5a4e; }
.lg.need { border-color: #ffc46b; box-shadow: 0 0 6px #ffc46b; }
.lg.off { border-color: color-mix(in srgb, var(--line, #343f38), #fff 12%); opacity: 0.6; }

/* ---------- Граф ---------- */
.dt-graph {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  background:
    radial-gradient(ellipse at 50% 40%, rgba(94, 230, 208, 0.08), transparent 65%),
    color-mix(in srgb, var(--panel, #111614), #000 55%);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #000 12%);
  box-shadow: inset 0 0 40px rgba(0, 0, 0, 0.6);
}
.dt-svg {
  display: block;
  width: 100%;
  height: 100%;
  cursor: grab;
  user-select: none;
  touch-action: none;
}
.dt-svg:active {
  cursor: grabbing;
}
.dt-hint {
  position: absolute;
  left: 10px;
  bottom: 8px;
  font-size: 11px;
  color: #5d6a62;
  pointer-events: none;
}
.dt-noresult {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  font-size: 13px;
  color: #6f7b72;
  pointer-events: none;
}

.dt-edge path {
  fill: none;
  stroke-linecap: round;
  transition: stroke 0.25s, opacity 0.25s;
}
.dt-edge .under {
  stroke: #5ee6d0;
  stroke-width: 4;
  opacity: 0.1;
}
.dt-edge .flow {
  stroke: #5ee6d0;
  stroke-width: 1.6;
  stroke-dasharray: 5 9;
  opacity: 0.7;
  animation: dt-flow 1.4s linear infinite;
}
.dt-edge.focus .under { opacity: 0.25; stroke: var(--accent); }
.dt-edge.focus .flow { stroke: var(--accent); opacity: 1; stroke-width: 2.2; }
.dt-edge.hot .under { stroke: #ff5a4e; opacity: 0.3; stroke-width: 5; }
.dt-edge.hot .flow { stroke: #ff5a4e; opacity: 1; stroke-width: 2.4; animation-duration: 0.55s; }
.dt-edge.dim .under { opacity: 0.04; }
.dt-edge.dim .flow { opacity: 0.18; }
.dt-edge.off .flow { stroke: color-mix(in srgb, var(--line, #343f38), #fff 12%); animation: none; }

.dt-node {
  cursor: pointer;
  animation: dt-node-in 0.4s ease-out both;
}
.dt-node .halo {
  fill: none;
  stroke: transparent;
  stroke-width: 2;
  transition: stroke 0.2s;
}
.dt-node .body {
  fill: color-mix(in srgb, var(--panel, #111614), #000 40%);
  stroke: color-mix(in srgb, var(--line, #343f38), #fff 10%);
  stroke-width: 2;
  transition: fill 0.25s, stroke 0.25s;
}
.dt-node.linked .body {
  stroke: #5ee6d0;
  filter: url(#dt-glow);
}
.dt-node:hover .body {
  stroke: #ffffff;
}
.dt-node .pic {
  transition: opacity 0.25s, filter 0.25s;
  pointer-events: none;
}
.dt-node .ini {
  font-size: 13px;
  font-weight: 700;
  fill: #9fb3a8;
  pointer-events: none;
}
.dt-node .lbl {
  font-size: 11px;
  fill: #cfe0d6;
  pointer-events: none;
  transition: fill 0.25s;
}
.dt-node.linked .lbl {
  font-size: 12px;
  font-weight: 600;
}
.dt-node .cross {
  fill: none;
  stroke: #ff5a4e;
  stroke-width: 2.6;
  stroke-linecap: round;
  pointer-events: none;
}
.dt-node .cnt circle { fill: color-mix(in srgb, var(--panel, #111614), #fff 8%); stroke: #5ee6d0; stroke-width: 1; }
.dt-node .cnt text { font-size: 10px; font-weight: 700; fill: #5ee6d0; pointer-events: none; }
.dt-node .wbadge circle { fill: #ffc46b; }
.dt-node .wbadge text { font-size: 11px; font-weight: 800; fill: #1b130e; pointer-events: none; }

/* выбран */
.dt-node.sel .body { stroke: var(--accent); }
.dt-node.sel .halo { stroke: color-mix(in srgb, var(--accent) 55%, transparent); }
.dt-node.sel .lbl { fill: #ffb27a; }

/* отключаем в симуляции */
.dt-node.sim .body {
  stroke: #8a968c;
  stroke-dasharray: 4 3;
  fill: color-mix(in srgb, var(--panel, #111614), #000 45%);
  filter: none;
}
.dt-node.sim .pic { opacity: 0.3; filter: grayscale(1); }
.dt-node.sim .ini { opacity: 0.3; }
.dt-node.sim .lbl { fill: #6f7b72; text-decoration: line-through; }

/* перестанет работать */
.dt-node.broken .body {
  stroke: #ff5a4e;
  fill: #2a1211;
  filter: url(#dt-glow);
}
.dt-node.broken .halo {
  stroke: rgba(255, 90, 78, 0.6);
  animation: dt-pulse 1.1s ease-in-out infinite;
}
.dt-node.broken .pic { filter: saturate(0.5) sepia(1) hue-rotate(-30deg); opacity: 0.8; }
.dt-node.broken .lbl { fill: #ff8d84; }

/* нужен, чтобы включить выбранный */
.dt-node.need .body { stroke: #ffc46b; filter: url(#dt-glow); }
.dt-node.need .halo { stroke: rgba(255, 196, 107, 0.5); animation: dt-pulse 1.4s ease-in-out infinite; }
.dt-node.need .lbl { fill: #ffd691; }

/* выключен по-настоящему */
.dt-node.off:not(.sel):not(.need) .body { stroke: color-mix(in srgb, var(--line, #343f38), #fff 12%); filter: none; }
.dt-node.off .pic { opacity: 0.35; filter: grayscale(1); }
.dt-node.off .lbl { fill: #6f7b72; }

.dt-node.faded { opacity: 0.18; }

/* ---------- Правая панель ---------- */
.dt-muted {
  margin: 8px 0;
  font-size: 13px;
  color: #6f7b72;
}
.dt-pick {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 20px;
  text-align: center;
  font-size: 13px;
  color: #6f7b72;
}
.dt-pick p {
  margin: 0;
}
.dt-ico {
  flex: none;
  width: 24px;
  height: 24px;
  object-fit: cover;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
}
.dt-ico.ph {
  display: grid;
  place-items: center;
  font-size: 12px;
  color: #8a968c;
}
.dt-ico.sm {
  width: 18px;
  height: 18px;
}
.dt-ico.big {
  width: 52px;
  height: 52px;
  box-shadow: 2px 2px 0 var(--bg-deep);
}
.dt-card {
  display: flex;
  gap: 12px;
  align-items: center;
}
.dt-card-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.dt-card-info b {
  font-size: 16px;
}
.dt-card-info small {
  overflow: hidden;
  font-size: 11px;
  color: #8a968c;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dt-chip {
  align-self: flex-start;
  padding: 1px 8px;
  font-size: 11px;
  font-weight: 600;
  border: 1px solid;
}
.dt-chip.on {
  color: #4fc27a;
  border-color: #2f6f49;
}
.dt-chip.off {
  color: #8a968c;
  border-color: color-mix(in srgb, var(--line, #343f38), #fff 12%);
}
.dt-box-info {
  padding: 10px 12px;
  border: 1px solid;
}
.dt-box-info h4 {
  margin: 0 0 6px;
  font-size: 13px;
}
.dt-box-info p {
  margin: 0;
  font-size: 13px;
  color: #b3bdb3;
}
.dt-box-info.bad {
  background: #261513;
  border-color: #7a3631;
}
.dt-box-info.bad h4 {
  color: #ff8d84;
}
.dt-box-info.warn {
  background: #261f10;
  border-color: #7a6027;
}
.dt-box-info.warn h4 {
  color: #ffc46b;
}
.dt-box-info.good {
  background: #121f18;
  border-color: #2f6f49;
}
.dt-box-info.good h4 {
  color: #4fc27a;
}
.dt-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
  max-height: 170px;
  overflow-y: auto;
}
.dt-list li {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 3px 4px;
  font-size: 13px;
  cursor: pointer;
}
.dt-list li:hover {
  background: rgba(255, 255, 255, 0.05);
}
.dt-list li.miss {
  cursor: default;
}
.dt-list li em {
  font-size: 11px;
  font-style: normal;
  color: #8a968c;
}
.dt-list li.dim span:not(.dt-ico) {
  color: #6f7b72;
}
.dt-group h4 {
  margin: 0 0 6px;
  font-size: 13px;
  color: #b3bdb3;
}
.dt-actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 8px;
}
.dt-actions.row {
  flex-direction: column;
}
.dt-btn {
  min-height: 34px;
  padding: 0 12px;
  font-size: 13px;
  font-weight: 600;
  color: var(--accent-ink, #1b130e);
  background: var(--accent);
  border: 1px solid var(--bg-deep);
  box-shadow: 2px 2px 0 color-mix(in srgb, var(--accent, #ef762d), #000 45%);
  cursor: pointer;
}
.dt-btn.danger {
  color: #fff;
  background: #b8423a;
  box-shadow: 2px 2px 0 #5c211d;
}
.dt-btn.ghost {
  color: #edf2e7;
  background: transparent;
  border-color: color-mix(in srgb, var(--line, #343f38), #fff 12%);
  box-shadow: none;
}
.dt-btn:disabled {
  opacity: 0.6;
  cursor: default;
}
.dt-foot {
  font-size: 11px;
  color: #6f7b72;
}
.dt-backdrop.closing {
  animation: dt-fade-out 0.16s ease-in forwards;
  pointer-events: none;
}
.dt-backdrop.closing .dt-box {
  animation: dt-pop-out 0.16s ease-in forwards;
}
@media (max-width: 860px) {
  .dt-cols {
    grid-template-columns: 1fr;
    overflow-y: auto;
  }
  .dt-graph {
    min-height: 360px;
  }
}
@keyframes dt-flow {
  to { stroke-dashoffset: -28; }
}
@keyframes dt-pulse {
  0%, 100% { opacity: 0.25; }
  50% { opacity: 1; }
}
@keyframes dt-node-in {
  from { opacity: 0; }
}
@keyframes dt-fade {
  from { opacity: 0; }
}
@keyframes dt-pop {
  from { opacity: 0; transform: translateY(20px) scale(0.96); }
}
@keyframes dt-fade-out {
  to { opacity: 0; }
}
@keyframes dt-pop-out {
  to { opacity: 0; transform: translateY(10px) scale(0.97); }
}
</style>