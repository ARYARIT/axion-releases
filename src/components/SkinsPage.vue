<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { IdleAnimation, RunningAnimation, SkinViewer, WalkingAnimation } from "skinview3d";
import SkinThumb from "./SkinThumb.vue";
import {
  addCape,
  addSkin,
  cape,
  capeFaceUrl,
  capeUrl,
  defaultSkinUrl,
  detectSlim,
  ensureDefaultSkin,
  loadImage,
  MAX_SKINS,
  normalizeTo64,
  pickSkin,
  readCapeFile,
  readSkinFile,
  refreshMicrosoftCapes,
  removeCape,
  removeSkin,
  renderFlat,
  setSkinModel,
  skin,
  useDefaultSkin,
  type SkinModel,
} from "../lib/skin";
import { scheduleSkinSync, skinLoaderEntry, skinSyncState } from "../lib/skinSync";
import { t } from "../lib/i18n";
import { friendlyError } from "../lib/network";

const props = defineProps<{ nickname?: string; mcUuid?: string; profileId?: number | null }>();
const emit = defineEmits<{ (e: "toast", text: string): void }>();

const mode = ref<"3d" | "2d">("3d");
const anim = ref<"idle" | "walk" | "run" | "none">("idle");
const autoRotate = ref(false);
const slimNow = ref(false);
const dragOver = ref(false);
const settingsOpen = ref(false);
const refreshing = ref(false);
const applyStep = ref<"idle" | "confirm" | "busy">("idle");
const applyMsg = ref("");

const canvas3d = ref<HTMLCanvasElement | null>(null);
const cFront = ref<HTMLCanvasElement | null>(null);
const cBack = ref<HTMLCanvasElement | null>(null);
const cTex = ref<HTMLCanvasElement | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const capeInput = ref<HTMLInputElement | null>(null);
const capeThumbs = ref<Record<string, string>>({});

let viewer: SkinViewer | null = null;

const skinUrl = computed(() => skin.dataUrl || defaultSkinUrl());
const modelOpt = computed<"default" | "slim" | "auto-detect">(() =>
  skin.model === "slim" ? "slim" : skin.model === "classic" ? "default" : "auto-detect",
);

const modelOptions: { id: SkinModel; name: string; hint: string }[] = [
  { id: "auto", name: "Авто", hint: "Определить по файлу" },
  { id: "classic", name: "Классическая", hint: "Руки 4 px (Steve)" },
  { id: "slim", name: "Тонкая", hint: "Руки 3 px (Alex)" }, // переводятся в шаблоне через t()
];
const animOptions = [
  { id: "idle", name: "Стоит" },
  { id: "walk", name: "Идёт" },
  { id: "run", name: "Бежит" },
  { id: "none", name: "Без анимации" },
] as const;
const views = [
  { name: "Спереди", angle: 0 },
  { name: "Слева", angle: Math.PI / 2 },
  { name: "Сзади", angle: Math.PI },
  { name: "Справа", angle: -Math.PI / 2 },
];

// ---------- 3D ----------
function applyAnim() {
  if (!viewer) return;
  if (anim.value === "walk") viewer.animation = new WalkingAnimation();
  else if (anim.value === "run") viewer.animation = new RunningAnimation();
  else {
    const a = new IdleAnimation();
    a.paused = anim.value === "none";
    viewer.animation = a;
  }
}

function setView(angle: number) {
  const v = viewer as any;
  if (!v) return;
  autoRotate.value = false;
  v.autoRotate = false;
  v.resetCameraPose?.();
  if (v.playerWrapper) v.playerWrapper.rotation.y = angle;
  if (v.playerObject) v.playerObject.rotation.y = 0;
}

function applyCape() {
  if (!viewer) return;
  const u = capeUrl();
  const task = u ? viewer.loadCape(u, { backEquipment: "cape" }) : viewer.loadCape(null);
  Promise.resolve(task).catch((e) => console.error("CAPE 3D FAILED:", e));
}

// «тени»: больше направленного света и меньше рассеянного, так объём модели читается лучше
function applyLight() {
  const v = viewer as any;
  if (!v) return;
  try {
    v.globalLight.intensity = skin.shadow ? 2.2 : 3;
    v.cameraLight.intensity = skin.shadow ? 1.2 : 0.6;
  } catch {}
}

