<script setup lang="ts">
import logoUrl from "./assets/logo.png";
import { t } from "./lib/i18n";
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";
import AuthScreen from "./components/AuthScreen.vue";
import GameInviteToasts from "./components/GameInviteToasts.vue";
import UpdateBanner from "./components/UpdateBanner.vue";
import { gameInvites, isCoopLoader, isCoopSupported } from "./lib/gameInvites";
import { makePackHooks } from "./lib/coopPacks";
import { coopTunnel } from "./lib/coopTunnel";
// Страницы, которых нет на первом экране, подгружаются при первом открытии: старт быстрее, лаунчер меньше держит в памяти
const ModpackModal = defineAsyncComponent(() => import("./components/ModpackModal.vue"));
import ConfirmDialog from "./components/ConfirmDialog.vue";
const ProfilePage = defineAsyncComponent(() => import("./components/ProfilePage.vue"));
const LibraryPage = defineAsyncComponent(() => import("./components/LibraryPage.vue"));
const FriendsPage = defineAsyncComponent(() => import("./components/FriendsPage.vue"));
import HomePage from "./components/HomePage.vue";
import { friends } from "./lib/friends";
import { calls } from "./lib/calls";
import CallOverlay from "./components/CallOverlay.vue";
import PlayerProfileModal from "./components/PlayerProfileModal.vue";
import GroupCreateModal from "./components/GroupCreateModal.vue";
import { groupChats } from "./lib/groupChats";
import { ACTIVITIES, status, type Activity } from "./lib/status";
const SettingsPage = defineAsyncComponent(() => import("./components/SettingsPage.vue"));
const SkinsPage = defineAsyncComponent(() => import("./components/SkinsPage.vue"));
const ProfileEditPage = defineAsyncComponent(() => import("./components/ProfileEditPage.vue"));
const BadgesPage = defineAsyncComponent(() => import("./components/BadgesPage.vue"));
const SupportPage = defineAsyncComponent(() => import("./components/SupportPage.vue"));
import { support } from "./lib/support";
import WelcomeWizard from "./components/WelcomeWizard.vue";

// мастер первого запуска: один раз, до входа в аккаунт
const WELCOME_KEY = "nexus.welcome.v1";
function welcomeSeen(): boolean {
  try { return localStorage.getItem(WELCOME_KEY) === "1"; } catch { return true; }
}
const showWelcome = ref(!welcomeSeen());
function finishWelcome() {
  showWelcome.value = false;
  try { localStorage.setItem(WELCOME_KEY, "1"); } catch { /* без хранилища покажем мастер при следующем запуске */ }
}
import { badges } from "./lib/badges";
import UserAvatar from "./components/UserAvatar.vue";
import StyledName from "./components/StyledName.vue";
import { styleOf, syncSkin3d } from "./lib/profileStyle";
import { profileEditor, resetStyleCache } from "./lib/profileStyle";
import SkinHead from "./components/SkinHead.vue";
import { ensureDefaultSkin, skin } from "./lib/skin";
import { moveSkinFiles, syncLoaderConfig } from "./lib/skinSync";
import { scheduleAvatarUpload } from "./lib/avatar";
import { ui, mainSettings, loadMain, bgUrl } from "./lib/settings";
import "./styles/appearance.css";
import { tierFor } from "./lib/levels";
import { resetSync, syncMyStats } from "./lib/publicProfile";
import OfflineOverlay from "./components/OfflineOverlay.vue";
import { friendlyError } from "./lib/network";
import {
  ChevronDown,
  Home,
  LibraryBig,
  Palette,
  LifeBuoy,
  MessageCircle,
  Settings2,
  Shirt,
  Trophy,
  UserRound,
  UsersRound,
} from "@lucide/vue";
import "./styles/premium.css";

