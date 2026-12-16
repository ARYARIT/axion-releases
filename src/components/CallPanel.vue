<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import {
  Headphones,
  HeadphoneOff,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  PanelTop,
  Phone,
  PhoneOff,
  PictureInPicture2,
  UsersRound,
} from "@lucide/vue";
import ScreenTile from "./ScreenTile.vue";
import UserAvatar from "./UserAvatar.vue";
import StyledName from "./StyledName.vue";
import { friends } from "../lib/friends";
import { calls, MAX_CALL_PARTICIPANTS } from "../lib/calls";
import type { Participant } from "../lib/calls";
import { callLayout } from "../lib/callLayout";
import { t } from "../lib/i18n";

defineProps<{ docked?: boolean }>();
const emit = defineEmits<{ (e: "open-chat"): void }>();

const { current, participants, selfMuted, selfDeafened, serverMutedSelf, selfSpeaking, selfSharing, localScreen, screenStreams } = calls;

const now = ref(Date.now());
let tick: ReturnType<typeof setInterval> | undefined;
onMounted(() => (tick = setInterval(() => (now.value = Date.now()), 1000)));
onBeforeUnmount(() => clearInterval(tick));

const palette = ["#c9a227", "#6fa3d8", "#a77de0", "#68bb5d", "#df6055", "var(--accent)"];
function tint(n: string) {
  let h = 0;
  for (const ch of n) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}

