<script setup lang="ts">
import { computed, ref } from "vue";
import BadgeEmblem from "./BadgeEmblem.vue";
import { badges } from "../lib/badges";
import {
  BADGES,
  BADGE_BY_CODE,
  CATEGORIES,
  TIERS,
  TIER_ORDER,
  UNITS,
  glyphSvg,
  type BadgeDef,
  type Category,
} from "../lib/badgeCatalog";
import { intlLocale, t } from "../lib/i18n";

const cat = ref<Category | "all">("all");
const filter = ref<"all" | "done" | "todo">("all");
const hint = ref("");
let hintTimer: ReturnType<typeof setTimeout> | null = null;

const RING = 2 * Math.PI * 42;
const total = BADGES.length;
const allXp = BADGES.reduce((s, b) => s + b.xp, 0);
const isDone = (b: BadgeDef) => !!badges.unlocked.value[b.code];

const doneCount = computed(() => BADGES.filter(isDone).length);
const ringOffset = computed(() => RING * (1 - doneCount.value / total));
const tierStats = computed(() =>
  TIER_ORDER.map((tier) => {
    const all = BADGES.filter((b) => b.tier === tier);
    return { tier, all: all.length, done: all.filter(isDone).length };
  }),
);
const pinned = computed(() => badges.shown.value.map((c) => BADGE_BY_CODE[c]).filter(Boolean));
const slots = computed(() => Array.from({ length: badges.limit }, (_, i) => pinned.value[i] ?? null));
const list = computed(() =>
  BADGES.filter(
    (b) =>
      (cat.value === "all" || b.cat === cat.value) &&
      (filter.value === "all" || (filter.value === "done") === isDone(b)),
  ),
);

function fmt(n: number) {
  return n < 10 && !Number.isInteger(n) ? n.toFixed(1) : String(Math.floor(n));
}
const current = (b: BadgeDef) => Math.min(b.goal, badges.stats.value[b.metric]);
const percent = (b: BadgeDef) => Math.round((current(b) / b.goal) * 100);

function dateOf(b: BadgeDef) {
  const raw = badges.unlocked.value[b.code];
  if (!raw) return "";
  const d = new Date(raw.includes("T") ? raw : raw.replace(" ", "T") + "Z");
  return isNaN(d.getTime()) ? "" : d.toLocaleDateString(intlLocale(), { day: "numeric", month: "long", year: "numeric" });
}

function flash(text: string) {
  hint.value = text;
  if (hintTimer) clearTimeout(hintTimer);
  hintTimer = setTimeout(() => (hint.value = ""), 3200);
}

function pin(b: BadgeDef) {
  if (badges.toggleShown(b.code) === "full") {
    flash(t("В профиле максимум {n} бейджа. Сними один, чтобы закрепить другой.", { n: badges.limit }));
  }
}
</script>