const activeTab = ref("Главная");
const activity = status.activity;
const activityOpen = ref(false);
const sidebarCollapsed = ref(false);
// скрытая боковая панель: выезжает, когда курсор у края
const sidebarPeek = ref(false);
let peekTimer: ReturnType<typeof setTimeout> | undefined;
function peekOpen() {
  clearTimeout(peekTimer);
  sidebarPeek.value = true;
}
function peekClose() {
  clearTimeout(peekTimer);
  peekTimer = setTimeout(() => (sidebarPeek.value = false), 250);
}
const customBg = computed(
  () => (ui.bgType === "image" || ui.bgType === "video") && !!ui.bgFile,
);
const sortOpen = ref(false);
const showSupport = ref(false);
const unread = friends.unreadTotal; // непрочитанные сообщения, показываем значком
const downloadName = ref("Avaloria");
const downloadProgress = ref(12);
function chooseActivity(value: Activity) {
  status.choose(value);
  activityOpen.value = false;
}
function windowAction(action: "minimize" | "maximize" | "close") {
  const api = (window as any).electronAPI;
  api?.[action]?.();
}
const EDITOR_TAB = "Редактор профиля";
// пока в редакторе есть несохранённые правки, из него нельзя уйти
function leaveBlocked(next: string): boolean {
  const inEditor = activeTab.value === EDITOR_TAB && !showSupport.value;
  if (inEditor && next !== EDITOR_TAB && profileEditor.dirty.value) {
    showToast(t("Вы забыли сохранить изменения профиля. Нажмите «Сохранить» или «Отменить изменения»."));
    profileEditor.nudge.value++;
    return true;
  }
  return false;
}
function openSupport() {
  if (leaveBlocked("Поддержка")) return;
  showSupport.value = true;
}
function go(tab: string): boolean {
  if (leaveBlocked(tab)) return false;
  activeTab.value = tab;
  sidebarPeek.value = false;
  showSupport.value = false;
  activityOpen.value = false;
  sortOpen.value = false;
  return true;
}
// ---------- Профиль, уровень, квесты ----------
const current = ref<Profile | null>(null);
const quests = ref<Quest[]>([]);

// та же формула, что xpForLevel в electron/db.ts
const xpNext = computed(() =>
  current.value ? Math.floor(100 * Math.pow(current.value.level, 1.5)) : 100,
);
const xpPercent = computed(() =>
  current.value ? Math.min(100, (current.value.xp / xpNext.value) * 100) : 0,
);
const playHours = computed(() =>
  current.value ? (current.value.playtime_sec / 3600).toFixed(1) : "0",
);

async function completeQuest(questId: number) {
  if (!current.value) return;
  const res = await window.api.completeQuest(current.value.id, questId);
  if (res) {
    current.value.level = res.level;
    current.value.xp = res.xp;
    quests.value = await window.api.todayQuests(current.value.id);
  }
}

// ---------- Сборки пользователя ----------
const modpacks = ref<Modpack[]>([]);
const modpackModal = ref(false);
const editingModpack = ref<Modpack | null>(null);
const activePackId = ref<number | null>(null);
const toast = ref("");
let toastTimer: ReturnType<typeof setTimeout> | undefined;

const currentModpack = computed(
  () =>
    modpacks.value.find((m) => m.id === activePackId.value) ??
    modpacks.value[0] ??
    null,
);

function showToast(text: string) {
  toast.value = friendlyError(text);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.value = ""), 4000);
}
async function loadModpacks() {
  if (!current.value) return;
  modpacks.value = await window.api.listModpacks(current.value.id);
}
function openCreateModpack() {
  editingModpack.value = null;
  modpackModal.value = true;
}
function openEditModpack(m: Modpack) {
  editingModpack.value = m;
  modpackModal.value = true;
}
async function onModpackSaved(m: Modpack) {
  modpackModal.value = false;
  await loadModpacks();
  activePackId.value = m.id;
  showToast(t("Сборка «{name}» сохранена", { name: m.name }));
}
async function onCatalogInstalled(m: Modpack, skipped: number) {
  await loadModpacks();
  activePackId.value = m.id;
  showToast(
    skipped
      ? t("Сборка «{name}» добавлена в «Мои сборки». Не удалось скачать файлов: {skipped}", { name: m.name, skipped })
      : t("Сборка «{name}» добавлена в «Мои сборки»", { name: m.name }),
  );
}
type ConfirmOpts = { title: string; message: string; confirmText?: string; danger?: boolean };
const confirmState = ref<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null);
function askConfirm(opts: ConfirmOpts) {
  return new Promise<boolean>((resolve) => {
    confirmState.value = { ...opts, resolve };
  });
}
function answerConfirm(v: boolean) {
  confirmState.value?.resolve(v);
  confirmState.value = null;
}
async function deletePack(m: Modpack) {
  const ok = await askConfirm({
    title: t("Удалить сборку?"),
    message: t("Сборка «{name}» будет удалена. Это нельзя отменить.", { name: m.name }),
    confirmText: t("Удалить"),
    danger: true,
  });
  if (!ok) return;
  await window.api.deleteModpack(m.id);
  if (activePackId.value === m.id) activePackId.value = null;
  await loadModpacks();
  showToast(t("Сборка «{name}» удалена", { name: m.name }));
}
async function toggleFavorite(m: Modpack) {
  const next = !m.favorite;
  await window.api.setModpackFavorite(m.id, next);
  m.favorite = next ? 1 : 0;
}
// ---------- Запуск игры ----------
type GameStatus = {
  packId: number;
  state: "installing" | "launching" | "running" | "stopped" | "error";
  message: string;
  progress: number;
};
const game = ref<GameStatus | null>(null);
const gameBusy = computed(
  () =>
    !!game.value &&
    ["installing", "launching", "running"].includes(game.value.state),
);
let offGameStatus: (() => void) | undefined;
let offCoopState: (() => void) | undefined;