function fmt(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

const duration = computed(() => (current.value ? fmt((now.value - current.value.startedAt) / 1000) : ""));
const totalInCall = computed(() => participants.value.length + 1);

// чужие экраны: человек сообщил, что показывает, и поток уже дошёл
const remoteScreens = computed(() =>
  participants.value.filter((p) => p.sharing && screenStreams[p.id]).map((p) => ({ p, stream: screenStreams[p.id] })),
);
const hasScreens = computed(() => remoteScreens.value.length > 0 || !!localScreen.value);

function onVolume(p: Participant, e: Event) {
  calls.setVolume(p.id, Number((e.target as HTMLInputElement).value) / 100);
}

// закрепить сверху чата / вернуть в плавающее окно
function toggleDock() {
  if (callLayout.dock.value === "chat") {
    callLayout.dock.value = "float";
  } else {
    callLayout.dock.value = "chat";
    emit("open-chat");
  }
}
const dockedNow = computed(() => callLayout.dock.value === "chat");
</script>

<template>
  <section
    v-if="current"
    class="call-panel"
    :class="{ docked, wide: !docked && hasScreens }"
    :aria-label="t('Звонок')"
  >
    <header class="call-head" :title="docked ? '' : t('Перетащите, чтобы переместить окно')">
      <UsersRound v-if="current.kind === 'group'" :size="16" />
      <Phone v-else :size="16" />
      <strong>{{ current.title }}</strong>
      <span class="call-time">{{ duration }}</span>
      <small class="call-count">{{ totalInCall }}/{{ MAX_CALL_PARTICIPANTS }}</small>
      <button
        type="button"
        class="call-mini head-btn"
        :title="dockedNow ? t('Открепить: плавающее окно') : t('Закрепить сверху чата')"
        :aria-label="dockedNow ? t('Открепить окно звонка') : t('Закрепить окно звонка сверху чата')"
        @click="toggleDock"
      >
        <PictureInPicture2 v-if="dockedNow" :size="14" />
        <PanelTop v-else :size="14" />
      </button>
    </header>

    <p v-if="calls.aloneLeft.value !== null" class="call-alone">
      {{ t("Вы одни в звонке. Он закроется через {time}", { time: fmt(calls.aloneLeft.value) }) }}
    </p>

    <div v-if="hasScreens" class="call-screens">
      <ScreenTile v-if="localScreen" :stream="localScreen" :label="t('Ваш экран')" />
      <ScreenTile v-for="s in remoteScreens" :key="s.p.id" :stream="s.stream" :label="t('Экран: {name}', { name: s.p.nickname })" />
    </div>

    <ul class="call-list">
      <li class="call-row" :class="{ speaking: selfSpeaking }">
        <span class="call-ava sm" :style="{ background: tint('me') }"><UserAvatar :user-id="friends.userId.value" :name="t('Я')" /></span>
        <span class="call-name"><StyledName :user-id="friends.userId.value" :name="t('Вы')" still /><small v-if="selfSharing">{{ t("показываете экран") }}</small></span>
        <span class="call-flags">
          <MonitorUp v-if="selfSharing" :size="14" class="share" />
          <MicOff v-if="selfMuted || serverMutedSelf" :size="14" :class="{ red: serverMutedSelf }" />
          <HeadphoneOff v-if="selfDeafened" :size="14" />
        </span>
      </li>

      <li v-for="p in participants" :key="p.id" class="call-row" :class="{ speaking: p.speaking, dim: !p.connected }">
        <span class="call-ava sm" :style="{ background: tint(p.nickname) }"><UserAvatar :user-id="p.id" :name="p.nickname" /></span>
        <span class="call-name">
          <StyledName :user-id="p.id" :name="p.nickname" still />
          <small v-if="!p.connected">{{ t("подключение…") }}</small>
          <small v-else-if="p.serverMuted" class="red">{{ t("заглушен админом") }}</small>
          <small v-else-if="p.sharing">{{ t("показывает экран") }}</small>
        </span>
        <span class="call-flags">
          <MonitorUp v-if="p.sharing" :size="14" class="share" />
          <MicOff v-if="p.muted || p.serverMuted" :size="14" :class="{ red: p.serverMuted }" />
          <HeadphoneOff v-if="p.deafened" :size="14" />
        </span>
        <input
          class="call-vol"
          type="range"
          min="0"
          max="200"
          step="5"
          :value="Math.round(p.volume * 100)"
          :title="t('Громкость: {n}%', { n: Math.round(p.volume * 100) })"
          :aria-label="t('Громкость {name}', { name: p.nickname })"
          @input="onVolume(p, $event)"
        />
        <button
          v-if="calls.canAdminMute.value"
          type="button"
          class="call-mini"
          :class="{ on: p.serverMuted }"
          :title="p.serverMuted ? t('Вернуть микрофон') : t('Заглушить для всех')"
          @click="calls.adminMute(p.id, !p.serverMuted)"
        >
          <MicOff v-if="!p.serverMuted" :size="14" />
          <Mic v-else :size="14" />
        </button>
      </li>
    </ul>

    <footer class="call-foot">
      <button
        type="button"
        class="call-ctl"
        :class="{ off: selfMuted || serverMutedSelf }"
        :title="serverMutedSelf ? t('Вас заглушил админ') : selfMuted ? t('Включить микрофон') : t('Выключить микрофон')"
        @click="calls.toggleMute()"
      >
        <MicOff v-if="selfMuted || serverMutedSelf" :size="18" />
        <Mic v-else :size="18" />
      </button>
      <button
        type="button"
        class="call-ctl"
        :class="{ off: selfDeafened }"
        :title="selfDeafened ? t('Включить звук') : t('Выключить звук')"
        @click="calls.toggleDeafen()"
      >
        <HeadphoneOff v-if="selfDeafened" :size="18" />
        <Headphones v-else :size="18" />
      </button>
      <button
        type="button"
        class="call-ctl"
        :class="{ live: selfSharing }"
        :title="selfSharing ? t('Остановить показ экрана') : t('Показать экран')"
        :aria-label="selfSharing ? t('Остановить показ экрана') : t('Показать экран')"
        @click="calls.toggleScreen()"
      >
        <MonitorOff v-if="selfSharing" :size="18" />
        <MonitorUp v-else :size="18" />
      </button>
      <button type="button" class="call-ctl hang" :title="t('Выйти из звонка')" @click="calls.leave()">
        <PhoneOff :size="18" />
      </button>
    </footer>
  </section>
</template>

<style>
.call-panel {
  width: 340px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: var(--panel, #1a1114);
  border: 1px solid var(--line, rgba(255, 255, 255, 0.14));
  border-radius: 14px;
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.55);
  color: #f3e9e4;
}
.call-panel.wide {
  width: 520px;
}
/* закреплено сверху чата: на всю ширину, без рамки-карточки */
.call-panel.docked {
  width: auto;
  flex: none;
  max-height: 62%;
  overflow-y: auto;
  border-radius: 0;
  border-width: 0 0 1px 0;
  box-shadow: none;
  background: color-mix(in srgb, var(--panel, #1a1114) 70%, var(--bg-deep, #000));
}
.call-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.call-panel:not(.docked) .call-head {
  cursor: grab;
  user-select: none;
}
.call-head strong {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.call-time,
.call-count {
  font-size: 12px;
  opacity: 0.7;
  font-variant-numeric: tabular-nums;
}
.call-alone {
  margin: 0;
  padding: 6px 10px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  color: var(--ac-up3, #f0b36b);
  font-size: 12px;
}

.call-screens {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 8px;
}
.call-panel.docked .call-screens {
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
}
.call-panel.docked .call-screens:has(> :only-child) {
  grid-template-columns: minmax(0, 560px);
  justify-content: center;
}

.call-ava {
  display: grid;
  place-items: center;
  flex: none;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  overflow: hidden;
  font-weight: 700;
  color: var(--bg-deep, #1a1114);
}
.call-ava.sm {
  width: 30px;
  height: 30px;
  font-size: 13px;
}
.call-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 40vh;
  overflow-y: auto;
}
.call-panel.docked .call-list {
  max-height: 150px;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
}
.call-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 6px;
  border-radius: 10px;
  border: 1px solid transparent;
}
.call-row.speaking {
  border-color: #3fae52;
  background: rgba(63, 174, 82, 0.1);
}
.call-row.dim {
  opacity: 0.6;
}
.call-name {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.call-name small {
  font-size: 11px;
  opacity: 0.7;
}
.call-flags {
  display: flex;
  gap: 4px;
  opacity: 0.8;
}
.call-flags .red,
.call-name .red {
  color: #ff8d84;
  opacity: 1;
}
.call-flags .share {
  color: #7fe08f;
}
.call-vol {
  width: 76px;
  accent-color: var(--accent);
}
.call-mini {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 8px;
  border: 1px solid var(--line, rgba(255, 255, 255, 0.14));
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.call-mini:hover,
.call-mini.on {
  color: #ff8d84;
  border-color: #df6055;
}
.call-mini.head-btn:hover {
  color: #7fe08f;
  border-color: #7fe08f;
}
.call-foot {
  display: flex;
  justify-content: center;
  gap: 10px;
}
.call-ctl {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border-radius: 50%;
  border: 1px solid var(--line, rgba(255, 255, 255, 0.14));
  background: rgba(255, 255, 255, 0.06);
  color: #f3e9e4;
  cursor: pointer;
}
.call-ctl:hover {
  background: rgba(255, 255, 255, 0.12);
}
.call-ctl.off,
.call-ctl.hang {
  background: #d4483d;
  border-color: #d4483d;
}
.call-ctl.live {
  background: #3fae52;
  border-color: #3fae52;
}
</style>