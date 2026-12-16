<script setup lang="ts">
import { LANGS, intlLocale, t } from "../lib/i18n";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import ColorPicker from "./ColorPicker.vue";
import {
  FONTS,
  JVM_PRESETS,
  THEMES,
  bgUrl,
  isValidServerAddress,
  mainApi,
  mainSettings,
  resetAll,
  resetAppearance,
  setMain,
  ui,
  type BgType,
  type GameStartAction,
} from "../lib/settings";
import { changeNickname, checkNicknameAvailable, getNicknameStatus, NICK_COOLDOWN_DAYS, validateNickname } from "../lib/nickname";

type ConfirmOpts = { title: string; message: string; confirmText?: string; danger?: boolean };

const props = defineProps<{
  nickname?: string;
  email?: string;
  confirm: (o: ConfirmOpts) => Promise<boolean>;
}>();
const emit = defineEmits<{
  (e: "logout"): void;
  (e: "toast", text: string): void;
  (e: "nickname-changed", nick: string): void;
}>();

// ---------- Смена ника ----------
const nickInput = ref("");
const nickState = ref<"idle" | "checking" | "ok" | "bad">("idle");
const nickMsg = ref("");
const nickBusy = ref(false);
const nextChange = ref<Date | null>(null);
const cooldownActive = computed(() => !!nextChange.value && nextChange.value.getTime() > Date.now());
const nextChangeText = computed(
  () => nextChange.value?.toLocaleDateString(intlLocale(), { day: "numeric", month: "long", year: "numeric" }) ?? "",
);
const canChange = computed(() => !cooldownActive.value && !nickBusy.value && nickState.value === "ok");
let nickTimer: ReturnType<typeof setTimeout> | undefined;
let nickSeq = 0;

watch(nickInput, (v) => {
  clearTimeout(nickTimer);
  const seq = ++nickSeq;
  const val = v.trim();
  nickMsg.value = "";
  if (!val || val === props.nickname) {
    nickState.value = "idle";
    return;
  }
  const err = validateNickname(val);
  if (err) {
    nickState.value = "bad";
    nickMsg.value = err;
    return;
  }
  nickState.value = "checking";
  nickMsg.value = t("Проверяем…");
  nickTimer = setTimeout(async () => {
    const free = await checkNicknameAvailable(val);
    if (seq !== nickSeq) return;
    nickState.value = free ? "ok" : "bad";
    nickMsg.value = free === null ? t("Не удалось проверить ник, попробуйте ещё раз") : free ? t("Ник свободен") : t("Этот ник уже занят");
  }, 400);
});

async function submitNick() {
  if (!canChange.value) return;
  const nick = nickInput.value.trim();
  const ok = await props.confirm({
    title: t("Сменить ник на «{nick}»?", { nick }),
    message: t("Следующий раз ник можно будет изменить только через {days} дней. Друзья увидят новый ник, он же будет использоваться в игре.", { days: NICK_COOLDOWN_DAYS }),
    confirmText: t("Сменить"),
  });
  if (!ok) return;
  nickBusy.value = true;
  const res = await changeNickname(nick);
  nickBusy.value = false;
  if (res.ok) {
    nextChange.value = new Date(res.next_change_at);
    nickInput.value = "";
    nickState.value = "idle";
    emit("nickname-changed", res.nickname);
    emit("toast", t("Ник изменён: {nickname}", { nickname: res.nickname }));
  } else {
    if (res.next_change_at) nextChange.value = new Date(res.next_change_at);
    nickState.value = "bad";
    nickMsg.value = t(res.error);
    emit("toast", t(res.error));
  }
}
const currentAccent = computed(
  () => ui.customAccent || (THEMES.find((th) => th.id === ui.theme) ?? THEMES[0]).accent,
);
function pickTheme(id: string) {
  ui.theme = id;
  ui.customAccent = "";
}