async function playModpack(
  m: Modpack,
  join?: { host: string; port: number },
  coop = true,
): Promise<{ ok: boolean; error?: string }> {
  activePackId.value = m.id;
  if (gameBusy.value) {
    showToast(t("Игра уже запущена"));
    return { ok: false, error: t("Игра уже запущена") };
  }
  downloadName.value = m.name;
  downloadProgress.value = 0;
  // coop: false — без помощника совместной игры (выключатель nexusCoopOff или запуск как гость)
  const coopOff = !coop || localStorage.getItem("nexusCoopOff") === "1";
  const opts = { ...(join ? { join } : {}), ...(coopOff ? { coop: false } : {}) };
  const res = await (window.api as any).playModpack(m.id, opts);
  if (!res.ok) showToast(res.error);
  return res;
}

// ---------- Совместная игра ----------
// Хост: при запуске игры открывается сессия (друзья видят «играет»). Гость: ставит сборку друга и запускает её.
let coopGuestLaunch = false;

gameInvites.setHooks(
  makePackHooks({
    profileId: () => current.value?.id ?? null,
    reloadPacks: loadModpacks,
    progress: showToast,
    play: async (id, join) => {
      const m = modpacks.value.find((x) => x.id === id);
      if (!m) return { ok: false, error: t("Сборка не найдена") };
      coopGuestLaunch = true; // эту игру запускаем как гость, своей сессии не открываем
      const res = await playModpack(m, join, false);
      if (!res.ok) coopGuestLaunch = false;
      return res;
    },
  }),
);

// Помощник в игре открыл мир (или закрыл). Сообщение может прийти раньше, чем создана сессия: запоминаем.
let coopLast: { open: boolean; players: number } | null = null;

async function applyCoopState() {
  if (!coopLast || !gameInvites.mine.value) return;
  if (coopLast.open) await gameInvites.markReady(coopLast.players);
  else await gameInvites.markNotReady();
}

function onCoopState(s: { open: boolean; players: number }) {
  if (coopGuestLaunch) return;
  coopLast = { open: !!s.open, players: Number(s.players) || 1 };
  void applyCoopState();
}

async function startCoop(packId: number) {
  if (coopGuestLaunch) return;
  coopLast = null;
  // выключатель для проверки: localStorage.setItem("nexusCoopOff", "1") отключает совместную игру целиком
  if (localStorage.getItem("nexusCoopOff") === "1") return;
  const pack = modpacks.value.find((m) => m.id === packId);
  if (!pack || !isCoopSupported(pack.mc_version) || !isCoopLoader(pack.loader)) return;
  // для этой версии нет помощника: сессию не открываем (кроме теста с nexusCoopDev)
  const helper = await (window.api as any).coopSupported?.(pack.mc_version, pack.loader);
  gameInvites.noHelper.value = !helper && localStorage.getItem("nexusCoopDev") !== "1";
  if (gameInvites.noHelper.value) return;
  const code = await (window.api as any).shareEnsureCode(packId);
  if (!code?.ok) return;
  const r = await gameInvites.startSession({
    packId,
    shareCode: code.data,
    packName: pack.name,
    mcVersion: pack.mc_version,
    loader: pack.loader,
  });
  if (!r.ok) {
    console.error("COOP SESSION FAILED:", r.error);
    return;
  }
  // Помощник мог открыть мир, пока создавалась сессия
  await applyCoopState();
  // Для сборок без помощника (тест): в консоли localStorage.setItem("nexusCoopDev", "1")
  if (localStorage.getItem("nexusCoopDev") === "1") await gameInvites.markReady();
}

async function stopGame() {
  await (window as any).api.stopGame();
}

async function openPackFolder(m: Modpack) {
  const res = await (window as any).api.openPackFolder(m.id);
  if (res && !res.ok) showToast(t("Не удалось открыть папку: {error}", { error: res.error }));
}

