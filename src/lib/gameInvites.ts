import { computed, ref, watch } from "vue";
import { friends } from "./friends";
import { avatarUrl } from "./avatar";
import { groupChats } from "./groupChats";
import { encodeGameCard } from "./gameInviteMsg";
import { supabase } from "./supabase";
import { t } from "./i18n";

// ---------- Типы ----------
export type GameSession = {
  id: string;
  host: string;
  share_code: string;
  pack_name: string;
  mc_version: string;
  loader: string;
  lan_ready: boolean;
  open_to_friends: boolean;
  max_players: number;
  player_count: number;
  updated_at: string;
  ended_at: string | null;
};

export type GameInvite = {
  id: number;
  session_id: string;
  from_user: string;
  to_user: string;
  status: "pending" | "accepted" | "declined" | "expired" | "cancelled";
  created_at: string;
  expires_at: string;
};

type JoinInfo = {
  accepted: boolean;
  session_id?: string;
  host?: string;
  share_code?: string;
  pack_name?: string;
  mc_version?: string;
  loader?: string;
};

type Result = { ok: boolean; error?: string };

// ---------- Что поддерживаем ----------
// Совместная игра работает с Minecraft 1.16+ (у новой схемы версий 26.x и выше — всегда да).
export function isCoopSupported(mc: string): boolean {
  const m = /^(\d+)\.(\d+)/.exec(mc);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a === 1 ? b >= 16 : a > 1;
}
// Rust-ядро (Horizon) в список не входит.
const COOP_LOADERS = new Set(["fabric", "quilt", "forge", "neoforge"]);
export const isCoopLoader = (l: string) => COOP_LOADERS.has(l.toLowerCase());

// ---------- Связка с остальным лаунчером ----------
// Реализация лежит в src/lib/coopPacks.ts, подключается один раз в App.vue: gameInvites.setHooks(makePackHooks({...}))
export type PackHooks = {
  /** Хост: выложить сборку по коду шаринга, чтобы друзья могли её скачать (один раз за сессию, при первом приглашении). */
  publishHost(packId: number): Promise<{ ok: true; skipped: number } | { ok: false; error: string }>;
  /** Гость: найти у себя сборку хоста или установить по коду. Возвращает id локальной сборки. */
  ensurePack(s: { share_code: string; mc_version: string; loader: string }): Promise<{ ok: true; packId: number } | { ok: false; error: string }>;
  /** Хост: иконка сборки для карточки в чате (ссылка на картинку в хранилище). */
  iconOf?(packId: number): Promise<string | null>;
  /** Гость: соединиться с хостом. Возвращает локальный порт, к которому подключится игра. */
  connect(s: { session_id: string; host: string }): Promise<{ ok: true; port: number } | { ok: false; error: string }>;
  /** Гость: закрыть соединение с хостом. */
  disconnect(): void;
  /** Запустить сборку; join — подключение к миру друга через локальный туннель. */
  launch(packId: number, join?: { host: string; port: number }): Promise<Result>;
};
let hooks: PackHooks | null = null;

// Уведомление в оверлее поверх игры. Вызывается в том же месте, что и тост достижений.
export type InviteToastPayload = {
  id: number;
  name: string;
  avatar: string;
  pack: string;
  version: string;
  loader: string;
  ttl: number;
};
let notifier: (p: InviteToastPayload) => void = (p) => {
  const w = window as unknown as { api?: { overlayInviteToast?: (p: InviteToastPayload) => void } };
  w.api?.overlayInviteToast?.(p);
};

// ---------- Состояние ----------
const mine = ref<GameSession | null>(null);
const noHelper = ref(false); // для запущенной версии нет помощника (нет jar в resources/coop)
const minePackId = ref<number | null>(null); // локальная сборка, в которой я сейчас играю как хост
let publishedSession: string | null = null;
const sessions = ref<Record<string, GameSession>>({}); // по id сессии (чужие, которые я вижу)
const invites = ref<GameInvite[]>([]);
const now = ref(Date.now());  // обновляется каждые 5 с, с поправкой на серверное время
const notified = new Set<string>();

// Состояние игр для карточек в чате (по id сессии)
type CardState = { state: "live" | "mine" | "ended"; players: number; max: number };
const states = ref<Record<string, CardState>>({});
let stateQueue = new Set<string>();
let stateTimer: ReturnType<typeof setTimeout> | null = null;
let stateWaiters: (() => void)[] = [];