const bgOptions: { id: BgType; name: string }[] = [
  { id: "particles", name: "Частицы" },
  { id: "image", name: "Картинка" },
  { id: "video", name: "Видео" },
  { id: "none", name: "Без фона" },
];
async function pickBgFile(kind: "image" | "video") {
  const res = await mainApi()?.pickAsset(kind);
  if (!res) return;
  ui.bgFile = res.name;
  ui.bgType = kind;
}
function chooseBg(kind: BgType) {
  if (kind !== ui.bgType && (kind === "image" || kind === "video")) {
    const isVideo = /\.(mp4|webm)$/i.test(ui.bgFile);
    if ((kind === "video") !== isVideo) ui.bgFile = "";
  }
  ui.bgType = kind;
}
async function resetEverything() {
  const ok = await props.confirm({
    title: t("Сбросить все настройки?"),
    message: t("Оформление, режим стримера, Discord, автозапуск, действие при запуске игры, адрес сервера, Java, память и аргументы JVM вернутся к значениям по умолчанию. Аккаунт, сборки и папка данных не изменятся."),
    confirmText: t("Сбросить"),
    danger: true,
  });
  if (!ok) return;
  await resetAll();
  javaInfo.value = "";
  emit("toast", t("Настройки сброшены"));
}
async function pickFontFile() {
  const res = await mainApi()?.pickAsset("font");
  if (!res) return;
  ui.fontFile = res.name;
  ui.font = "custom";
}
async function changeDir() {
  const api = mainApi();
  const dir = await api?.pickDir();
  if (!dir) return;
  const ok = await props.confirm({
    title: t("Перенести данные лаунчера?"),
    message: t("Данные будут скопированы в «{dir}», после чего лаунчер перезапустится. Старая папка останется нетронутой, её можно удалить вручную после проверки.", { dir }),
    confirmText: t("Перенести"),
  });
  if (!ok) return;
  const res = await api.moveData(dir);
  if (res && !res.ok) emit("toast", t(res.error));
}
function setDiscord(e: Event) {
  setMain({ discordRpc: (e.target as HTMLInputElement).checked });
}
function setRpcYield(e: Event) {
  setMain({ rpcYield: (e.target as HTMLInputElement).checked });
}
const ramTotal = ref(16384);
const javaInfo = ref("");
const javaOk = ref(true);
const argsWarn = computed(() => /-Xm[sx]/.test(mainSettings.jvmArgs));

function onMin() {
  if (mainSettings.ramMin > mainSettings.ramMax) mainSettings.ramMax = mainSettings.ramMin;
  saveJava();
}
function onMax() {
  if (mainSettings.ramMax < mainSettings.ramMin) mainSettings.ramMin = mainSettings.ramMax;
  saveJava();
}
const ramWarn = computed(() => mainSettings.ramOverride && mainSettings.ramMax > ramTotal.value - 2048);

function saveJava() {
  setMain({
    javaPath: mainSettings.javaPath,
    ramOverride: mainSettings.ramOverride,
    ramMin: mainSettings.ramMin,
    ramMax: mainSettings.ramMax,
    jvmArgs: mainSettings.jvmArgs,
  });
}
async function chooseJava() {
  const p = await mainApi()?.pickJava();
  if (!p) return;
  mainSettings.javaPath = p;
  saveJava();
  checkJava();
}
function autoJava() {
  mainSettings.javaPath = "";
  javaInfo.value = "";
  saveJava();
}
async function checkJava() {
  if (!mainSettings.javaPath) {
    javaOk.value = true;
    javaInfo.value = t("Автоматический режим: нужная Java подберётся или скачается при запуске");
    return;
  }
  const r = await mainApi()?.checkJava(mainSettings.javaPath);
  if (!r) return;
  javaOk.value = r.ok;
  javaInfo.value = r.text;
}
const activePreset = computed(() => {
  const cur = mainSettings.jvmArgs.trim();
  return JVM_PRESETS.find((p) => p.args === cur)?.id ?? "";
});
function applyPreset(id: string) {
  const p = JVM_PRESETS.find((x) => x.id === id);
  if (!p) return;
  mainSettings.jvmArgs = p.args;
  saveJava();
}