async function onGameStatus(s: GameStatus) {
  game.value = s;
  downloadProgress.value = s.progress;
  if (s.state === "running") void startCoop(s.packId);
  else if (s.state === "stopped" || s.state === "error") {
    coopGuestLaunch = false;
    coopLast = null;
    gameInvites.noHelper.value = false;
    coopTunnel.closeAll();
    void gameInvites.endSession();
  }
  if (s.state === "error") showToast(s.message);
  if (s.state === "running" || s.state === "stopped") {
    // обновляем порядок «недавно запускали» и время в игре
    if (session.value && current.value) {
      current.value = await window.api.ensureProfile(
        session.value.user.id,
        current.value.nickname,
      );
    }
    await loadModpacks();
  }
}

// ---------- Аккаунт ----------
const session = ref<Session | null>(null);
// UUID аккаунта Minecraft, если вход через Microsoft
const mcUuid = computed(() => session.value?.user?.user_metadata?.minecraft_uuid as string | undefined);
// после входа выбираем скин игрока (Microsoft или Steve) и подтягиваем плащи аккаунта Microsoft
watch(
  () => [session.value?.user?.id, current.value?.id] as const,
  ([sid, pid]) => {
    if (sid && pid) void ensureDefaultSkin(mcUuid.value, pid);
  },
  { immediate: true },
);
// аватар = голова скина: выкладываем её, чтобы видели друзья и другие игроки
watch(
  () => [session.value?.user?.id, skin.dataUrl] as const,
  ([id, url]) => {
    if (id && url) scheduleAvatarUpload(id, url);
  },
  { immediate: true },
);
// 3D-аватар: если выбран этот режим, при смене скина обновляем его и для друзей
let skin3dTimer: ReturnType<typeof setTimeout> | undefined;
watch(
  () => [session.value?.user?.id, skin.dataUrl, skin.model] as const,
  ([id]) => {
    clearTimeout(skin3dTimer);
    if (id) skin3dTimer = setTimeout(() => void syncSkin3d(id), 2000);
  },
  { immediate: true },
);
// адрес хранилища скинов и показ скинов в игре: нужны основному процессу при запуске сборок
watch(() => [session.value?.user?.id, skin.publish], () => void syncLoaderConfig(), { immediate: true });
const ready = ref(false);

async function applySession(s: Session | null) {
  session.value = s;
  if (!s) {
    calls.stop();
    friends.stop();
    support.stop();
    resetSync();
    resetStyleCache();
    profileEditor.dirty.value = false;
    current.value = null;
    quests.value = [];
    modpacks.value = [];
    activePackId.value = null;
    return;
  }
  if (showWelcome.value) finishWelcome(); // уже вошёл (обновление лаунчера): мастер не нужен
  friends.start(s.user.id);
  support.start(s.user.id);
  syncPresence();
  let nick = s.user.user_metadata?.nickname as string | undefined;
  const { data } = await supabase
    .from("profiles")
    .select("nickname")
    .eq("id", s.user.id)
    .maybeSingle();
  if (data?.nickname) nick = data.nickname;
  calls.start(s.user.id, nick ?? "Player");

  current.value = await window.api.ensureProfile(s.user.id, nick ?? "Player");
  // вошли через Microsoft: привязываем лицензию Minecraft к профилю, игра будет с настоящим ником
  const mcUuid = s.user.user_metadata?.minecraft_uuid as string | undefined;
  if (mcUuid) await (window as any).api.msLink(current.value.id, mcUuid);
  quests.value = await window.api.todayQuests(current.value.id);
  await loadModpacks();
}

async function onNicknameChanged(nick: string) {
  if (!session.value) return;
  const old = current.value?.nickname;
  current.value = await window.api.ensureProfile(session.value.user.id, nick);
  if (old) void moveSkinFiles(old, nick); // скин и плащ в игре переезжают на новый ник
}

async function logout() {
  calls.stop();
  support.stop();
  friends.stop(); // пока ещё есть вход: помечаем себя «не в сети»
  await supabase.auth.signOut();
  activeTab.value = "Главная";
}

// ---------- Статус для друзей: «в сети» / «играет» ----------
// имя запущенной сейчас сборки: для виджета «Любимый модпак» в профиле
const runningPack = computed(() =>
  game.value?.state === "running" ? (modpacks.value.find((m) => m.id === game.value!.packId)?.name ?? null) : null,
);
function syncPresence() {
  const a = activity.value;
  const state =
    a === "Неактивен" ? "away" : a === "Не беспокоить" ? "busy" : a === "Невидимый" ? "invisible" : "online";
  const running =
    game.value?.state === "running"
      ? (modpacks.value.find((m) => m.id === game.value!.packId)?.name ?? null)
      : null;
  friends.setPresence(state, running);
}
watch([activity, game, modpacks], syncPresence);