// Запросы от нескольких карточек склеиваются в один
function refreshStates(ids: string[]): Promise<void> {
  for (const id of ids) stateQueue.add(id);
  return new Promise((resolve) => {
    stateWaiters.push(resolve);
    if (stateTimer) return;
    stateTimer = setTimeout(async () => {
      stateTimer = null;
      const batch = [...stateQueue].slice(0, 100);
      stateQueue = new Set();
      const waiters = stateWaiters;
      stateWaiters = [];
      try {
        const { data } = await supabase.rpc("game_session_states", { p_ids: batch });
        const next = { ...states.value };
        for (const r of (data ?? []) as { id: string; state: CardState["state"]; players: number | null; max_players: number | null }[]) {
          next[r.id] = { state: r.state, players: r.players ?? 0, max: r.max_players ?? 0 };
        }
        states.value = next;
      } catch {
        /* состояние обновится в следующий раз */
      }
      waiters.forEach((w) => w());
    }, 40);
  });
}

// Часы компьютера могут врать, поэтому сверяемся с серверным временем
let skew = 0;
const nowMs = () => Date.now() + skew;
async function syncClock() {
  const t0 = Date.now();
  const { data } = await supabase.rpc("server_now");
  if (data) skew = Date.parse(data as string) - (t0 + Date.now()) / 2;
}

const alive = (s: GameSession) => !s.ended_at && Date.parse(s.updated_at) > nowMs() - 2 * 60_000;
const nameOf = (id: string) => friends.rows.value.find((r) => r.friend_id === id)?.nickname ?? "";

// Входящие, которые ещё можно принять
const pending = computed(() =>
  invites.value
    .filter((i) => i.status === "pending" && Date.parse(i.expires_at) > now.value)
    .map((i) => ({ invite: i, session: sessions.value[i.session_id] ?? null, name: nameOf(i.from_user) }))
    .filter((v) => v.session && alive(v.session)),
);

// Открытая сессия друга, к которой можно присоединиться
function openSessionOf(friendId: string): GameSession | null {
  for (const s of Object.values(sessions.value)) {
    if (s.host === friendId && s.open_to_friends && s.lan_ready && alive(s) && s.player_count < s.max_players) return s;
  }
  return null;
}

// Можно ли мне сейчас приглашать
const canInvite = computed(() => !!mine.value && mine.value.lan_ready && alive(mine.value));
const inviteHint = computed(() => {
  const s = mine.value;
  if (!s) return noHelper.value ? t("Для этой версии Minecraft помощника пока нет") : t("Сначала запусти игру в сборке");
  if (!isCoopSupported(s.mc_version)) return t("Совместная игра работает с Minecraft 1.16 и новее");
  if (!s.lan_ready) return t("Дождись загрузки мира");
  return "";
});

// ---------- Ошибки ----------
function errText(msg: string): string {
  if (msg.includes("not friends")) return t("Вы не друзья");
  if (msg.includes("rate limit")) return t("Слишком много приглашений, подожди минуту");
  if (msg.includes("too soon")) return t("Этого друга уже приглашали, подожди немного");
  if (msg.includes("session full")) return t("В игре нет мест");
  if (msg.includes("session closed")) return t("Игра уже закрыта");
  if (msg.includes("host not ready")) return t("Мир ещё не открыт для друзей");
  if (msg.includes("not your active session")) return t("Сначала запусти игру в сборке");
  if (msg.includes("invite expired")) return t("Приглашение истекло");
  return msg;
}

// ---------- Загрузка и Realtime ----------
async function loadSession(id: string) {
  const { data } = await supabase.from("game_sessions").select("*").eq("id", id).maybeSingle();
  if (data) sessions.value = { ...sessions.value, [id]: data as GameSession };
}

async function loadAll() {
  const me = friends.userId.value;
  if (!me) return;
  const [inv, ses] = await Promise.all([
    supabase.from("game_invites").select("*").eq("to_user", me).eq("status", "pending").gt("expires_at", new Date(nowMs()).toISOString()),
    supabase.from("game_sessions").select("*").is("ended_at", null),
  ]);
  const next: Record<string, GameSession> = {};
  for (const s of (ses.data ?? []) as GameSession[]) {
    if (s.host !== me) {
      next[s.id] = s;
    } else if (minePackId.value != null) {
      mine.value = s; // сессия текущей игры
    } else {
      // осталась с прошлого раза (игру закрыли «через диспетчер задач»): закрываем, иначе пульс будет держать её живой
      void supabase.rpc("end_game_session", { p_id: s.id }).then(() => {});
    }
  }
  sessions.value = next;
  invites.value = (inv.data ?? []) as GameInvite[];
}