function createViewer() {
  if (!canvas3d.value) return;
  viewer = new SkinViewer({
    canvas: canvas3d.value,
    width: 340,
    height: 460,
    skin: skinUrl.value,
    model: modelOpt.value,
  });
  try {
    viewer.zoom = 0.85;
    viewer.controls.enableZoom = true;
    viewer.controls.enablePan = false;
  } catch {}
  applyAnim();
  applyCape();
  applyLight();
}

// ---------- 2D ----------
function drawTo(target: HTMLCanvasElement | null, src: HTMLCanvasElement) {
  if (!target) return;
  target.width = src.width;
  target.height = src.height;
  const g = target.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  g.clearRect(0, 0, src.width, src.height);
  g.drawImage(src, 0, 0);
}

let seq = 0;
async function redraw2d() {
  const my = ++seq;
  try {
    const img = await loadImage(skinUrl.value);
    if (my !== seq) return;
    const c = normalizeTo64(img);
    const slim = skin.model === "slim" ? true : skin.model === "classic" ? false : detectSlim(c);
    slimNow.value = slim;
    const cu = capeUrl();
    const capeImg = cu ? await loadImage(cu).catch(() => null) : null;
    if (my !== seq) return;
    drawTo(cFront.value, renderFlat(c, "front", slim));
    drawTo(cBack.value, renderFlat(c, "back", slim, capeImg));
    drawTo(cTex.value, c);
  } catch (e) {
    console.error("SKIN 2D FAILED:", e);
  }
}

// ---------- Скины ----------
async function handleFile(file: File | undefined) {
  if (!file) return;
  const r = await readSkinFile(file);
  if (!r.ok) {
    emit("toast", r.error);
    return;
  }
  addSkin({ name: file.name.replace(/\.png$/i, ""), dataUrl: r.dataUrl, model: "auto", source: "upload" });
  emit("toast", t("Скин загружен"));
}
async function onPick(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  await handleFile(file);
}
async function onDrop(e: DragEvent) {
  dragOver.value = false;
  await handleFile(e.dataTransfer?.files?.[0]);
}

async function backToDefault() {
  refreshing.value = true;
  await useDefaultSkin(props.mcUuid);
  if (props.mcUuid) await refreshMicrosoftCapes(props.mcUuid, props.profileId ?? undefined);
  refreshing.value = false;
  emit("toast", props.mcUuid ? t("Загружен скин аккаунта Microsoft") : t("Установлен скин Steve"));
}

// ---------- Плащи ----------
async function refreshThumbs() {
  const out: Record<string, string> = {};
  try {
    for (const o of cape.owned) out[`ms:${o.id}`] = await capeFaceUrl(o.dataUrl);
    for (const c of cape.customs) out[c.id] = await capeFaceUrl(c.dataUrl);
  } catch {}
  capeThumbs.value = out;
}
function selectCape(id: string) {
  cape.id = id;
  if (id !== "none") setView(Math.PI); // плащ виден сзади
}
async function onPickCape(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  const r = await readCapeFile(file);
  if (!r.ok) {
    emit("toast", r.error);
    return;
  }
  const id = addCape(file.name.replace(/\.png$/i, ""), r.dataUrl);
  await refreshThumbs();
  selectCape(id);
  emit("toast", t("Плащ загружен"));
}

// ---------- В игре ----------
async function copyLoaderEntry() {
  try {
    await navigator.clipboard.writeText(skinLoaderEntry());
    emit("toast", t("Скопировано. Вставьте в начало списка loadlist в CustomSkinLoader.json"));
  } catch {
    emit("toast", t("Не удалось скопировать"));
  }
}

// ---------- Применить к аккаунту Microsoft ----------
const applyPlan = computed(() => {
  const parts: string[] = [];
  if (skin.source === "upload") parts.push(t("скин"));
  if (cape.id === "none") parts.push(t("снять плащ"));
  else if (cape.id.startsWith("ms:")) parts.push(t("надеть выбранный плащ"));
  return parts;
});

async function applyToAccount() {
  const api = (window as any).mojangApi;
  if (!api?.apply || props.profileId == null) {
    applyMsg.value = t("Недоступно: обновите electron/preload.ts и main.ts");
    applyStep.value = "idle";
    return;
  }
  applyStep.value = "busy";
  applyMsg.value = "";
  const slim = skin.model === "slim" ? true : skin.model === "classic" ? false : slimNow.value;
  const capeId = cape.id === "none" ? null : cape.id.startsWith("ms:") ? cape.id.slice(3) : undefined;
  try {
    const r = await api.apply(props.profileId, {
      skin: skin.source === "upload" ? skin.dataUrl : null,
      slim,
      capeId: capeId === "active" ? undefined : capeId,
    });
    if (r?.ok) {
      applyMsg.value = t("Готово. В игре изменения появятся после перезахода (на серверах может занять до минуты).");
      if (props.mcUuid) void refreshMicrosoftCapes(props.mcUuid, props.profileId ?? undefined);
    } else {
      applyMsg.value = r?.error ? friendlyError(r.error) : t("Не удалось применить");
    }
  } catch (e) {
    applyMsg.value = friendlyError((e as Error).message);
  }
  applyStep.value = "idle";
}