// ---------- Discord: статус «в лаунчере» / «играет» ----------
let runningSince: number | null = null;
watch(
  () => game.value?.state,
  (st) => {
    runningSince = st === "running" ? Date.now() : null;
  },
);
const APP_VERSION = "0.1.0";
const LOADER_NAMES: Record<string, string> = {
  fabric: "Fabric",
  forge: "Forge",
  neoforge: "NeoForge",
  quilt: "Quilt",
  vanilla: "Vanilla",
};
// игра по сети с друзьями через Axion: заполнится, когда появится быстрый вход к друзьям
const multiplayer = ref<{ players: number; max: number } | null>(null);

let modsCache: { id: number; n: number | null; rpc: boolean } | null = null;
// мод, который сам рисует Discord-статус (например, DiscordRPC в GTNH): тогда лаунчер молчит и не перебивает его
const OWN_RPC_RE = /discord|rich[-_ ]?presence|(^|[-_ .])rpc([-_ .]|$)/i;
async function scanMods(packId: number): Promise<{ n: number | null; rpc: boolean }> {
  const api = (window as any).api;
  for (const type of ["mods", "mod"]) {
    try {
      const list = await api.contentList(packId, type);
      if (Array.isArray(list) && list.length) {
        const on = list.filter((x: any) => x?.enabled !== false);
        const rpc = on.some((x: any) => OWN_RPC_RE.test(`${x?.name ?? ""} ${x?.title ?? ""}`));
        return { n: on.length, rpc };
      }
    } catch {}
  }
  return { n: null, rpc: false };
}

async function syncDiscord() {
  const api = (window as any).settingsApi;
  if (!api) return;
  if (!session.value || activity.value === "Невидимый") {
    api.discordPresence(null);
    return;
  }
  const g = game.value;
  const pack = g?.state === "running" ? modpacks.value.find((m) => m.id === g.packId) : undefined;

  if (g?.state === "running" && pack) {
    const loaderId = pack.loader.toLowerCase();
    const loader = LOADER_NAMES[loaderId] ?? loaderId;
    const ver = pack.mc_version;
    const build = [loader, ver].filter(Boolean).join(" ");
    if (modsCache?.id !== pack.id) modsCache = { id: pack.id, ...(await scanMods(pack.id)) };
    if (game.value?.state !== "running") return; // за время ожидания игра закрылась
    if (modsCache.rpc && mainSettings.rpcYield) {
      // у сборки есть свой RPC: убираем статус лаунчера, чтобы он не перебивал статус мода
      api.discordPresence(null);
      return;
    }
    const mods = modsCache.n ? t("Модов: {n}", { n: modsCache.n }) : "";
    const smallImage = ["fabric", "forge", "neoforge", "quilt"].includes(loaderId)
      ? `icon_${loaderId}`
      : undefined;
    const startedAt = runningSince ?? Date.now();

    if (ui.streamer) {
      api.discordPresence({ details: t("Играет в Minecraft"), startedAt, largeImage: "axion_logo", largeText: "Axion Launcher" });
    } else if (multiplayer.value) {
      api.discordPresence({
        details: t("Исследует мир с друзьями 🎮"),
        state: t("Сборка: {name} ({players}/{max})", { name: pack.name, players: multiplayer.value.players, max: multiplayer.value.max }),
        startedAt,
        largeImage: "axion_logo",
        largeText: "Axion Launcher",
        smallImage,
        smallText: build || undefined,
      });
    } else {
      api.discordPresence({
        details: t("Играет в сборку: {name}", { name: pack.name }),
        state: [build, mods].filter(Boolean).join(" • ") || undefined,
        startedAt,
        largeImage: "axion_logo",
        largeText: "Axion — Modern Minecraft Platform",
        smallImage,
        smallText: build || undefined,
      });
    }
    return;
  }

  // в лаунчере
  const lvl = current.value?.level;
  const frame = lvl != null ? tierFor(lvl).name : "";
  api.discordPresence({
    details: t("Выбирает сборку..."),
    state: ui.streamer || lvl == null ? undefined : t("Уровень {lvl}", { lvl }) + (frame ? ` • ${t(frame)}` : ""),
    largeImage: "axion_logo",
    largeText: `Axion Launcher v${APP_VERSION}`,
    smallImage: "icon_idle",
    smallText: t(activity.value),
  });
}
watch(
  [
    activity,
    session,
    () => game.value?.state,
    () => game.value?.packId,
    () => ui.streamer,
    () => mainSettings.rpcYield,
    () => current.value?.level,
    multiplayer,
  ],
  syncDiscord,
);
watch(
  game,
  (g) => {
    status.idleBlocked.value = !!g && ["installing", "launching", "running"].includes(g.state);
  },
  { immediate: true },
);