function onSessionChange(s: GameSession) {
  const me = friends.userId.value;
  if (s.host === me) {
    // события старой, только что закрытой сессии не должны сбрасывать новую
    if (minePackId.value == null) return;
    if (s.ended_at) {
      if (mine.value?.id === s.id) mine.value = null;
    } else if (!mine.value || mine.value.id === s.id) {
      mine.value = s;
    }
    return;
  }
  const copy = { ...sessions.value };
  if (s.ended_at) delete copy[s.id];
  else copy[s.id] = s;
  sessions.value = copy;
}

async function onInviteChange(i: GameInvite) {
  invites.value = [...invites.value.filter((x) => x.id !== i.id), i];
  if (i.status !== "pending" || Date.parse(i.expires_at) <= nowMs()) return;
  await loadSession(i.session_id);
  const key = `${i.id}:${i.created_at}`;
  if (notified.has(key)) return;
  notified.add(key);
  const s = sessions.value[i.session_id];
  if (!s) return;
  notifier({
    id: i.id,
    name: nameOf(i.from_user) || t("Друг"),
    avatar: avatarUrl(i.from_user),
    pack: s.pack_name,
    version: s.mc_version,
    loader: s.loader,
    ttl: Math.max(0, Date.parse(i.expires_at) - nowMs()),
  });
}

let channel: ReturnType<typeof supabase.channel> | null = null;
let beat: ReturnType<typeof setInterval> | null = null;
let tick: ReturnType<typeof setInterval> | null = null;

function start(me: string) {
  stop();
  void syncClock().then(loadAll);
  channel = supabase
    .channel("nexus-game-" + me)
    .on("postgres_changes", { event: "*", schema: "public", table: "game_invites", filter: `to_user=eq.${me}` }, (p) => {
      if (p.new && "id" in p.new) void onInviteChange(p.new as GameInvite);
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "game_sessions" }, (p) => {
      if (p.new && "id" in p.new) onSessionChange(p.new as GameSession);
    })
    .subscribe();
  tick = setInterval(() => (now.value = nowMs()), 5000);
  beat = setInterval(() => {
    // пульс: без него сессия через 2 минуты считается мёртвой
    // .then обязателен: запрос supabase-js уходит только когда его ждут, одного void мало
    if (mine.value) {
      void supabase
        .rpc("update_game_session", { p_id: mine.value.id })
        .then(({ error }) => error && console.warn("COOP HEARTBEAT FAILED:", error.message));
    }
  }, 30_000);
}

function stop() {
  if (channel) void supabase.removeChannel(channel);
  channel = null;
  if (beat) clearInterval(beat);
  if (tick) clearInterval(tick);
  beat = tick = null;
  mine.value = null;
  minePackId.value = null;
  sessions.value = {};
  invites.value = [];
}

watch(
  () => friends.userId.value,
  (me) => (me ? start(me) : stop()),
  { immediate: true },
);

// ---------- Моя сессия ----------
async function startSession(o: { packId: number; shareCode: string; packName: string; mcVersion: string; loader: string }): Promise<Result> {
  if (!isCoopSupported(o.mcVersion) || !isCoopLoader(o.loader)) return { ok: false, error: t("Совместная игра для этой сборки недоступна") };
  const { data, error } = await supabase.rpc("start_game_session", {
    p_share: o.shareCode,
    p_pack: o.packName,
    p_version: o.mcVersion,
    p_loader: o.loader,
  });
  if (error) return { ok: false, error: errText(error.message) };
  minePackId.value = o.packId;
  publishedSession = null;
  await loadSession(data as string).catch(() => {});
  await loadAll();
  return { ok: true };
}

async function patchSession(p: { ready?: boolean; open?: boolean; players?: number }): Promise<Result> {
  const s = mine.value;
  if (!s) return { ok: false, error: t("Сначала запусти игру в сборке") };
  const { error } = await supabase.rpc("update_game_session", {
    p_id: s.id,
    p_ready: p.ready ?? null,
    p_open: p.open ?? null,
    p_players: p.players ?? null,
  });
  return error ? { ok: false, error: errText(error.message) } : { ok: true };
}

async function endSession(): Promise<Result> {
  const s = mine.value;
  if (!s) return { ok: true };
  mine.value = null;
  minePackId.value = null;
  const { error } = await supabase.rpc("end_game_session", { p_id: s.id });
  return error ? { ok: false, error: errText(error.message) } : { ok: true };
}

// Сборка выкладывается по коду только когда хост реально зовёт друзей, а не при каждом запуске игры
async function ensurePublished(): Promise<Result> {
  const s = mine.value;
  const packId = minePackId.value;
  if (!s || packId == null || !hooks || publishedSession === s.id) return { ok: true };
  const r = await hooks.publishHost(packId);
  if (!r.ok) return { ok: false, error: r.error };
  publishedSession = s.id;
  return { ok: true };
}