// ---------- Реакции ----------
watch([skinUrl, () => skin.model], () => {
  viewer?.loadSkin(skinUrl.value, { model: modelOpt.value }).catch((e) => console.error("SKIN 3D FAILED:", e));
  redraw2d();
});
watch(
  () => capeUrl(),
  () => {
    applyCape();
    redraw2d();
  },
);
watch(
  () => [cape.owned.map((o) => o.id).join(","), cape.customs.map((c) => c.id).join(",")],
  refreshThumbs,
);
watch(
  () => [skin.dataUrl, skin.source, skin.publish, capeUrl()],
  () => scheduleSkinSync(props.nickname),
);
watch(
  () => skin.dataUrl,
  (v) => {
    if (!v) void ensureDefaultSkin(props.mcUuid, props.profileId ?? undefined); // убрали последний скин: возвращаем скин игрока
  },
);
watch(() => skin.shadow, applyLight);
watch(anim, applyAnim);
watch(autoRotate, (v) => {
  if (viewer) viewer.autoRotate = v;
});

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") settingsOpen.value = false;
}

onMounted(() => {
  window.addEventListener("keydown", onKey);
  createViewer();
  redraw2d();
  refreshThumbs();
  void ensureDefaultSkin(props.mcUuid, props.profileId ?? undefined);
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKey);
  viewer?.dispose();
  viewer = null;
});
</script>