<template>
  <div class="bp">
    <header class="bp-head">
      <div class="bp-ring" role="img" :aria-label="t('Получено {a} из {b}', { a: doneCount, b: total })">
        <svg viewBox="0 0 100 100">
          <circle class="bp-ring-bg" cx="50" cy="50" r="42" />
          <circle class="bp-ring-fg" cx="50" cy="50" r="42" :stroke-dasharray="RING" :stroke-dashoffset="ringOffset" />
        </svg>
        <div class="bp-ring-text">
          <b>{{ doneCount }}</b>
          <small>{{ t("из {n}", { n: total }) }}</small>
        </div>
      </div>
      <div class="bp-head-main">
        <h1>{{ t("Достижения") }}</h1>
        <p>{{ t("Получай бейджи за игру, общение и верность лаунчеру. Лучшие можно показать в профиле.") }}</p>
        <div class="bp-tiers">
          <span v-for="s in tierStats" :key="s.tier" class="bp-tier" :style="{ '--c1': TIERS[s.tier].c1 }">
            <i></i>{{ t(TIERS[s.tier].label) }} <b>{{ s.done }}/{{ s.all }}</b>
          </span>
        </div>
        <p class="bp-xp">{{ t("Получено {a} XP из {b}", { a: badges.earnedXp.value, b: allXp }) }}</p>
      </div>
    </header>

    <section class="bp-pins">
      <h2>{{ t("В профиле") }}</h2>
      <div class="bp-slots">
        <button
          v-for="(b, i) in slots"
          :key="i"
          type="button"
          class="bp-slot"
          :class="{ empty: !b }"
          :disabled="!b"
          :title="b ? t('Убрать из профиля') : t('Свободный слот')"
          @click="b && pin(b)"
        >
          <BadgeEmblem v-if="b" :tier="b.tier" :svg="glyphSvg(b.icon)" :size="46" />
          <span v-else class="bp-plus">+</span>
          <span class="bp-slot-name">{{ b ? t(b.name) : t("Закрепи достижение") }}</span>
        </button>
      </div>
      <p v-if="hint" class="bp-hint" role="status">{{ hint }}</p>
    </section>

    <div class="bp-bar">
      <div class="bp-tabs" role="tablist">
        <button type="button" :class="{ on: cat === 'all' }" @click="cat = 'all'">{{ t("Все") }}</button>
        <button v-for="c in CATEGORIES" :key="c.id" type="button" :class="{ on: cat === c.id }" @click="cat = c.id">
          {{ t(c.label) }}
        </button>
      </div>
      <div class="bp-seg" role="group">
        <button type="button" :class="{ on: filter === 'all' }" @click="filter = 'all'">{{ t("Все") }}</button>
        <button type="button" :class="{ on: filter === 'done' }" @click="filter = 'done'">{{ t("Получено") }}</button>
        <button type="button" :class="{ on: filter === 'todo' }" @click="filter = 'todo'">{{ t("Не получено") }}</button>
      </div>
    </div>

    <div class="bp-grid">
      <article
        v-for="b in list"
        :key="b.code"
        class="bp-card"
        :class="[b.tier, { done: isDone(b) }]"
        :style="{ '--c1': TIERS[b.tier].c1, '--glow': TIERS[b.tier].glow }"
      >
        <BadgeEmblem :tier="b.tier" :svg="glyphSvg(b.icon)" :locked="!isDone(b)" :size="68" />
        <div class="bp-card-body">
          <h3>{{ t(b.name) }}</h3>
          <p>{{ t(b.desc) }}</p>
          <div class="bp-meta">
            <span class="bp-chip tier">{{ t(TIERS[b.tier].label) }}</span>
            <span class="bp-chip xp">+{{ b.xp }} XP</span>
          </div>
          <template v-if="isDone(b)">
            <div class="bp-foot">
              <small>{{ t("Получено {d}", { d: dateOf(b) }) }}</small>
              <button
                type="button"
                class="bp-pin"
                :class="{ on: badges.shown.value.includes(b.code) }"
                :title="badges.shown.value.includes(b.code) ? t('В профиле') : t('В профиль')"
                :aria-label="badges.shown.value.includes(b.code) ? t('В профиле') : t('В профиль')"
                @click="pin(b)"
              >
                {{ badges.shown.value.includes(b.code) ? "✓" : "+" }}
              </button>
            </div>
          </template>
          <template v-else>
            <div class="bp-prog" role="progressbar" :aria-valuenow="percent(b)" aria-valuemin="0" aria-valuemax="100">
              <i :style="{ width: percent(b) + '%' }"></i>
            </div>
            <small class="bp-prog-text">{{ fmt(current(b)) }} / {{ b.goal }} · {{ t(UNITS[b.metric]) }}</small>
          </template>
        </div>
      </article>
      <p v-if="!list.length" class="bp-empty">{{ t("Здесь пока ничего нет") }}</p>
    </div>
  </div>
</template>