// ---------- Приглашения и вход ----------
async function invite(friendId: string): Promise<Result> {
  const s = mine.value;
  if (!s) return { ok: false, error: t("Сначала запусти игру в сборке") };
  const pub = await ensurePublished();
  if (!pub.ok) return pub;
  const { error } = await supabase.rpc("send_game_invite", { p_session: s.id, p_to: friendId });
  if (error) return { ok: false, error: errText(error.message) };
  // Кроме тоста у друга появляется карточка-приглашение в чате (из неё можно зайти позже)
  const card = await postCard({ type: "friend", id: friendId });
  if (!card.ok) console.warn("COOP CARD FAILED:", card.error);
  return { ok: true };
}

// Карточка-приглашение в чат друга или группы
async function postCard(target: { type: "friend"; id: string } | { type: "group"; id: number }): Promise<Result> {
  const s = mine.value;
  if (!s || !s.lan_ready) return { ok: false, error: inviteHint.value || t("Дождись загрузки мира") };
  const pub = await ensurePublished();
  if (!pub.ok) return pub;
  const icon = minePackId.value != null ? ((await hooks?.iconOf?.(minePackId.value).catch(() => null)) ?? null) : null;
  const body = encodeGameCard({ s: s.id, n: s.pack_name, mc: s.mc_version, l: s.loader, i: icon });
  const r = (target.type === "friend" ? await friends.send(target.id, body) : await groupChats.send(target.id, body)) as { ok?: boolean; error?: string } | undefined;
  return r && r.ok === false ? { ok: false, error: r.error } : { ok: true };
}

const lastGroupInvite = new Map<number, number>();
async function inviteGroup(groupId: number): Promise<Result> {
  if ((lastGroupInvite.get(groupId) ?? 0) > Date.now() - 20_000) return { ok: false, error: t("Эту группу уже приглашали, подожди немного") };
  const r = await postCard({ type: "group", id: groupId });
  if (r.ok) lastGroupInvite.set(groupId, Date.now());
  return r;
}

// «Запуск игры» из карточки в чате
async function joinSession(sessionId: string): Promise<Result> {
  const { data, error } = await supabase.rpc("join_game_session", { p_session: sessionId });
  if (error) return { ok: false, error: errText(error.message) };
  return enter(data as JoinInfo);
}

// Проверка сборки перед входом: нет сборки (или она у хоста обновилась) — ставим по коду шаринга, потом запускаем.
async function enter(info: JoinInfo): Promise<Result> {
  if (!hooks) return { ok: false, error: t("Запуск совместной игры ещё не подключён") };
  if (!info.mc_version || !isCoopSupported(info.mc_version)) return { ok: false, error: t("Совместная игра работает с Minecraft 1.16 и новее") };
  const ensured = await hooks.ensurePack({ share_code: info.share_code ?? "", mc_version: info.mc_version, loader: info.loader ?? "" });
  if (!ensured.ok) return { ok: false, error: ensured.error };
  if (!info.session_id || !info.host) return { ok: false, error: t("Игра уже закрыта") };
  const link = await hooks.connect({ session_id: info.session_id, host: info.host });
  if (!link.ok) return { ok: false, error: link.error };
  const r = await hooks.launch(ensured.packId, { host: "127.0.0.1", port: link.port });
  if (!r.ok) hooks.disconnect();
  return r;
}

async function respond(id: number, accept: boolean): Promise<Result> {
  const { data, error } = await supabase.rpc("respond_game_invite", { p_id: id, p_accept: accept });
  invites.value = invites.value.filter((i) => i.id !== id);
  if (error) return { ok: false, error: errText(error.message) };
  const info = data as JoinInfo;
  return info.accepted ? enter(info) : { ok: true };
}

async function join(hostId: string): Promise<Result> {
  const { data, error } = await supabase.rpc("join_open_session", { p_host: hostId });
  if (error) return { ok: false, error: errText(error.message) };
  return enter(data as JoinInfo);
}

export const gameInvites = {
  mine,
  noHelper,
  pending,
  canInvite,
  inviteHint,
  openSessionOf,
  startSession,
  markReady: (players?: number) => patchSession({ ready: true, players }),
  markNotReady: () => patchSession({ ready: false, open: false }),
  setOpen: async (open: boolean) => {
    if (open) {
      const pub = await ensurePublished();
      if (!pub.ok) return pub;
    }
    return patchSession({ open });
  },
  setPlayers: (players: number) => patchSession({ players }),
  endSession,
  invite,
  inviteGroup,
  joinSession,
  states,
  refreshStates,
  respond,
  join,
  setHooks(h: PackHooks) {
    hooks = h;
  },
  setNotifier(fn: (p: InviteToastPayload) => void) {
    notifier = fn;
  },
};