<template>
  <div class="sk-page">
    <div class="sk-top">
      <h1>{{ t("Скины") }}</h1>
      <button class="sk-btn" @click="settingsOpen = true">{{ t("Настройки скинов") }}</button>
    </div>

    <div class="sk-grid">
      <section
        class="sk-card sk-stage"
        :class="{ over: dragOver }"
        @dragover.prevent="dragOver = true"
        @dragleave="dragOver = false"
        @drop.prevent="onDrop"
      >
        <div class="sk-seg">
          <button :class="{ on: mode === '3d' }" @click="mode = '3d'">3D</button>
          <button :class="{ on: mode === '2d' }" @click="mode = '2d'">2D</button>
        </div>

        <div v-show="mode === '3d'" class="sk-3d">
          <div class="sk-wrap">
            <i v-if="skin.shadow" class="sk-floor" aria-hidden="true"></i>
            <canvas ref="canvas3d" class="sk-canvas"></canvas>
          </div>
          <p class="sk-muted">{{ t("Зажмите кнопку мыши и вращайте. Колёсико мыши приближает.") }}</p>
          <div class="sk-seg">
            <button v-for="v in views" :key="v.name" @click="setView(v.angle)">{{ t(v.name) }}</button>
          </div>
        </div>

        <div v-show="mode === '2d'" class="sk-2d">
          <figure>
            <canvas ref="cFront" class="sk-flat" :class="{ shadow: skin.shadow }"></canvas>
            <figcaption>{{ t("Спереди") }}</figcaption>
          </figure>
          <figure>
            <canvas ref="cBack" class="sk-flat" :class="{ shadow: skin.shadow }"></canvas>
            <figcaption>{{ t("Сзади") }}</figcaption>
          </figure>
          <figure>
            <canvas ref="cTex" class="sk-tex"></canvas>
            <figcaption>{{ t("Файл скина 64×64") }}</figcaption>
          </figure>
        </div>

        <p v-if="dragOver" class="sk-drop">{{ t("Отпустите файл, чтобы загрузить скин") }}</p>
      </section>

      <aside class="sk-side">
        <div class="sk-card">
          <div class="sk-title-row">
            <span class="sk-title">{{ t("Скины") }}</span>
            <small class="sk-muted">{{ t("{a} из {b}", { a: skin.history.length, b: MAX_SKINS }) }}</small>
          </div>
          <div v-if="skin.history.length" class="sk-tiles">
            <div v-for="s in skin.history" :key="s.id" :class="['sk-tile', { on: s.id === skin.id }]">
              <button class="sk-tile-main" :title="s.name || t('Скин')" @click="pickSkin(s.id)">
                <SkinThumb :src="s.dataUrl" :model="s.model" />
                <small>{{ s.name || t("Скин") }}</small>
              </button>
              <button class="sk-tile-x" :title="t('Убрать из списка')" @click.stop="removeSkin(s.id)">✕</button>
            </div>
          </div>
          <p v-else class="sk-muted">{{ t("Загружаем ваш скин…") }}</p>
          <button class="sk-btn primary" @click="fileInput?.click()">{{ t("Загрузить скин…") }}</button>
          <input ref="fileInput" type="file" accept="image/png" hidden @change="onPick" />
          <small class="sk-muted">{{ t("PNG 64×64 (или 64×32), до 100 КБ. Можно перетащить файл на окно просмотра.") }}</small>
        </div>

        <div class="sk-card">
          <span class="sk-title">{{ t("Плащи") }}</span>
          <div class="sk-tiles">
            <div :class="['sk-tile', { on: cape.id === 'none' }]">
              <button class="sk-tile-main" @click="selectCape('none')">
                <span class="sk-cape-none">✕</span>
                <small>{{ t("Нет") }}</small>
              </button>
            </div>
            <div v-for="o in cape.owned" :key="o.id" :class="['sk-tile', { on: cape.id === `ms:${o.id}` }]">
              <button class="sk-tile-main" :title="t('{name} (Microsoft)', { name: o.name })" @click="selectCape(`ms:${o.id}`)">
                <img class="sk-cape-img" :src="capeThumbs[`ms:${o.id}`]" alt="" />
                <small>{{ o.name }}</small>
              </button>
              <span v-if="o.active" class="sk-badge" :title="t('Сейчас надет на аккаунте')">{{ t("надет") }}</span>
            </div>
            <div v-for="c in cape.customs" :key="c.id" :class="['sk-tile', { on: cape.id === c.id }]">
              <button class="sk-tile-main" :title="c.name || t('Свой плащ')" @click="selectCape(c.id)">
                <img class="sk-cape-img" :src="capeThumbs[c.id]" alt="" />
                <small>{{ c.name || t("Свой") }}</small>
              </button>
              <button class="sk-tile-x" :title="t('Удалить плащ')" @click.stop="removeCape(c.id)">✕</button>
            </div>
          </div>
          <button class="sk-btn" @click="capeInput?.click()">{{ t("Загрузить плащ…") }}</button>
          <input ref="capeInput" type="file" accept="image/png" hidden @change="onPickCape" />
          <small class="sk-muted">
            {{ t("PNG 64×32 (или 22×17), до 200 КБ. Плащи Microsoft берутся с вашего аккаунта.") }}
          </small>
        </div>
      </aside>
    </div>

    <Teleport to="body">
      <div v-if="settingsOpen" class="sk-modal-back" @mousedown.self="settingsOpen = false">
        <div class="sk-modal" role="dialog" :aria-label="t('Настройки скинов')">
          <div class="sk-title-row">
            <h2>{{ t("Настройки скинов") }}</h2>
            <button class="sk-btn" @click="settingsOpen = false">{{ t("Закрыть") }}</button>
          </div>

          <div class="sk-block">
            <span class="sk-title">{{ t("Модель рук") }}</span>
            <div class="sk-choices">
              <button
                v-for="m in modelOptions"
                :key="m.id"
                :class="['sk-choice', { on: skin.model === m.id }]"
                @click="setSkinModel(m.id)"
              >
                <b>{{ t(m.name) }}</b><small>{{ t(m.hint) }}</small>
              </button>
            </div>
            <small v-if="skin.model === 'auto'" class="sk-muted">{{ t("Определено: {model}", { model: slimNow ? t("тонкая") : t("классическая") }) }}</small>
          </div>

          <div class="sk-block">
            <span class="sk-title">{{ t("Просмотр 3D") }}</span>
            <div class="sk-seg wrap">
              <button v-for="a in animOptions" :key="a.id" :class="{ on: anim === a.id }" @click="anim = a.id">
                {{ t(a.name) }}
              </button>
            </div>
            <label class="sk-check"><input v-model="autoRotate" type="checkbox" /> {{ t("Вращать автоматически") }}</label>
            <label class="sk-check"><input v-model="skin.shadow" type="checkbox" /> {{ t("Тени") }}</label>
          </div>

          <div class="sk-block">
            <span class="sk-title">{{ t("Стандартный скин") }}</span>
            <small class="sk-muted">
              {{ mcUuid ? t("Скин и плащ вашего аккаунта Microsoft.") : t("Вход без Microsoft: стандартный скин Steve.") }}
            </small>
            <button class="sk-btn" :disabled="refreshing" @click="backToDefault">
              {{ mcUuid ? t("Обновить из Microsoft") : t("Вернуть Steve") }}
            </button>
          </div>

          <div v-if="mcUuid" class="sk-block">
            <span class="sk-title">{{ t("Аккаунт Microsoft") }}</span>
            <small class="sk-muted">
              {{ t("Применённые скин и плащ видят все игроки в игре, мод не нужен. Свои плащи Mojang загрузить не позволяет: можно только надеть или снять плащ, который есть у аккаунта.") }}
            </small>
            <template v-if="applyStep === 'confirm'">
              <small class="sk-muted error">
                {{ t("Это изменит ваш аккаунт Minecraft: {plan}. Продолжить?", { plan: applyPlan.join(", ") || t("ничего не изменится") }) }}
              </small>
              <div class="sk-row">
                <button class="sk-btn primary" :disabled="!applyPlan.length" @click="applyToAccount">{{ t("Применить") }}</button>
                <button class="sk-btn" @click="applyStep = 'idle'">{{ t("Отмена") }}</button>
              </div>
            </template>
            <button v-else class="sk-btn" :disabled="applyStep === 'busy'" @click="applyStep = 'confirm'; applyMsg = ''">
              {{ applyStep === "busy" ? t("Применяем…") : t("Применить к аккаунту Microsoft") }}
            </button>
            <small v-if="applyMsg" class="sk-muted">{{ applyMsg }}</small>
          </div>

          <div class="sk-block">
            <span class="sk-title">{{ t("В игре") }}</span>
            <label class="sk-check"><input v-model="skin.publish" type="checkbox" /> {{ t("Показывать мой скин и плащ в игре") }}</label>
            <small v-if="skinSyncState.state !== 'idle'" :class="['sk-muted', skinSyncState.state]">
              {{ skinSyncState.message }}
            </small>
            <small class="sk-muted">
              {{ t("Лаунчер сам ставит мод CustomSkinLoader в ваши сборки и настраивает его. Загруженные скин и плащ увидят игроки, у которых этот мод есть в сборке. Для чужих сборок можно скопировать запись для настроек мода:") }}
            </small>
            <button class="sk-btn" @click="copyLoaderEntry">{{ t("Скопировать настройку для мода") }}</button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.sk-page {
  padding-bottom: 130px;
}
.sk-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.sk-grid {
  display: grid;
  grid-template-columns: minmax(360px, 1fr) minmax(280px, 340px);
  gap: 18px;
  align-items: start;
}
@media (max-width: 1100px) {
  .sk-grid {
    grid-template-columns: 1fr;
  }
}
.sk-side {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.sk-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px;
  background: var(--panel, #1a1113);
  border: 1px solid var(--line, #3a2a22);
}
.sk-stage.over {
  border-color: var(--accent, #ef762d);
  box-shadow: inset 0 0 0 1px var(--accent, #ef762d);
}
.sk-drop {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  margin: 0;
  font-weight: 700;
  background: rgba(0, 0, 0, 0.6);
  pointer-events: none;
}
.sk-3d {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}
.sk-wrap {
  position: relative;
  max-width: 100%;
  --floor-bottom: 7%;
}
/* тень на полу под ногами; если смотрится выше или ниже, меняйте --floor-bottom */
.sk-floor {
  position: absolute;
  left: 50%;
  bottom: var(--floor-bottom);
  width: 52%;
  height: 26px;
  transform: translateX(-50%);
  background: radial-gradient(ellipse at center, rgba(0, 0, 0, 0.6) 0%, rgba(0, 0, 0, 0.3) 45%, transparent 72%);
  filter: blur(2px);
  pointer-events: none;
}
.sk-canvas {
  position: relative;
  display: block;
  max-width: 100%;
  cursor: grab;
  background: radial-gradient(circle at 50% 40%, rgba(255, 255, 255, 0.07), transparent 70%);
}
.sk-canvas:active {
  cursor: grabbing;
}
.sk-2d {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: flex-end;
  gap: 28px;
  padding: 10px 0;
}
.sk-2d figure {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  margin: 0;
}
.sk-2d figcaption {
  font-size: 12px;
  opacity: 0.65;
}
.sk-flat {
  width: 128px;
  height: 256px;
  image-rendering: pixelated;
}
.sk-flat.shadow {
  filter: drop-shadow(0 10px 6px rgba(0, 0, 0, 0.5));
}
.sk-tex {
  width: 192px;
  height: 192px;
  image-rendering: pixelated;
  background: repeating-conic-gradient(rgba(255, 255, 255, 0.08) 0% 25%, transparent 0% 50%) 0 0 / 16px 16px;
  border: 1px solid var(--line, #3a2a22);
}

.sk-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.sk-title-row h2 {
  margin: 0;
  font-size: 18px;
}
.sk-title {
  font-weight: 700;
}
.sk-muted {
  opacity: 0.6;
  font-size: 12px;
  margin: 0;
}
.sk-muted.error {
  color: #ff7a6b;
  opacity: 1;
}
.sk-muted.ok {
  color: #6fd36f;
  opacity: 1;
}

/* сетки плиток */
.sk-tiles {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}
.sk-tile {
  position: relative;
}
.sk-tile-main {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  width: 100%;
  min-height: 132px;
  padding: 8px 4px;
  font: inherit;
  color: inherit;
  background: var(--panel, #1a1113);
  border: 1px solid var(--line, #3a2a22);
  cursor: pointer;
}
.sk-tile-main small {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  opacity: 0.75;
}
.sk-tile-main:hover {
  border-color: var(--accent, #ef762d);
}
.sk-tile.on .sk-tile-main {
  border-color: var(--accent, #ef762d);
  box-shadow: inset 0 0 0 1px var(--accent, #ef762d);
}
.sk-badge {
  position: absolute;
  top: 3px;
  left: 3px;
  padding: 1px 5px;
  font-size: 10px;
  color: var(--accent-ink, #1b130e);
  background: var(--accent, #ef762d);
  pointer-events: none;
}
.sk-tile-x {
  position: absolute;
  top: 3px;
  right: 3px;
  width: 20px;
  height: 20px;
  padding: 0;
  font-size: 11px;
  line-height: 1;
  color: inherit;
  background: rgba(0, 0, 0, 0.6);
  border: 0;
  cursor: pointer;
  opacity: 0;
}
.sk-tile:hover .sk-tile-x,
.sk-tile-x:focus-visible {
  opacity: 1;
}
.sk-cape-img,
.sk-cape-none {
  display: grid;
  place-items: center;
  width: 40px;
  height: 64px;
  image-rendering: pixelated;
}
.sk-cape-none {
  opacity: 0.5;
  font-size: 18px;
  border: 1px dashed var(--line, #3a2a22);
}

/* кнопки и переключатели */
.sk-btn,
.sk-seg button,
.sk-choice {
  font: inherit;
  color: inherit;
  background: var(--panel, #1a1113);
  border: 1px solid var(--line, #3a2a22);
  padding: 8px 14px;
  cursor: pointer;
}
.sk-btn.primary {
  color: var(--accent-ink, #1b130e);
  background: var(--accent, #ef762d);
  border-color: var(--accent, #ef762d);
  font-weight: 700;
}
.sk-btn:hover:not(:disabled),
.sk-seg button:hover,
.sk-choice:hover {
  border-color: var(--accent, #ef762d);
}
.sk-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.sk-seg {
  display: inline-flex;
  align-self: flex-start;
}
.sk-seg.wrap {
  flex-wrap: wrap;
}
.sk-seg button.on,
.sk-choice.on {
  border-color: var(--accent, #ef762d);
  box-shadow: inset 0 0 0 1px var(--accent, #ef762d);
}
.sk-choices {
  display: grid;
  gap: 8px;
}
.sk-choice {
  display: flex;
  flex-direction: column;
  gap: 2px;
  text-align: left;
}
.sk-choice small {
  opacity: 0.65;
}
.sk-check {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  accent-color: var(--accent, #ef762d);
}

/* окно настроек */
.sk-modal-back {
  position: fixed;
  inset: 0;
  z-index: 300;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.6);
}
.sk-modal {
  display: flex;
  flex-direction: column;
  gap: 18px;
  width: min(460px, 100%);
  max-height: calc(100vh - 80px);
  overflow-y: auto;
  padding: 20px;
  color: var(--text, #f2e9e4);
  background: var(--panel, #1a1113);
  border: 1px solid var(--line, #3a2a22);
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.6);
}
.sk-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
</style>