// уведомления от звонков (мут от админа, отказ, нет микрофона и т.д.)
watch(calls.notice, (n) => {
  if (n) showToast(n.text);
});

// ---------- Публичный профиль: открыть чат и отправить статистику ----------
async function openChatWith(id: string) {
  if (!go("Друзья")) return;
  await friends.open(id);
}

// «Закрепить сверху чата»: открываем чат, в котором идёт звонок
async function onDockCall() {
  if (!go("Друзья")) return;
  const c = calls.current.value;
  if (!c) return;
  if (c.kind === "group" && c.groupId != null) {
    await groupChats.open(c.groupId);
  } else {
    const me = session.value?.user.id;
    const other = c.roomId.slice(2).split("_").find((x) => x !== me);
    if (other) await friends.open(other);
  }
}

async function onGroupCreated(id: number) {
  if (!go("Друзья")) return;
  await groupChats.open(id);
}

watch(
  [current, modpacks],
  () => {
    if (current.value) syncMyStats(current.value, modpacks.value);
  },
  { deep: true },
);

let offBadges: (() => void) | null = null;

onBeforeUnmount(() => {
  offGameStatus?.();
  offCoopState?.();
  offBadges?.();
  status.stopIdleWatch();
});

onMounted(async () => {
  status.startIdleWatch();
  loadMain();
  offGameStatus = window.api.onGameStatus(onGameStatus);
  offCoopState = (window.api as any).onCoopState?.(onCoopState);
  offBadges = badges.onUnlocked(async () => {
    if (!current.value || !session.value) return;
    current.value = await window.api.ensureProfile(session.value.user.id, current.value.nickname);
  });
  try {
    const { data } = await supabase.auth.getSession();
    await applySession(data.session);
  } catch (err) {
    console.error("INIT FAILED:", err);
  } finally {
    ready.value = true;
  }

  supabase.auth.onAuthStateChange((event, s) => {
    // setTimeout, чтобы не вызывать supabase прямо внутри колбэка
    if (event === "SIGNED_OUT") {
      setTimeout(() => applySession(null), 0);
    } else if (event === "SIGNED_IN" && s?.user.id !== session.value?.user.id) {
      setTimeout(() => applySession(s).catch((e) => console.error(e)), 0);
    }
  });
});
</script>