<style scoped>
.bp {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 1100px;
  padding: 24px;
  margin: 0 auto;
}
.bp-head {
  display: flex;
  align-items: center;
  gap: 26px;
  padding: 22px;
  background:
    radial-gradient(60% 120% at 0% 0%, color-mix(in srgb, var(--accent) 18%, transparent), transparent 70%),
    var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
}
.bp-ring {
  position: relative;
  flex: none;
  width: 118px;
  height: 118px;
}
.bp-ring svg {
  width: 100%;
  height: 100%;
  transform: rotate(-90deg);
}
.bp-ring circle {
  fill: none;
  stroke-width: 8;
}
.bp-ring-bg {
  stroke: var(--panel-2, #1a211d);
}
.bp-ring-fg {
  stroke: var(--accent);
  stroke-linecap: butt;
  filter: drop-shadow(0 0 6px var(--accent));
  transition: stroke-dashoffset 0.8s cubic-bezier(0.16, 1, 0.3, 1);
}
.bp-ring-text {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  text-align: center;
}
.bp-ring-text b {
  font-size: 30px;
  line-height: 1;
}
.bp-ring-text small {
  color: var(--muted, #9aa59d);
}
.bp-head-main h1 {
  margin: 0 0 4px;
  font-size: 28px;
}
.bp-head-main p {
  margin: 0;
  color: var(--muted, #9aa59d);
}
.bp-tiers {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 14px 0 8px;
}
.bp-tier {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 4px 10px;
  font-size: 12.5px;
  background: rgba(0, 0, 0, 0.25);
  border: 1px solid color-mix(in srgb, var(--c1) 45%, transparent);
}
.bp-tier i {
  width: 9px;
  height: 9px;
  background: var(--c1);
  box-shadow: 0 0 8px var(--c1);
  transform: rotate(45deg);
}
.bp-xp {
  font-size: 13px;
}
.bp-pins h2 {
  margin: 0 0 10px;
  font-size: 15px;
  letter-spacing: 0.04em;
}
.bp-slots {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.bp-slot {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  color: inherit;
  font: inherit;
  text-align: left;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
  cursor: pointer;
  transition: border-color 0.2s, transform 0.2s;
}
.bp-slot:not(.empty):hover {
  border-color: var(--accent);
  transform: translateY(-2px);
}
.bp-slot.empty {
  color: var(--muted, #9aa59d);
  border-style: dashed;
  cursor: default;
}
.bp-plus {
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  font-size: 24px;
  border: 1px dashed var(--line, #343f38);
}
.bp-slot-name {
  min-width: 0;
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bp-hint {
  margin: 10px 0 0;
  font-size: 13px;
  color: #f1c66e;
}
.bp-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.bp-tabs,
.bp-seg {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.bp-tabs button,
.bp-seg button {
  padding: 7px 14px;
  color: inherit;
  font: inherit;
  font-size: 13px;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
}
.bp-tabs button:hover,
.bp-seg button:hover {
  border-color: color-mix(in srgb, var(--accent) 55%, transparent);
}
.bp-tabs button.on,
.bp-seg button.on {
  background: color-mix(in srgb, var(--accent) 22%, transparent);
  border-color: var(--accent);
}
.bp-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(330px, 1fr));
  gap: 14px;
}
.bp-card {
  display: flex;
  gap: 16px;
  padding: 16px;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
  transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.2s, box-shadow 0.25s;
}
.bp-card.done {
  border-color: color-mix(in srgb, var(--c1) 55%, var(--line, #343f38));
  box-shadow: inset 3px 0 0 var(--c1), 0 0 26px -14px var(--glow);
}
.bp-card:hover {
  transform: translateY(-3px);
  border-color: var(--c1);
  box-shadow: 0 14px 30px -14px rgba(0, 0, 0, 0.7), 0 0 28px -10px var(--glow);
}
.bp-card:not(.done) .bp-card-body h3 {
  opacity: 0.75;
}
.bp-card-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.bp-card-body h3 {
  margin: 0;
  font-size: 17px;
  color: var(--c1);
}
.bp-card-body p {
  margin: 0;
  font-size: 13px;
  color: var(--muted, #9aa59d);
}
.bp-meta {
  display: flex;
  gap: 6px;
}
.bp-chip {
  padding: 1px 8px;
  font-size: 11.5px;
  background: rgba(0, 0, 0, 0.25);
  border: 1px solid var(--line, #343f38);
}
.bp-chip.tier {
  color: var(--c1);
  border-color: color-mix(in srgb, var(--c1) 45%, transparent);
}
.bp-chip.xp {
  color: #a9e2b1;
}
.bp-prog {
  height: 7px;
  margin-top: 4px;
  background: var(--panel-2, #1a211d);
  border: 1px solid var(--line, #343f38);
}
.bp-prog i {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, color-mix(in srgb, var(--c1) 60%, #000), var(--c1));
  box-shadow: 0 0 8px var(--glow);
}
.bp-prog-text {
  font-size: 12px;
  color: var(--muted, #9aa59d);
}
.bp-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 4px;
}
.bp-foot small {
  font-size: 12px;
  color: var(--muted, #9aa59d);
}
.bp-pin {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  padding: 0;
  color: inherit;
  font: inherit;
  font-size: 18px;
  line-height: 1;
  background: transparent;
  border: 1px solid var(--line, #343f38);
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
}
.bp-pin:hover {
  border-color: var(--c1);
}
.bp-pin.on {
  color: var(--c1);
  background: color-mix(in srgb, var(--c1) 16%, transparent);
  border-color: var(--c1);
}
.bp-empty {
  grid-column: 1 / -1;
  padding: 40px;
  text-align: center;
  color: var(--muted, #9aa59d);
}
@media (max-width: 800px) {
  .bp-slots {
    grid-template-columns: 1fr;
  }
  .bp-head {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>