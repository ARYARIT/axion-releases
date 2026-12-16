<script setup lang="ts">
import { computed, ref } from "vue";
import { Link2, Scissors } from "@lucide/vue";
import SoundCloudClipModal from "./SoundCloudClipModal.vue";
import { CLIP_MAX_SEC, makeClipId, parseClipId, parseScUrl, probeSoundCloud, trackInfo } from "../lib/soundtrack";
import type { ScInfo } from "../lib/soundtrack";
import { t } from "../lib/i18n";

// Поле «вставьте ссылку на трек SoundCloud» + окно выбора фрагмента.
// current = выбранная сейчас мелодия профиля, pick отдаёт готовую строку для сохранения.
const props = defineProps<{ current: string | null }>();
const emit = defineEmits<{ (e: "pick", id: string): void }>();

const url = ref("");
const checking = ref(false);
const error = ref("");
const info = ref<ScInfo | null>(null);
const initial = ref<{ start: number; end: number } | null>(null);

const currentClip = computed(() => parseClipId(props.current));
const currentInfo = computed(() => trackInfo(props.current));

async function open(path: string, from: { start: number; end: number } | null) {
  error.value = "";
  checking.value = true;
  try {
    info.value = await probeSoundCloud(path);
    initial.value = from;
  } catch (e) {
    error.value = e instanceof Error ? e.message : t("Не удалось проверить ссылку");
  } finally {
    checking.value = false;
  }
}

function submit() {
  if (checking.value) return;
  const r = parseScUrl(url.value);
  if ("error" in r) {
    error.value = r.error;
    return;
  }
  void open(r.path, null);
}
function editCurrent() {
  const c = currentClip.value;
  if (c && !checking.value) void open(c.path, { start: c.start, end: c.end });
}
function onConfirm(range: { start: number; end: number }) {
  const i = info.value;
  if (!i) return;
  const title = i.artist ? `${i.artist} — ${i.title}` : i.title;
  emit("pick", makeClipId({ path: i.path, start: range.start, end: range.end, title }));
  info.value = null;
  url.value = "";
}
</script>

<template>
  <div class="scp">
    <h3 class="scp-title">{{ t("Свой трек из SoundCloud") }}</h3>
    <p class="scp-hint">
      {{ t("Вставьте ссылку на песню и выберите фрагмент до {max} сек. Он будет играть у вас в профиле и в списках друзей.", { max: CLIP_MAX_SEC }) }}
    </p>

    <form class="scp-form" @submit.prevent="submit">
      <span class="scp-field">
        <Link2 :size="16" aria-hidden="true" />
        <input v-model="url" type="url" inputmode="url" :placeholder="t('https://soundcloud.com/артист/трек')" :aria-label="t('Ссылка на трек SoundCloud')" :aria-invalid="!!error" @input="error = ''" />
      </span>
      <button type="submit" class="scp-btn" :disabled="checking || !url.trim()">
        <span v-if="checking" class="scp-spin" aria-hidden="true"></span>
        <Scissors v-else :size="16" />
        {{ checking ? t("Проверяем…") : t("Выбрать фрагмент") }}
      </button>
    </form>
    <p v-if="error" class="scp-err" role="alert">{{ error }}</p>

    <div v-if="currentClip && currentInfo" class="scp-now">
      <span class="scp-now-text">
        <strong>{{ currentInfo.title }}</strong>
        <small>{{ currentInfo.sub }}</small>
      </span>
      <button type="button" class="scp-btn ghost" :disabled="checking" @click="editCurrent">{{ t("Изменить фрагмент") }}</button>
    </div>

    <SoundCloudClipModal v-if="info" :info="info" :initial="initial" @confirm="onConfirm" @cancel="info = null" />
  </div>
</template>

<style scoped>
.scp { --panel-2: color-mix(in srgb, var(--panel, #111614), #fff 3%); --panel-3: color-mix(in srgb, var(--panel, #111614), #000 40%); --text: #edf2e7; --muted: #8a968c; --orange: var(--accent); display: flex; flex-direction: column; gap: 10px; padding: 14px; background: var(--panel-2); border: 1px solid var(--line, #343f38); }
.scp-title { margin: 0; font-size: 15px; }
.scp-hint { margin: 0; font-size: 13px; line-height: 1.45; color: var(--muted); }
.scp-form { display: flex; flex-wrap: wrap; gap: 8px; }
.scp-field { flex: 1 1 240px; display: flex; align-items: center; gap: 8px; padding: 0 10px; color: var(--muted); background: var(--panel-3); border: 1px solid var(--line, #343f38); }
.scp-field:focus-within { border-color: var(--orange); }
.scp-field input { flex: 1; min-width: 0; padding: 10px 0; font: inherit; color: var(--text); background: transparent; border: 0; outline: 0; }
.scp-btn { display: inline-flex; align-items: center; gap: 6px; padding: 9px 14px; font: inherit; font-weight: 700; color: var(--accent-ink, #1b130e); background: var(--orange); border: 1px solid var(--orange); cursor: pointer; white-space: nowrap; }
.scp-btn.ghost { color: var(--text); background: transparent; border-color: var(--line, #343f38); }
.scp-btn:hover:not(:disabled) { filter: brightness(1.1); }
.scp-btn:disabled { opacity: 0.55; cursor: default; }
.scp-btn:focus-visible { outline: 2px solid var(--orange); outline-offset: 2px; }
.scp-err { margin: 0; font-size: 13px; color: #df6055; }
.scp-now { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; background: var(--panel-3); border: 1px solid var(--orange); }
.scp-now-text { display: flex; flex-direction: column; min-width: 0; gap: 2px; }
.scp-now-text strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.scp-now-text small { font-size: 12px; color: var(--muted); }
.scp-spin { width: 14px; height: 14px; border: 2px solid rgba(27, 19, 14, 0.35); border-top-color: var(--accent-ink, #1b130e); border-radius: 50%; animation: scp-rot 0.7s linear infinite; }
@keyframes scp-rot { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .scp-spin { animation-duration: 2s; } }
</style>