<template>
  <div v-if="!ready" style="position: fixed; inset: 0; background: var(--bg)"></div>
  <WelcomeWizard v-else-if="!session && showWelcome" @done="finishWelcome" />
  <AuthScreen v-else-if="!session" />
  <main
    v-else
    class="launcher-shell"
    :class="[
      { collapsed: sidebarCollapsed, peek: sidebarPeek, 'has-bg': customBg },
      `bg-${ui.bgType}`,
      `sb-${ui.sidebarPos}`,
      `sbs-${ui.sidebarStyle}`,
    ]"
  >
    <div v-if="ui.bgType === 'particles'" class="xp-particles" aria-hidden="true">
      <i v-for="n in 18" :key="n" :class="`xp-particle p${n}`">✦</i>
    </div>
    <div v-else-if="customBg" class="app-bg" aria-hidden="true">
      <img v-if="ui.bgType === 'image'" :src="bgUrl(ui.bgFile)" alt="" />
      <video v-else :src="bgUrl(ui.bgFile)" autoplay loop muted playsinline></video>
      <div class="app-bg-dim" :style="{ opacity: ui.bgDim / 100 }"></div>
    </div>
    <header class="window-bar">
      <div class="window-brand">
        <img class="brand-logo" :src="logoUrl" alt="Axion" draggable="false" />
        <div>
          <strong>AXION</strong
          ><span>MINECRAFT LAUNCHER <em>v0.1.0</em></span>
        </div>
      </div>
      <div class="window-actions">
        <button class="top-chat" :title="t('Сообщения')" @click="go('Друзья')">
          <MessageCircle :size="16" :stroke-width="2.2" />
          <b v-if="unread" class="chat-badge">{{ unread > 9 ? "9+" : unread }}</b>
        </button>
        <div class="activity-wrap">
          <button class="activity-button" @click="activityOpen = !activityOpen">
            <i
              :class="[
                'presence-dot',
                activity === 'Не беспокоить'
                  ? 'danger'
                  : activity === 'Неактивен'
                    ? 'idle'
                    : activity === 'Невидимый'
                      ? 'hidden'
                      : '',
              ]"
            ></i
            >{{ t(activity) }} <ChevronDown :size="15" />
          </button>
          <Transition name="pop"><div v-if="activityOpen" class="activity-menu">
            <button
              v-for="item in ACTIVITIES"
              :key="item"
              @click="chooseActivity(item)"
            >
              <i
                :class="[
                  'presence-dot',
                  item === 'Не беспокоить'
                    ? 'danger'
                    : item === 'Неактивен'
                      ? 'idle'
                      : item === 'Невидимый'
                        ? 'hidden'
                        : '',
                ]"
              ></i
              >{{ t(item) }}
            </button>
          </div></Transition>
        </div>
        <button class="window-control" @click="windowAction('minimize')">
          —</button
        ><button class="window-control" @click="windowAction('maximize')">
          □</button
        ><button class="window-control close" @click="windowAction('close')">
          ×
        </button>
      </div>
    </header>
    <div class="launcher-body">
      <div
        v-if="ui.sidebarStyle === 'hover'"
        class="sidebar-hotzone"
        @mouseenter="peekOpen"
        @mouseleave="peekClose"
      ></div>
      <aside class="side-menu" @mouseenter="peekOpen" @mouseleave="peekClose">
        <button
          class="collapse-button"
          @click="sidebarCollapsed = !sidebarCollapsed"
        >
          ≡ <span>{{ t("СВЕРНУТЬ") }}</span>
        </button>
        <nav>
          <span class="menu-label">{{ t("РАЗДЕЛЫ") }}</span
          ><button
            v-for="item in [
              { label: 'Главная', icon: Home },
              { label: 'Мои сборки', icon: LibraryBig },
              { label: 'Игровой профиль', icon: UserRound },
              { label: 'Достижения', icon: Trophy },
              { label: 'Редактор профиля', icon: Palette },
              { label: 'Скины', icon: Shirt },
              { label: 'Друзья', icon: UsersRound },
            ]"
            :key="item.label"
            :class="['side-link', { active: activeTab === item.label }]"
            @click="go(item.label)"
          >
            <span class="pixel-icon"
              ><component :is="item.icon" :size="19" /></span
            ><span class="link-text">{{ t(item.label) }}</span
            ><b v-if="item.label === 'Друзья' && unread" class="side-badge">{{
              unread
            }}</b>
          </button>
        </nav>
        <div class="side-bottom">
          <button
            class="side-link"
            :class="{ active: showSupport }"
            @click="openSupport"
          >
            <span class="pixel-icon"><LifeBuoy :size="19" /></span
            ><span class="link-text">{{ t("Поддержка") }}</span
            ><b v-if="support.unread.value" class="side-badge">{{ support.unread.value }}</b></button
          ><button
            class="side-link"
            :class="{ active: activeTab === 'Настройки' && !showSupport }"
            @click="go('Настройки')"
          >
            <span class="pixel-icon"><Settings2 :size="19" /></span
            ><span class="link-text">{{ t("Настройки") }}</span></button
          ><button class="user-mini" @click="go('Игровой профиль')">
            <div class="steve-head">
              <UserAvatar
                v-if="styleOf(session?.user.id).avatar_url"
                :user-id="session?.user.id"
                :name="current?.nickname"
              />
              <SkinHead v-else-if="skin.dataUrl" :src="skin.dataUrl" />
              <template v-else>{{ current?.nickname?.[0]?.toUpperCase() ?? "P" }}</template>
            </div>
            <div class="user-text">
              <strong><StyledName :user-id="session?.user.id" :name="current?.nickname ?? '...'" still /></strong
              ><span>{{ t("Уровень {v}", { v: current?.level ?? 0 }) }}</span>
            </div>
            <b class="user-arrow">›</b>
          </button>
        </div>
      </aside>
      <section class="workspace">
        <Transition name="page">
        <HomePage
          v-show="!showSupport && activeTab === 'Главная'"
          :profile-id="current?.id ?? null"
          @installed="onCatalogInstalled"
          @toast="showToast"
        />
        </Transition>
        <Transition name="page">
        <LibraryPage
          v-if="!showSupport && activeTab === 'Мои сборки'"
              :modpacks="modpacks"
              :selected-id="currentModpack?.id ?? null"
              :game="game"
              @select="activePackId = $event"
              @play="playModpack"
              @stop="stopGame"
              @create="openCreateModpack"
              @edit="openEditModpack"
              @favorite="toggleFavorite"
              @delete="deletePack"
              @open-folder="openPackFolder"
            />
        <ProfilePage
          v-else-if="!showSupport && activeTab === 'Игровой профиль'"
              :profile="current"
              :xp-next="xpNext"
              :modpacks="modpacks"
              :quests="quests"
              :busy="gameBusy"
              :status="activity"
              :playing="runningPack"
              @complete-quest="completeQuest"
              @play="playModpack"
              @open-packs="activeTab = 'Мои сборки'"
            />
        <BadgesPage v-else-if="!showSupport && activeTab === 'Достижения'" />
        <SkinsPage
          v-else-if="!showSupport && activeTab === 'Скины'"
          :nickname="current?.nickname"
          :mc-uuid="mcUuid"
          :profile-id="current?.id"
          @toast="showToast"
        />
        <ProfileEditPage
          v-else-if="!showSupport && activeTab === 'Редактор профиля'"
          :user-id="session?.user.id"
          :nickname="current?.nickname"
          :level="current?.level"
          :modpacks="modpacks"
          @toast="showToast"
        />
        <SettingsPage
          v-else-if="!showSupport && activeTab === 'Настройки'"
          :nickname="current?.nickname"
          :email="session?.user.email"
          :confirm="askConfirm"
          @logout="logout"
          @toast="showToast"
          @nickname-changed="onNicknameChanged"
        />
        <FriendsPage
          v-else-if="!showSupport && activeTab === 'Друзья'"
          @toast="showToast"
        />
        <SupportPage v-else-if="showSupport" @toast="showToast" />
        </Transition>
      </section>
    </div>
    <Transition name="dock"><div
      v-if="game && (game.state === 'installing' || game.state === 'launching')"
      class="download-dock"
    >
      <div class="download-dock-top">
        <span>{{ t("ЗАГРУЗКА") }}</span><strong>{{ downloadName }}</strong
        ><b>{{ downloadProgress }}%</b>
      </div>
      <div class="download-progress">
        <i :style="{ width: `${downloadProgress}%` }"></i>
      </div>
      <small>{{ game.message }}</small>
    </div></Transition>
    <div class="quick-action-dock">
      <div class="quick-action-copy">
        <span>{{ t("ТЕКУЩАЯ СБОРКА") }}</span
        ><strong>{{ currentModpack?.name ?? t("Нет сборок") }}</strong>
      </div>
      <button
        class="quick-play-button"
        :disabled="gameBusy"
        :title="currentModpack ? t('Запустить {name}', { name: currentModpack.name }) : t('Создать сборку')"
        @click="currentModpack ? playModpack(currentModpack) : openCreateModpack()"
      >
        {{ gameBusy ? t("ИДЁТ ЗАПУСК…") : currentModpack ? t("▶ ИГРАТЬ") : t("＋ СОЗДАТЬ") }}
      </button>
    </div>
    <Transition name="modal"><ModpackModal
      v-if="modpackModal && current"
      :editing="editingModpack"
      :profile-id="current.id"
      @close="modpackModal = false"
      @saved="onModpackSaved"
    /></Transition>
    <ConfirmDialog
      v-if="confirmState"
      :title="confirmState.title"
      :message="confirmState.message"
      :confirm-text="confirmState.confirmText"
      :danger="confirmState.danger"
      @confirm="answerConfirm(true)"
      @cancel="answerConfirm(false)"
    />
    <PlayerProfileModal @message="openChatWith" @toast="showToast" />
    <GroupCreateModal @created="onGroupCreated" @toast="showToast" />
    <CallOverlay @open-chat="onDockCall" />
    <GameInviteToasts />
    <UpdateBanner />
    <Transition name="toast"><div v-if="toast" class="toast">{{ toast }}</div></Transition>
  </main>
  <OfflineOverlay />
</template>

<style>
/* значки непрочитанных сообщений */
.top-chat,
.side-link {
  position: relative;
}
.chat-badge {
  position: absolute;
  top: -6px;
  right: -6px;
  min-width: 18px;
  padding: 2px 5px;
  font-size: 11px;
  line-height: 1.2;
  text-align: center;
  color: #1b130e;
  background: var(--accent);
  border: 1px solid var(--bg-deep);
}
.side-badge {
  margin-left: auto;
  padding: 1px 7px;
  font-size: 12px;
  color: #1b130e;
  background: var(--accent);
}

/* сетка карточек сборок */
.pack-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(270px, 1fr));
  gap: 18px;
  margin-top: 14px;
}
</style>
