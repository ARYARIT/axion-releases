import { computed, ref, watch } from "vue";
import { friends } from "./friends";
import { groupChats } from "./groupChats";
import { supabase } from "./supabase";
import { t } from "./i18n";
import { bumpStat, maxStat, readStats } from "./stats";
import { BADGES, BADGE_BY_CODE, TIERS, glyphSvg, type BadgeDef, type Metric } from "./badgeCatalog";
import { showBadgeToast, type ToastItem } from "./badgeToast";

type LocalProfile = { id: number; remote_id: string | null; level: number; playtime_sec: number; created_at: string };
type Bridge = {
  api: {
    listProfiles(): Promise<LocalProfile[]>;
    listModpacks(pid: number): Promise<unknown[]>;
    questStreak(pid: number): Promise<{ streak?: number; best?: number } | null>;
    onGameStatus(cb: (s: { state: string }) => void): () => void;
  };
  badgesApi: {
    list(pid: number): Promise<{ code: string; unlocked_at: string }[]>;
    unlock(pid: number, code: string, xp: number): Promise<{ isNew: boolean }>;
    notify(p: ToastItem): Promise<{ where: string } | null>;
  };
  shotsApi?: { list(): Promise<{ items: unknown[] }> };
};

const bridge = () => window as unknown as Bridge;
const SHOWN_LIMIT = 3;
const TTL = 60 * 1000;

const blank = (): Record<Metric, number> => ({
  friends: 0,
  groups: 0,
  messages: 0,
  playtime_h: 0,
  launches: 0,
  screenshots: 0,
  packs: 0,
  level: 1,
  days: 0,
  streak: 0,
});

const unlocked = ref<Record<string, string>>({});
const shown = ref<string[]>([]);
const stats = ref<Record<Metric, number>>(blank());
const loaded = ref(false);
const others = ref<Record<string, { shown: string[]; total: number }>>({});
const asked = new Map<string, number>();
const listeners = new Set<() => void>();

let uid: string | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let stopWatch: (() => void) | null = null;
let stopGame: (() => void) | null = null;
let lastGame = "";
let busy = false;

const shownKey = (id: string) => `nexus.badgesShown.${id}`;

function readShown(id: string): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(shownKey(id)) ?? "[]");
    return Array.isArray(raw) ? raw.filter((c) => typeof c === "string").slice(0, SHOWN_LIMIT) : [];
  } catch {
    return [];
  }
}

function saveShown() {
  if (!uid) return;
  try {
    localStorage.setItem(shownKey(uid), JSON.stringify(shown.value));
  } catch {}
}

async function syncRemote() {
  if (!uid) return;
  const { error } = await supabase.rpc("save_my_badges", {
    p_unlocked: Object.keys(unlocked.value),
    p_shown: shown.value.filter((c) => unlocked.value[c]),
  });
  if (error) console.error("save_my_badges:", error.message);
}

function syncSoon() {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => void syncRemote(), 800);
}

async function loadBadgesOf(ids: string[], force = false) {
  const now = Date.now();
  const need = ids.filter((id) => force || now - (asked.get(id) ?? 0) > TTL);
  if (!need.length) return;
  need.forEach((id) => asked.set(id, now));
  const { data, error } = await supabase.rpc("get_profile_badges", { ids: need });
  if (error) {
    console.error("get_profile_badges:", error.message);
    return;
  }
  const next = { ...others.value };
  for (const row of (data ?? []) as { id: string; shown: string[] | null; total: number }[]) {
    next[row.id] = { shown: row.shown ?? [], total: Number(row.total) || 0 };
  }
  others.value = next;
}

async function resolveProfile(): Promise<LocalProfile | null> {
  const list = await bridge().api.listProfiles();
  return list.find((p) => p.remote_id === uid) ?? null;
}

async function gather(me: LocalProfile): Promise<Record<Metric, number>> {
  const packs = ((await bridge().api.listModpacks(me.id)) as unknown[]).length;
  maxStat("packs", packs);
  try {
    const s = await bridge().api.questStreak(me.id);
    maxStat("streak", Math.max(s?.best ?? 0, s?.streak ?? 0));
  } catch {}
  try {
    const list = await bridge().shotsApi?.list();
    maxStat("screenshots", list?.items.length ?? 0);
  } catch {}
  const saved = readStats(uid as string);
  const created = Date.parse(me.created_at.replace(" ", "T") + "Z");
  return {
    friends: friends.accepted.value.length,
    groups: groupChats.list.value.length,
    messages: saved.messages ?? 0,
    playtime_h: me.playtime_sec / 3600,
    launches: saved.launches ?? 0,
    screenshots: saved.screenshots ?? 0,
    packs: saved.packs ?? 0,
    level: me.level,
    days: Number.isNaN(created) ? 0 : Math.floor((Date.now() - created) / 86400000),
    streak: saved.streak ?? 0,
  };
}

const toItem = (b: BadgeDef): ToastItem => ({
  code: b.code,
  name: t(b.name),
  tier: b.tier,
  tierLabel: t(TIERS[b.tier].label),
  xp: b.xp,
  svg: glyphSvg(b.icon),
});