// ---------- Запуск игры и автозапуск ----------
const gameActions: { id: GameStartAction; name: string; hint: string }[] = [
  { id: "keep", name: "Оставить открытым", hint: "Удобно, если открыт чат или голосовой канал" },
  { id: "tray", name: "Свернуть в трей", hint: "Окно прячется, чат и звонки работают. После выхода из игры лаунчер вернётся" },
  { id: "close", name: "Закрыть лаунчер", hint: "Больше всего свободной памяти, но чат и звонки отключатся. После выхода из игры лаунчер сам завершится" },
];
function setGameAction(id: GameStartAction) {
  setMain({ onGameStart: id });
}
function setAutoStart(e: Event) {
  setMain({ autoStart: (e.target as HTMLInputElement).checked });
}
function setAutoConnect(e: Event) {
  setMain({ autoConnect: (e.target as HTMLInputElement).checked });
}
const serverBad = computed(
  () => !!mainSettings.serverAddress.trim() && !isValidServerAddress(mainSettings.serverAddress),
);
const serverMissing = computed(() => mainSettings.autoConnect && !mainSettings.serverAddress.trim());
function saveServer() {
  if (serverBad.value) return;
  setMain({ serverAddress: mainSettings.serverAddress.trim() });
}
// ---------- Оверлей: горячая клавиша ----------
const overlayApi = () => (window as any).overlayApi;
const overlayHotkey = ref("Shift+F3");
const overlayDefault = ref("Shift+F3");
const overlayRecording = ref(false);
const overlayErr = ref("");

const SPECIAL_KEYS: Record<string, string> = {
  Space: "Space", Enter: "Return", Tab: "Tab", Backspace: "Backspace", Delete: "Delete",
  Insert: "Insert", Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown",
  ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right",
  Minus: "-", Equal: "=", Comma: ",", Period: ".", Slash: "/", Backslash: "\\",
  Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Backquote: "`",
};
function keyFromCode(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^F\d{1,2}$/.test(code)) return code;
  if (/^Numpad\d$/.test(code)) return "num" + code.slice(6);
  return SPECIAL_KEYS[code] ?? null;
}
function onOverlayKey(e: KeyboardEvent) {
  e.preventDefault();
  e.stopPropagation();
  if (e.code === "Escape") return stopRecording();
  if (/^(Shift|Control|Alt|Meta)(Left|Right)$/.test(e.code)) return; // ждём обычную клавишу
  const key = keyFromCode(e.code);
  if (!key) return;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  if (e.metaKey) parts.push("Super");
  parts.push(key);
  applyOverlayHotkey(parts.join("+"));
}
function startRecording() {
  overlayErr.value = "";
  overlayRecording.value = true;
  overlayApi()?.suspend(true);
  window.addEventListener("keydown", onOverlayKey, true);
}
function stopRecording() {
  if (!overlayRecording.value) return;
  overlayRecording.value = false;
  window.removeEventListener("keydown", onOverlayKey, true);
  overlayApi()?.suspend(false);
}
async function applyOverlayHotkey(acc: string) {
  window.removeEventListener("keydown", onOverlayKey, true);
  overlayRecording.value = false;
  const res = await overlayApi()?.setHotkey(acc);
  await overlayApi()?.suspend(false);
  if (res?.ok) {
    overlayHotkey.value = res.hotkey;
    overlayErr.value = "";
    emit("toast", t("Клавиша оверлея: {key}", { key: res.hotkey }));
  } else if (res) {
    overlayErr.value = t(res.error);
  }
}
async function resetOverlayHotkey() {
  overlayErr.value = "";
  const res = await overlayApi()?.resetHotkey();
  if (res?.ok) overlayHotkey.value = res.hotkey;
  else if (res) overlayErr.value = t(res.error);
}
onBeforeUnmount(stopRecording);

// цвета темы для оверлея: отправляем при открытии настроек и при каждой смене темы, акцента или скругления
function pushOverlayTheme() {
  const th = THEMES.find((x) => x.id === ui.theme) ?? THEMES[0];
  overlayApi()?.setTheme({ accent: currentAccent.value, bg: th.bg, radius: Number(ui.radius) || 0 });
}
watch([() => ui.theme, () => ui.customAccent, () => ui.radius], pushOverlayTheme, { immediate: true });

