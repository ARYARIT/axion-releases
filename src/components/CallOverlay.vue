<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, nextTick } from "vue";
import { Monitor, Phone, PhoneOff, X } from "@lucide/vue";
import CallPanel from "./CallPanel.vue";
import UserAvatar from "./UserAvatar.vue";
import StyledName from "./StyledName.vue";
import { calls } from "../lib/calls";
import { callLayout } from "../lib/callLayout";
import type { Pos } from "../lib/callLayout";
import { friends } from "../lib/friends";
import { t } from "../lib/i18n";

const emit = defineEmits<{ (e: "open-chat"): void }>();

const { incoming, current, pickerOpen, pickerSources } = calls;

const palette = ["#c9a227", "#6fa3d8", "#a77de0", "#68bb5d", "#df6055", "var(--accent)"];
function tint(n: string) {
  let h = 0;
  for (const ch of n) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}

function kindText(kind: "dm" | "group") {
  return kind === "dm" ? t("Входящий звонок") : t("Звонок в группе");
}

// ---------- плавающее окно: перетаскивание ----------
// Плавающим окно показывается, если не закреплено в чате,
// а также когда страница чата закрыта (чтобы кнопки звонка всегда были под рукой).
const floating = computed(() => !!current.value && (callLayout.dock.value === "float" || !callLayout.chatHostMounted.value));

const floatEl = ref<HTMLElement | null>(null);
const livePos = ref<Pos | null>(null); // позиция во время перетаскивания
let drag: { dx: number; dy: number } | null = null;

const style = computed(() => {
  const p = livePos.value ?? callLayout.pos.value;
  return p ? { left: `${p.x}px`, top: `${p.y}px`, right: "auto", bottom: "auto" } : {};
});

function clamp(p: Pos): Pos {
  const el = floatEl.value;
  const w = el?.offsetWidth ?? 340;
  const h = el?.offsetHeight ?? 200;
  return {
    x: Math.min(Math.max(0, p.x), Math.max(0, window.innerWidth - w)),
    y: Math.min(Math.max(0, p.y), Math.max(0, window.innerHeight - h)),
  };
}

function onDown(e: PointerEvent) {
  if (e.button !== 0) return;
  const target = e.target as HTMLElement;
  // таскаем за шапку, но не за кнопки в ней
  if (!target.closest(".call-head") || target.closest("button")) return;
  const el = floatEl.value;
  if (!el) return;
  const r = el.getBoundingClientRect();
  drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
  livePos.value = { x: r.left, y: r.top };
  el.setPointerCapture(e.pointerId);
  e.preventDefault();
}
function onMove(e: PointerEvent) {
  if (!drag) return;
  livePos.value = clamp({ x: e.clientX - drag.dx, y: e.clientY - drag.dy });
}
function onUp() {
  if (!drag) return;
  drag = null;
  if (livePos.value) callLayout.setPos(livePos.value);
  livePos.value = null;
}
// двойной клик по шапке: вернуть в угол по умолчанию
function onHeadDbl(e: MouseEvent) {
  if (!(e.target as HTMLElement).closest(".call-head") || (e.target as HTMLElement).closest("button")) return;
  callLayout.setPos(null);
}

// окно выросло (появился чей-то экран) или изменился размер лаунчера: не даём уехать за край
function reclamp() {
  const p = callLayout.pos.value;
  if (!p || !floatEl.value) return;
  const c = clamp(p);
  if (c.x !== p.x || c.y !== p.y) callLayout.setPos(c);
}
let ro: ResizeObserver | null = null;
watch(
  floatEl,
  (el) => {
    ro?.disconnect();
    ro = null;
    if (el && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(reclamp);
      ro.observe(el);
    }
    if (el) nextTick(reclamp);
  },
  { flush: "post" },
);
onMounted(() => window.addEventListener("resize", reclamp));
onBeforeUnmount(() => {
  window.removeEventListener("resize", reclamp);
  ro?.disconnect();
});

// ---------- выбор экрана/окна для показа ----------
const screens = computed(() => pickerSources.value.filter((s) => s.kind === "screen"));
const windows = computed(() => pickerSources.value.filter((s) => s.kind === "window"));

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape" && pickerOpen.value) calls.closePicker();
}
onMounted(() => document.addEventListener("keydown", onKey));
onBeforeUnmount(() => document.removeEventListener("keydown", onKey));
</script>

