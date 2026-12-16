<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { gameInvites } from "../lib/gameInvites";
import { parseGameCard } from "../lib/gameInviteMsg";
import { t } from "../lib/i18n";

// Карточка-приглашение в игру внутри чата (личном или групповом):
//   <GameInviteCard v-if="isGameCard(m.body)" :body="m.body" :mine="m.sender === me" :author="имя отправителя" @toast="showToast" />
const props = defineProps<{ body: string; mine: boolean; author?: string }>();
const emit = defineEmits<{ (e: "toast", msg: string): void }>();

const card = computed(() => parseGameCard(props.body));
const info = computed(() => (card.value ? gameInvites.states.value[card.value.s] : undefined));
const state = computed<"live" | "mine" | "ended">(() => info.value?.state ?? (props.mine ? "mine" : "live"));
const open = ref(false);
const busy = ref(false);

const status = computed(() => {
  const players = info.value?.max ? ` · ${info.value.players}/${info.value.max}` : "";
  if (state.value === "ended") return t("Игра закончилась");
  if (state.value === "mine") return t("Твоя игра") + players;
  return t("Игра идёт") + players;
});

let timer: ReturnType<typeof setInterval> | null = null;
onMounted(() => {
  if (!card.value) return;
  void gameInvites.refreshStates([card.value.s]);
  // пока карточка на экране, состояние освежается раз в 20 секунд (запросы разных карточек склеиваются)
  timer = setInterval(() => card.value && void gameInvites.refreshStates([card.value.s]), 20_000);
});
onBeforeUnmount(() => timer && clearInterval(timer));

function toggle() {
  if (state.value !== "ended") open.value = !open.value;
}

async function play() {
  if (!card.value || busy.value) return;
  busy.value = true;
  const r = await gameInvites.joinSession(card.value.s);
  busy.value = false;
  emit("toast", r.ok ? t("Запускаем игру…") : r.error || t("Не удалось присоединиться"));
}
</script>

<template>
  <div v-if="card" class="gic" :class="[state, { open, mine }]" @click="toggle">
    <div class="gic-line">
      <span class="gic-who">
        <template v-if="mine">{{ t("Ты приглашаешь") }}</template>
        <template v-else
          ><b>{{ author || t("Друг") }}</b> {{ t("приглашает вас") }}</template
        >
      </span>
      <span class="gic-pack">
        <img v-if="card.i" :src="card.i" class="gic-ico" alt="" draggable="false" />
        <span v-else class="gic-ico ph">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" />
            <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" />
          </svg>
        </span>
        <b>{{ card.n }}</b>
      </span>
    </div>
    <div class="gic-more">
      <div class="gic-in">
        <div class="gic-box">
          <div class="gic-meta">
            <i class="gic-dot" />
            <span>{{ status }} · {{ card.mc }} {{ card.l }}</span>
          </div>
          <button v-if="state === 'live'" class="gic-play" :disabled="busy" @click.stop="play">
            {{ busy ? t("Запускаю…") : t("Запуск игры") }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.gic {
  display: block;
  max-width: 320px;
  overflow: hidden;
  color: var(--text, #fff);
  cursor: pointer;
  background: linear-gradient(155deg, color-mix(in srgb, var(--accent, #5b8cff) 24%, transparent), rgba(255, 255, 255, 0.05));
  border: 1px solid color-mix(in srgb, var(--accent, #5b8cff) 50%, rgba(255, 255, 255, 0.12));
  border-radius: var(--radius, 0);
  transition: border-color 0.2s, box-shadow 0.2s, filter 0.2s;
}
.gic.mine {
  background: linear-gradient(155deg, color-mix(in srgb, var(--accent, #5b8cff) 34%, transparent), color-mix(in srgb, var(--accent, #5b8cff) 12%, transparent));
}
.gic:hover {
  border-color: var(--accent, #5b8cff);
  box-shadow: 0 0 22px -8px var(--accent, #5b8cff);
}
.gic.ended {
  cursor: default;
  filter: saturate(0.4);
  opacity: 0.8;
}
.gic.ended:hover {
  border-color: rgba(255, 255, 255, 0.12);
  box-shadow: none;
}
.gic-line {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 9px;
  align-items: center;
  padding: 11px 13px;
  font-style: italic;
  line-height: 1.4;
}
.gic-line b {
  font-weight: 700;
}
.gic-pack {
  display: inline-flex;
  gap: 8px;
  align-items: center;
}
.gic-ico {
  flex: none;
  width: 32px;
  height: 32px;
  object-fit: cover;
  background: rgba(255, 255, 255, 0.1);
  border-radius: var(--radius, 0);
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.14);
}
.gic-ico.ph {
  display: grid;
  place-items: center;
}
.gic-ico.ph svg {
  width: 19px;
  height: 19px;
}
.gic-more {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows 0.25s ease;
}
.gic.open .gic-more {
  grid-template-rows: 1fr;
}
.gic-in {
  min-height: 0;
  overflow: hidden;
}
.gic-box {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 0 13px 13px;
}
.gic-meta {
  display: flex;
  gap: 8px;
  align-items: center;
  font-size: 12px;
  opacity: 0.85;
}
.gic-dot {
  flex: none;
  width: 8px;
  height: 8px;
  background: #3ba55d;
  border-radius: 50%;
  box-shadow: 0 0 8px #3ba55d;
}
.gic.ended .gic-dot {
  background: #777;
  box-shadow: none;
}
.gic-play {
  padding: 9px 14px;
  font: inherit;
  font-weight: 600;
  color: #fff;
  cursor: pointer;
  background: linear-gradient(180deg, var(--accent, #5b8cff), color-mix(in srgb, var(--accent, #5b8cff) 68%, #000));
  border: 0;
  border-radius: var(--radius, 0);
  box-shadow: 0 6px 18px -6px var(--accent, #5b8cff);
  transition: filter 0.15s, transform 0.1s;
}
.gic-play:hover {
  filter: brightness(1.1);
}
.gic-play:active {
  transform: translateY(1px);
}
.gic-play:disabled {
  cursor: default;
  opacity: 0.5;
  box-shadow: none;
}
</style>