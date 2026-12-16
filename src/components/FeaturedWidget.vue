<script setup lang="ts">
import { t } from "../lib/i18n";
import { computed, ref } from "vue";
import { Copy, Check, Gamepad2, Server, Star } from "@lucide/vue";
import { ago, duration, loaderColor, loaderName } from "../lib/format";
import { serverStatusOf } from "../lib/serverStatus";
import type { Featured } from "../lib/profileStyle";

// Блок профиля «Любимый модпак» или «Основной сервер».
// item = что показывать; stats = наигранное время и последний запуск (для модпака);
// playing = название сборки, которую игрок запустил прямо сейчас.
const props = defineProps<{
  item: Featured | null;
  stats?: { playtime_sec: number; last_played: string | null } | null;
  playing?: string | null;
  compact?: boolean; // уменьшенный вид для окна профиля игрока
}>();

const isPlaying = computed(() => props.item?.kind === "pack" && !!props.playing && props.playing === props.item.name);

const color = computed(() => {
  const it = props.item;
  if (!it) return "#4a5750";
  return it.kind === "pack" ? (loaderColor[it.loader] ?? "#6fa3d8") : "#68bb5d";
});

const server = computed(() => (props.item?.kind === "server" ? serverStatusOf(props.item.address) : null));

const copied = ref(false);
async function copyAddress() {
  if (props.item?.kind !== "server") return;
  try {
    await navigator.clipboard.writeText(props.item.address);
    copied.value = true;
    setTimeout(() => (copied.value = false), 1500);
  } catch {
    /* буфер обмена недоступен: ничего страшного */
  }
}
</script>

<template>
  <section v-if="item" :class="['fw', { compact }]" :style="{ '--fw': color }">
    <header class="fw-head">
      <Star v-if="item.kind === 'pack'" :size="15" />
      <Server v-else :size="15" />
      <h2>{{ item.kind === "pack" ? t("Любимый модпак") : t("Основной сервер") }}</h2>
    </header>

    <div class="fw-body">
      <span class="fw-ico" aria-hidden="true">
        <Gamepad2 v-if="item.kind === 'pack'" :size="24" />
        <Server v-else :size="24" />
      </span>

      <div class="fw-info">
        <strong class="fw-name">{{ item.name }}</strong>

        <!-- модпак -->
        <template v-if="item.kind === 'pack'">
          <small v-if="item.loader || item.mc_version" class="fw-meta">
            {{ loaderName[item.loader] ?? item.loader }}<template v-if="item.mc_version">, Minecraft {{ item.mc_version }}</template>
          </small>
          <span v-if="isPlaying" class="fw-state live"><i></i>{{ t("Играет прямо сейчас") }}</span>
          <small v-else-if="stats && stats.playtime_sec > 0" class="fw-meta">
            {{ t("{v} в игре", { v: duration(stats.playtime_sec) }) }}<template v-if="stats.last_played">{{ t(", последний запуск {v}", { v: ago(stats.last_played) }) }}</template>
          </small>
        </template>

        <!-- сервер -->
        <template v-else>
          <span class="fw-addr">
            <code>{{ item.address }}</code>
            <button type="button" class="fw-copy" :aria-label="copied ? t('Скопировано') : t('Скопировать адрес')" @click="copyAddress">
              <Check v-if="copied" :size="14" /><Copy v-else :size="14" />
            </button>
          </span>
          <span v-if="server?.state === 'online'" class="fw-state live">
            <i></i>{{ t("Онлайн") }}<template v-if="server.max">, {{ server.players }}/{{ server.max }}</template>
            <small v-if="server.version">{{ server.version }}</small>
          </span>
          <span v-else-if="server?.state === 'offline'" class="fw-state off"><i></i>{{ t("Оффлайн") }}</span>
          <span v-else-if="server?.state === 'loading'" class="fw-state"><i></i>{{ t("Проверяем…") }}</span>
          <span v-else class="fw-state"><i></i>{{ t("Статус недоступен") }}</span>
        </template>

        <p v-if="item.note" class="fw-note">{{ item.note }}</p>
      </div>

      <span v-if="item.kind === 'server' && item.role" class="fw-role" :title="t('Роль на сервере (указал сам игрок)')">{{ item.role }}</span>
    </div>
  </section>
</template>

<style scoped>
.fw {
  --fw: #6fa3d8;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  color: var(--text, #edf2e7);
  background:
    linear-gradient(90deg, color-mix(in srgb, var(--fw) 14%, transparent), transparent 70%),
    var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
  border-left: 4px solid var(--fw);
}
.fw.compact {
  padding: 10px 12px;
  gap: 8px;
}
.fw-head {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--fw);
}
.fw-head h2 {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.02em;
}
.fw-body {
  display: flex;
  align-items: flex-start;
  gap: 14px;
}
.fw-ico {
  display: grid;
  place-items: center;
  flex: none;
  width: 52px;
  height: 52px;
  color: #101314;
  background: var(--fw);
  box-shadow:
    inset 0 -4px rgba(0, 0, 0, 0.25),
    0 0 0 2px var(--bg-deep, #0b0f0e);
}
.compact .fw-ico {
  width: 40px;
  height: 40px;
}
.fw-info {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  flex: 1;
}
.fw-name {
  font-size: 17px;
  overflow-wrap: anywhere;
}
.fw-meta {
  font-size: 12px;
  color: var(--muted, #8a968c);
}
.fw-addr {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.fw-addr code {
  font-family: Consolas, "Courier New", monospace;
  font-size: 13px;
  color: var(--muted, #8a968c);
  overflow-wrap: anywhere;
}
.fw-copy {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  color: var(--muted, #8a968c);
  background: transparent;
  border: 1px solid var(--line, #343f38);
  cursor: pointer;
}
.fw-copy:hover {
  color: var(--text, #edf2e7);
  border-color: var(--muted, #8a968c);
}
.fw-state {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 13px;
  color: var(--muted, #8a968c);
}
.fw-state i {
  width: 8px;
  height: 8px;
  background: #5a645d;
}
.fw-state small {
  color: var(--muted, #8a968c);
  font-size: 11px;
}
.fw-state.live {
  color: #8fd382;
}
.fw-state.live i {
  background: #68bb5d;
  animation: fw-pulse 1.6s ease-in-out infinite;
}
.fw-state.off {
  color: #df6055;
}
.fw-state.off i {
  background: #df6055;
}
@keyframes fw-pulse {
  50% {
    opacity: 0.35;
  }
}
.fw-note {
  margin: 4px 0 0;
  font-size: 13px;
  font-style: italic;
  color: var(--muted, #8a968c);
  overflow-wrap: anywhere;
}
.fw-role {
  flex: none;
  align-self: flex-start;
  max-width: 40%;
  padding: 4px 9px;
  font-size: 12px;
  font-weight: 700;
  text-align: center;
  overflow-wrap: anywhere;
  color: #101314;
  background: var(--fw);
}
</style>