<template>
  <div v-if="friends.userId.value">
    <!-- Входящие звонки -->
    <div v-if="incoming.length" class="call-incoming-stack">
      <div v-for="inv in incoming" :key="inv.roomId" class="call-incoming">
        <span class="call-ava ring" :style="{ background: tint(inv.fromName) }">
          <UserAvatar :user-id="inv.fromId" :name="inv.fromName" />
        </span>
        <div class="call-incoming-text">
          <small>{{ kindText(inv.kind) }}</small>
          <strong v-if="inv.kind === 'group'">{{ inv.title }}</strong>
          <strong v-else><StyledName :user-id="inv.fromId" :name="inv.fromName" still /></strong>
          <small v-if="inv.kind === 'group'">{{ t("звонит") }} <StyledName :user-id="inv.fromId" :name="inv.fromName" still /></small>
          <small v-if="current" class="warn">{{ t("Текущий звонок завершится") }}</small>
        </div>
        <button type="button" class="call-round decline" :title="t('Отклонить')" :aria-label="t('Отклонить')" @click="calls.declineInvite(inv)">
          <PhoneOff :size="18" />
        </button>
        <button type="button" class="call-round accept" :title="t('Принять')" :aria-label="t('Принять')" @click="calls.acceptInvite(inv)">
          <Phone :size="18" />
        </button>
      </div>
    </div>

    <!-- Активный звонок в виде плавающего окна. Когда он закреплён, его рисует FriendsPage. -->
    <div
      v-if="floating"
      ref="floatEl"
      class="call-float"
      :style="style"
      @pointerdown="onDown"
      @pointermove="onMove"
      @pointerup="onUp"
      @pointercancel="onUp"
      @dblclick="onHeadDbl"
    >
      <CallPanel @open-chat="emit('open-chat')" />
    </div>

    <!-- Выбор экрана или окна -->
    <div v-if="pickerOpen" class="sp-backdrop" @mousedown.self="calls.closePicker()">
      <section class="sp" role="dialog" aria-modal="true" :aria-label="t('Что показать')">
        <button type="button" class="sp-x" :title="t('Закрыть')" :aria-label="t('Закрыть')" @click="calls.closePicker()">
          <X :size="18" />
        </button>
        <h2><Monitor :size="20" /> {{ t("Что показать в звонке") }}</h2>

        <template v-if="screens.length">
          <h3>{{ t("Экраны") }}</h3>
          <div class="sp-grid">
            <button v-for="s in screens" :key="s.id" type="button" class="sp-item" @click="calls.startScreen(s.id)">
              <img :src="s.thumb" :alt="s.name" />
              <span>{{ s.name }}</span>
            </button>
          </div>
        </template>

        <template v-if="windows.length">
          <h3>{{ t("Окна") }}</h3>
          <div class="sp-grid">
            <button v-for="s in windows" :key="s.id" type="button" class="sp-item" @click="calls.startScreen(s.id)">
              <img :src="s.thumb" :alt="s.name" />
              <span>{{ s.name }}</span>
            </button>
          </div>
        </template>
        <p class="sp-note">{{ t("Звук с экрана не передаётся, участники увидят только картинку.") }}</p>
      </section>
    </div>
  </div>
</template>

<style>
.call-incoming-stack {
  position: fixed;
  top: 64px;
  right: 20px;
  z-index: 960;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.call-incoming {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 340px;
  padding: 12px 14px;
  background: var(--panel, #1a1114);
  border: 1px solid var(--accent);
  border-radius: 14px;
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.55);
  color: #f3e9e4;
  animation: call-pulse 1.4s ease-in-out infinite;
}
@keyframes call-pulse {
  50% {
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 25%, transparent), 0 12px 36px rgba(0, 0, 0, 0.55);
  }
}
.call-incoming-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.call-incoming-text strong {
  font-size: 15px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.call-incoming-text small {
  opacity: 0.65;
  font-size: 12px;
}
.call-incoming-text small.warn {
  color: var(--ac-up3, #f0b36b);
  opacity: 1;
}
.call-round {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border: 0;
  border-radius: 50%;
  color: #fff;
  cursor: pointer;
}
.call-round.accept {
  background: #3fae52;
}
.call-round.decline {
  background: #d4483d;
}
.call-round:hover {
  filter: brightness(1.15);
}

/* плавающее окно звонка: по умолчанию справа внизу, можно перетащить */
.call-float {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 950;
  max-height: calc(100vh - 40px);
  overflow-y: auto;
  border-radius: 14px;
  touch-action: none;
}

.sp-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: grid;
  place-items: center;
  padding: 24px;
  background: color-mix(in srgb, var(--bg-deep, #050706) 78%, transparent);
}
.sp {
  position: relative;
  width: min(760px, 100%);
  max-height: 100%;
  overflow-y: auto;
  padding: 22px;
  color: #edf2e7;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
}
.sp h2 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 6px;
  font-size: 20px;
}
.sp h3 {
  margin: 14px 0 8px;
  font-size: 13px;
  font-weight: 600;
  color: #8a968c;
}
.sp-x {
  position: absolute;
  top: 10px;
  right: 10px;
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  color: #8a968c;
  background: transparent;
  border: 0;
  cursor: pointer;
}
.sp-x:hover {
  color: #edf2e7;
  background: color-mix(in srgb, var(--panel, #151c19) 88%, #fff);
}
.sp-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 10px;
}
.sp-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 6px;
  font: inherit;
  font-size: 13px;
  color: inherit;
  text-align: left;
  background: var(--bg-deep, #0b0f0e);
  border: 1px solid var(--line, #343f38);
  cursor: pointer;
}
.sp-item:hover,
.sp-item:focus-visible {
  border-color: var(--accent);
  outline: 0;
}
.sp-item img {
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: contain;
  background: #000;
}
.sp-item span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sp-note {
  margin: 14px 0 0;
  font-size: 12px;
  color: #8a968c;
}
</style>