async function deliver(item: ToastItem) {
  let where = "launcher";
  try {
    where = (await bridge().badgesApi.notify(item))?.where ?? "launcher";
  } catch {}
  if (where !== "overlay") showBadgeToast(item);
}

function announce(done: BadgeDef[]) {
  const items = done.slice(0, 3).map(toItem);
  if (done.length > 3) {
    const rest = done.slice(3);
    const best = rest.reduce((a, b) => (b.xp > a.xp ? b : a));
    items.push({
      code: "more",
      name: t("Ещё {n} достижений", { n: rest.length }),
      tier: best.tier,
      tierLabel: t(TIERS[best.tier].label),
      xp: rest.reduce((s, b) => s + b.xp, 0),
      svg: glyphSvg("trophy"),
    });
  }
  items.forEach((it, i) => setTimeout(() => void deliver(it), i * 900));
}

async function check() {
  if (busy || !uid || !loaded.value) return;
  busy = true;
  try {
    const me = await resolveProfile();
    if (!me) return;
    const s = await gather(me);
    stats.value = s;
    const done: BadgeDef[] = [];
    for (const b of BADGES) {
      if (unlocked.value[b.code] || s[b.metric] < b.goal) continue;
      const r = await bridge().badgesApi.unlock(me.id, b.code, b.xp);
      unlocked.value = { ...unlocked.value, [b.code]: new Date().toISOString() };
      if (r?.isNew) done.push(b);
    }
    if (done.length) {
      await syncRemote();
      announce(done);
      listeners.forEach((f) => f());
    }
  } catch (err) {
    console.error("badges check:", err);
  } finally {
    busy = false;
  }
}

async function init(): Promise<boolean> {
  const me = await resolveProfile();
  if (!me || !uid) return false;
  const rows = await bridge().badgesApi.list(me.id);
  unlocked.value = Object.fromEntries(rows.map((r) => [r.code, r.unlocked_at]));
  if (!shown.value.length) {
    await loadBadgesOf([uid], true);
    shown.value = (others.value[uid]?.shown ?? []).filter((c) => unlocked.value[c]).slice(0, SHOWN_LIMIT);
    saveShown();
  }
  loaded.value = true;
  void syncRemote();
  return true;
}

async function tick() {
  if (!uid) return;
  if (!loaded.value) {
    const ok = await init().catch(() => false);
    if (!ok) return;
  }
  await check();
}

function start(id: string) {
  if (uid === id) return;
  stop();
  uid = id;
  shown.value = readShown(id);
  stopWatch = watch([() => friends.accepted.value.length, () => groupChats.list.value.length], () => void tick());
  try {
    stopGame = bridge().api.onGameStatus((s) => {
      const prev = lastGame;
      lastGame = s.state;
      if (s.state === "running" && prev !== "running") {
        bumpStat("launches");
        void tick();
      }
      if (prev === "running" && (s.state === "stopped" || s.state === "error")) {
        setTimeout(() => void tick(), 4000);
      }
    });
  } catch {}
  timer = setInterval(() => void tick(), 30000);
  void tick();
}

function stop() {
  if (timer) clearInterval(timer);
  if (syncTimer) clearTimeout(syncTimer);
  stopWatch?.();
  stopGame?.();
  timer = null;
  syncTimer = null;
  stopWatch = null;
  stopGame = null;
  uid = null;
  lastGame = "";
  loaded.value = false;
  unlocked.value = {};
  shown.value = [];
  stats.value = blank();
}

function toggleShown(code: string): "ok" | "full" {
  if (!unlocked.value[code]) return "ok";
  if (shown.value.includes(code)) {
    shown.value = shown.value.filter((c) => c !== code);
  } else {
    if (shown.value.length >= SHOWN_LIMIT) return "full";
    shown.value = [...shown.value, code];
  }
  saveShown();
  syncSoon();
  return "ok";
}

function shownOf(id: string | null | undefined): BadgeDef[] {
  if (!id) return [];
  const codes = id === friends.userId.value ? shown.value : (others.value[id]?.shown ?? []);
  return codes.map((c) => BADGE_BY_CODE[c]).filter((b): b is BadgeDef => !!b);
}

function totalOf(id: string | null | undefined): number {
  if (!id) return 0;
  return id === friends.userId.value ? Object.keys(unlocked.value).length : (others.value[id]?.total ?? 0);
}

function onUnlocked(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

const earnedXp = computed(() => BADGES.reduce((s, b) => s + (unlocked.value[b.code] ? b.xp : 0), 0));

watch(
  () => friends.userId.value,
  (id) => {
    if (id) start(id);
    else stop();
  },
  { immediate: true },
);

export const badges = {
  unlocked,
  shown,
  stats,
  loaded,
  earnedXp,
  check,
  toggleShown,
  shownOf,
  totalOf,
  loadBadgesOf,
  onUnlocked,
  limit: SHOWN_LIMIT,
};