const gb = (mb: number) => {
  const v = (mb / 1024).toFixed(2);
  return (v.includes(".") ? v.replace(/\.?0+$/, "") : v) + " " + t("ГБ");
};

onMounted(async () => {
  overlayApi()?.get().then((s: { hotkey: string; default: string }) => {
    overlayHotkey.value = s.hotkey;
    overlayDefault.value = s.default;
  });
  getNicknameStatus().then((d) => (nextChange.value = d));
  try {
    const r = await (window as any).api.systemRam();
    const v = typeof r === "number" ? r : (r?.totalMb ?? r?.total ?? r?.totalMem ?? 0);
    const mb = v > 1e6 ? v / 1048576 : v; // байты → МБ
    if (mb >= 2048) ramTotal.value = Math.floor(mb / 256) * 256;
  } catch {}
});
</script>

<template>
  <div class="settings-page">
    <h1>{{ t("Настройки") }}</h1>
    <section class="settings-card">
      <h2>{{ t("Аккаунт") }}</h2>
      <div class="settings-row">
        <span>{{ t("Никнейм") }}</span>
        <b>{{ nickname }}</b>
      </div>
      <div class="set-block">
        <span class="set-title">{{ t("Сменить никнейм") }}</span>
        <div class="set-inline">
          <input
            v-model="nickInput"
            class="set-input"
            maxlength="16"
            :placeholder="t('Новый ник')"
            spellcheck="false"
            autocomplete="off"
            :disabled="cooldownActive || nickBusy"
            @keydown.enter="submitNick"
          />
          <button class="set-btn" :disabled="!canChange" @click="submitNick">{{ t("Сменить") }}</button>
        </div>
        <small v-if="cooldownActive" class="bad">
          {{ t("Ник можно менять раз в {NICK_COOLDOWN_DAYS} дней. Следующая смена будет доступна {nextChangeText}.", { NICK_COOLDOWN_DAYS, nextChangeText }) }}
        </small>
        <small v-else-if="nickMsg" :class="nickState === 'ok' ? 'ok' : nickState === 'checking' ? 'muted' : 'bad'">{{ nickMsg }}</small>
        <small v-else class="muted">{{ t("3–16 символов: латиница, цифры и _. После смены ник нельзя менять {NICK_COOLDOWN_DAYS} дней.", { NICK_COOLDOWN_DAYS }) }}</small>
      </div>
      <div class="settings-row">
        <span>{{ t("Почта") }}</span>
        <b class="sensitive">{{ email }}</b>
      </div>
      <div class="settings-row">
        <div>
          <span>{{ t("Выйти из аккаунта") }}</span>
          <small>{{ t("Вы вернётесь на экран входа. Прогресс сохранится.") }}</small>
        </div>
        <button class="logout-button" @click="emit('logout')">{{ t("ВЫЙТИ") }}</button>
      </div>
    </section>
    <section class="settings-card">
      <h2>{{ t("Основные") }}</h2>
      <div class="settings-row">
        <div>
          <span>{{ t("Язык интерфейса") }}</span>
          <small>{{ t("Язык меняется сразу, перезапуск не нужен.") }}</small>
        </div>
        <select v-model="ui.lang" class="set-input">
          <option v-for="l in LANGS" :key="l.id" :value="l.id">{{ l.name }}</option>
        </select>
      </div>
      <div class="settings-row">
        <div>
          <span>{{ t("Режим стримера") }}</span>
          <small>{{ t("Скрывает почту, пути и другие важные данные, а в Discord не показывает название сборки.") }}</small>
        </div>
        <label class="sw-toggle"><input v-model="ui.streamer" type="checkbox" /><i></i></label>
      </div>
      <div class="settings-row">
        <div>
          <span>{{ t("Активность в Discord") }}</span>
          <small>{{ t("Показывать в профиле Discord, что вы в лаунчере или играете.") }}</small>
        </div>
        <label class="sw-toggle"
          ><input type="checkbox" :checked="mainSettings.discordRpc" @change="setDiscord" /><i></i
        ></label>
      </div>
      <div class="settings-row">
        <div>
          <span>{{ t("Не перебивать статус сборки") }}</span>
          <small>{{ t("Если в сборке есть мод со своим статусом Discord (например, в GTNH), лаунчер во время игры не показывает свой. Выключите, чтобы статус лаунчера был всегда.") }}</small>
        </div>
        <label class="sw-toggle"
          ><input type="checkbox" :checked="mainSettings.rpcYield" :disabled="!mainSettings.discordRpc" @change="setRpcYield" /><i></i
        ></label>
      </div>
      <div class="settings-row">
        <div>
          <span>{{ t("Автозапуск вместе с Windows") }}</span>
          <small>{{ t("Лаунчер стартует свёрнутым в трей, чтобы вы сразу получали сообщения и приглашения от друзей.") }}</small>
          <small v-if="!mainSettings.autoStartAvailable" class="muted">{{ t("Работает только в установленной версии лаунчера.") }}</small>
        </div>
        <label class="sw-toggle"
          ><input type="checkbox" :checked="mainSettings.autoStart" :disabled="!mainSettings.autoStartAvailable" @change="setAutoStart" /><i></i
        ></label>
      </div>
    </section>

    <section class="settings-card">
      <h2>{{ t("Запуск игры") }}</h2>
      <div class="set-block first">
        <span class="set-title">{{ t("Что делать с лаунчером, когда игра запустилась") }}</span>
        <div class="choice-row">
          <button
            v-for="a in gameActions"
            :key="a.id"
            :class="['choice', { on: mainSettings.onGameStart === a.id }]"
            @click="setGameAction(a.id)"
          >
            <b>{{ t(a.name) }}</b><small>{{ t(a.hint) }}</small>
          </button>
        </div>
      </div>
      <div class="set-block">
        <div class="settings-row">
          <div>
            <span class="set-title">{{ t("Авто-подключение к серверу") }}</span>
            <small class="muted">{{ t("По кнопке «Играть» игра сразу зайдёт на этот сервер, минуя главное меню Minecraft.") }}</small>
          </div>
          <label class="sw-toggle"
            ><input type="checkbox" :checked="mainSettings.autoConnect" @change="setAutoConnect" /><i></i
          ></label>
        </div>
        <div class="set-inline">
          <input
            v-model="mainSettings.serverAddress"
            class="set-input sensitive"
            :placeholder="t('play.example.com или 123.45.67.89:25565')"
            spellcheck="false"
            autocomplete="off"
            @change="saveServer"
            @keydown.enter="saveServer"
          />
        </div>
        <small v-if="serverBad" class="bad">{{ t("Адрес указан неверно. Формат: адрес или адрес:порт (порт 1–65535).") }}</small>
        <small v-else-if="serverMissing" class="bad">{{ t("Введите адрес сервера, иначе игра запустится как обычно.") }}</small>
        <small v-else class="muted">{{ t("Порт необязателен (по умолчанию 25565).") }}</small>
      </div>
    </section>
    <section class="settings-card">
      <h2>{{ t("Оверлей") }}</h2>
      <div class="settings-row">
        <div>
          <span>{{ t("Клавиша открытия оверлея") }}</span>
          <small>{{ t("Работает поверх игры, если Minecraft запущен в окне или в окне без рамки. В полноэкранном режиме оверлей может не отображаться.") }}</small>
          <small v-if="overlayRecording" class="muted">{{ t("Нажмите нужное сочетание клавиш. Esc — отмена.") }}</small>
          <small v-if="overlayErr" class="bad">{{ overlayErr }}</small>
        </div>
        <div class="btn-col">
          <button class="set-btn" :class="{ on: overlayRecording }" @click="overlayRecording ? stopRecording() : startRecording()">
            {{ overlayRecording ? t("Нажмите клавиши…") : overlayHotkey }}
          </button>
          <button class="set-btn" :disabled="overlayHotkey === overlayDefault" @click="resetOverlayHotkey">{{ t("Сбросить") }}</button>
        </div>
      </div>
    </section>

    <section class="settings-card">
      <h2>{{ t("Внешний вид") }}</h2>

      <div class="set-block">
        <span class="set-title">{{ t("Тема") }}</span>
        <div class="theme-grid">
          <button
            v-for="th in THEMES"
            :key="th.id"
            :class="['theme-card', { on: ui.theme === th.id && !ui.customAccent }]"
            @click="pickTheme(th.id)"
          >
            <i :style="{ background: th.bg, borderColor: th.accent }"
              ><b :style="{ background: th.accent }"></b
            ></i>
            {{ t(th.name) }}
          </button>
        </div>
        <div class="set-inline">
          <span>{{ t("Свой акцентный цвет") }}</span>
          <ColorPicker :model-value="currentAccent" @update:model-value="ui.customAccent = $event" />
          <button v-if="ui.customAccent" class="set-btn" @click="ui.customAccent = ''">{{ t("Сбросить") }}</button>
        </div>
      </div>

      <div class="set-block">
        <span class="set-title">{{ t("Стиль боковой панели") }}</span>
        <div class="choice-row">
          <button
            :class="['choice', { on: ui.sidebarStyle === 'normal' }]"
            @click="ui.sidebarStyle = 'normal'"
          >
            <b>{{ t("Обычная") }}</b><small>{{ t("Всегда видна, как сейчас") }}</small>
          </button>
          <button
            :class="['choice', { on: ui.sidebarStyle === 'hover' }]"
            @click="ui.sidebarStyle = 'hover'"
          >
            <b>{{ t("Скрытая") }}</b><small>{{ t("Выезжает значками, когда подводишь курсор к краю") }}</small>
          </button>
        </div>
        <span class="set-title">{{ t("Положение боковой панели") }}</span>
        <div class="seg">
          <button :class="{ on: ui.sidebarPos === 'left' }" @click="ui.sidebarPos = 'left'">{{ t("Слева") }}</button>
          <button :class="{ on: ui.sidebarPos === 'right' }" @click="ui.sidebarPos = 'right'">{{ t("Справа") }}</button>
        </div>
      </div>

      <div class="set-block">
        <span class="set-title">{{ t("Фоновый эффект") }}</span>
        <div class="seg">
          <button v-for="o in bgOptions" :key="o.id" :class="{ on: ui.bgType === o.id }" @click="chooseBg(o.id)">
            {{ t(o.name) }}
          </button>
        </div>
        <template v-if="ui.bgType === 'image' || ui.bgType === 'video'">
          <div class="set-inline">
            <button class="set-btn" @click="pickBgFile(ui.bgType as 'image' | 'video')">
              {{ ui.bgFile ? t("Выбрать другой файл…") : ui.bgType === "image" ? t("Выбрать картинку…") : t("Выбрать видео…") }}
            </button>
            <span v-if="!ui.bgFile" class="muted">{{ t("Файл не выбран") }}</span>
          </div>
          <div v-if="ui.bgFile" class="bg-preview">
            <img v-if="ui.bgType === 'image'" :src="bgUrl(ui.bgFile)" alt="" />
            <video v-else :src="bgUrl(ui.bgFile)" muted loop autoplay playsinline></video>
          </div>
          <div class="set-inline">
            <span>{{ t("Затемнение") }}</span>
            <input v-model.number="ui.bgDim" type="range" min="0" max="90" />
            <b>{{ ui.bgDim }}%</b>
          </div>
        </template>
      </div>

      <div class="set-block">
        <span class="set-title">{{ t("Скругление углов") }}</span>
        <div class="set-inline">
          <input v-model.number="ui.radius" type="range" min="0" max="20" />
          <b>{{ ui.radius }} px</b>
        </div>
      </div>

      <div class="set-block">
        <span class="set-title">{{ t("Шрифт") }}</span>
        <div class="set-inline">
          <select v-model="ui.font" class="set-input">
            <option v-for="f in FONTS" :key="f.id" :value="f.id">{{ t(f.name) }}</option>
            <option v-if="ui.fontFile" value="custom">{{ t("Свой шрифт") }}</option>
          </select>
          <button class="set-btn" @click="pickFontFile">{{ t("Загрузить свой (.ttf, .otf, .woff2)…") }}</button>
        </div>
      </div>

      <div class="settings-row">
        <span>{{ t("Сбросить оформление к стандартному") }}</span>
        <button class="set-btn" @click="resetAppearance">{{ t("Сбросить") }}</button>
      </div>
    </section>
    <section class="settings-card">
      <h2>{{ t("Хранилище") }}</h2>
      <div class="settings-row">
        <div>
          <span>{{ t("Папка данных лаунчера") }}</span>
          <small class="sensitive path">{{ mainSettings.dataDir || "…" }}</small>
          <small>{{ t("Сборки, база и настройки. После выбора новой пустой папки данные скопируются и лаунчер перезапустится.") }}</small>
        </div>
        <div class="btn-col">
          <button class="set-btn" @click="mainApi()?.openData()">{{ t("Открыть") }}</button>
          <button class="set-btn" @click="changeDir">{{ t("Изменить…") }}</button>
        </div>
      </div>
    </section>
    <section class="settings-card">
      <h2>Java</h2>
      <div class="settings-row">
        <div>
          <span>{{ t("Путь к Java") }}</span>
          <small class="path sensitive">{{ mainSettings.javaPath || t("Автоматически (лаунчер подберёт и скачает сам)") }}</small>
          <small v-if="mainSettings.javaPath" class="muted">{{ t("Своя Java используется для всех версий Minecraft. Если версия не подойдёт, игра может не запуститься.") }}</small>
          <small v-if="javaInfo" :class="javaOk ? 'ok' : 'bad'">{{ javaInfo }}</small>
        </div>
        <div class="btn-col">
          <button class="set-btn" @click="chooseJava">{{ t("Выбрать…") }}</button>
          <button class="set-btn" @click="autoJava">{{ t("Авто") }}</button>
          <button class="set-btn" @click="checkJava">{{ t("Проверить") }}</button>
        </div>
      </div>
      <div class="set-block">
        <div class="settings-row">
          <div>
            <span class="set-title">{{ t("Одна память для всех сборок") }}</span>
            <small class="muted">{{ t("Если выключено, используется память, заданная в каждой сборке отдельно.") }}</small>
          </div>
          <label class="sw-toggle"
            ><input v-model="mainSettings.ramOverride" type="checkbox" @change="saveJava" /><i></i
          ></label>
        </div>
        <div class="set-inline">
          <span>{{ t("Минимум") }}</span>
          <input v-model.number="mainSettings.ramMin" :disabled="!mainSettings.ramOverride" type="range" min="256" :max="ramTotal" step="256" @change="onMin" />
          <b>{{ gb(mainSettings.ramMin) }}</b>
        </div>
        <div class="set-inline">
          <span>{{ t("Максимум") }}</span>
          <input v-model.number="mainSettings.ramMax" :disabled="!mainSettings.ramOverride" type="range" min="512" :max="ramTotal" step="256" @change="onMax" />
          <b>{{ gb(mainSettings.ramMax) }}</b>
        </div>
        <small v-if="ramWarn" class="bad">{{ t("Максимум близок к объёму всей памяти компьютера, игра и система могут начать тормозить.") }}</small>
      </div>
      <div class="set-block">
        <span class="set-title">{{ t("Аргументы JVM") }}</span>
        <textarea
          v-model="mainSettings.jvmArgs"
          class="set-input args"
          rows="3"
          spellcheck="false"
          :placeholder="t('Например: -XX:+UseG1GC')"
          @change="saveJava"
        ></textarea>
        <small v-if="argsWarn" class="bad">{{ t("Не указывай -Xmx и -Xms здесь, память задаётся ползунками выше.") }}</small>
        <span class="set-title">{{ t("Быстрые пресеты") }}</span>
        <div class="choice-row">
          <button
            v-for="p in JVM_PRESETS"
            :key="p.id"
            :class="['choice', { on: activePreset === p.id }]"
            @click="applyPreset(p.id)"
          >
            <b>{{ t(p.name) }}</b><small>{{ t(p.hint) }}</small>
          </button>
        </div>
        <small class="muted">{{ t("Пресет подставляется в поле выше, его можно доработать вручную. Память задаётся ползунками.") }}</small>
      </div>
    </section>

    <section class="settings-card">
      <h2>{{ t("Сброс") }}</h2>
      <div class="settings-row">
        <div>
          <span>{{ t("Сбросить все настройки") }}</span>
          <small>{{ t("Вернёт оформление, Discord, автозапуск, запуск игры, Java, память и аргументы JVM к значениям по умолчанию.") }}</small>
        </div>
        <button class="logout-button" @click="resetEverything">{{ t("СБРОСИТЬ") }}</button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.settings-page {
  padding-bottom: 130px;
}
.muted {
  opacity: 0.6;
}
.ok {
  color: #6fd36f;
}
.bad {
  color: #ff7a6b;
}
.path {
  display: block;
  word-break: break-all;
}
.set-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 0;
  border-top: 1px solid var(--line, #3a2a22);
}
.set-title {
  font-weight: 700;
}
.set-inline {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.set-inline input[type="range"] {
  flex: 1;
  min-width: 160px;
  accent-color: var(--accent, #ef762d);
}
.btn-col {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.set-btn,
.set-input,
.seg button,
.choice,
.theme-card {
  font: inherit;
  color: inherit;
  background: var(--panel, #1a1113);
  border: 1px solid var(--line, #3a2a22);
  padding: 8px 14px;
  cursor: pointer;
}
.set-btn:hover,
.seg button:hover,
.choice:hover,
.theme-card:hover {
  border-color: var(--accent, #ef762d);
}
.set-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.set-btn:disabled:hover {
  border-color: var(--line, #3a2a22);
}
.set-input {
  cursor: auto;
  min-width: 180px;
}
.args {
  width: 100%;
  font-family: Consolas, monospace;
  resize: vertical;
}
.seg {
  display: inline-flex;
  flex-wrap: wrap;
}
.seg button.on,
.choice.on,
.theme-card.on {
  border-color: var(--accent, #ef762d);
  box-shadow: inset 0 0 0 1px var(--accent, #ef762d);
}
.choice-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 10px;
}
.choice {
  display: flex;
  flex-direction: column;
  gap: 4px;
  text-align: left;
}
.choice small {
  opacity: 0.65;
}
.theme-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  gap: 10px;
}
.theme-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: center;
}
.theme-card i {
  display: block;
  position: relative;
  width: 100%;
  height: 40px;
  border: 2px solid;
}
.theme-card i b {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 8px;
  height: 8px;
}
.bg-preview {
  width: 100%;
  max-width: 320px;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border: 1px solid var(--line, #3a2a22);
}
.bg-preview img,
.bg-preview video {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.sw-toggle {
  position: relative;
  display: inline-block;
  width: 44px;
  height: 24px;
  flex: none;
  cursor: pointer;
}
.sw-toggle input {
  position: absolute;
  opacity: 0;
  inset: 0;
  cursor: pointer;
}
.sw-toggle i {
  position: absolute;
  inset: 0;
  background: var(--panel, #1a1113);
  border: 1px solid var(--line, #3a2a22);
  transition: background 0.15s;
  pointer-events: none;
}
.sw-toggle i::after {
  content: "";
  position: absolute;
  top: 3px;
  left: 3px;
  width: 16px;
  height: 16px;
  background: #aaa;
  transition: transform 0.15s, background 0.15s;
}
.sw-toggle input:checked + i {
  border-color: var(--accent, #ef762d);
}
.sw-toggle input:checked + i::after {
  transform: translateX(20px);
  background: var(--accent, #ef762d);
}
</style>