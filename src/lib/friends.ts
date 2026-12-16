import { computed, ref, watch } from "vue";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { t } from "./i18n";
import { groupChats } from "./groupChats";
import { questEvent, setQuestUser } from "./questEvents";
import { onBackOnline } from "./network";
import { formatPlaying, showPlaying } from "./playingInfo";
import { bumpStat, setStatsUser } from "./stats";
import { gameShare } from "./gameShare";

export type FriendRow = {
  friendship_id: number;
  status: "pending" | "accepted";
  incoming: boolean;
  friend_id: string;
  nickname: string;
  state: "online" | "away" | "busy" | "invisible" | null;
  playing: string | null;
  server: string | null;
  seen_at: string | null;
  unread: number;
};

export type ChatMessage = {
  id: number;
  sender: string;
  recipient: string;
  body: string;
  attachment_url: string | null;
  attachment_kind: "image" | "gif" | null;
  created_at: string;
  read_at: string | null;
};

export type FoundUser = { id: string; nickname: string };
export type Attachment = { url: string; kind: "image" | "gif" };
export type Presence = "playing" | "online" | "away" | "busy" | "offline";

const userId = ref<string | null>(null);
const rows = ref<FriendRow[]>([]);
const messages = ref<Record<string, ChatMessage[]>>({});
const activeFriendId = ref<string | null>(null);
const myCode = ref("");
const loadingOverview = ref(false);
const chatFailed = ref(false);
let channel: RealtimeChannel | null = null;
let heartbeat: ReturnType<typeof setInterval> | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let stopNetWatch: (() => void) | null = null;

const ONLINE_WINDOW_MS = 3 * 60 * 1000;

export function presenceOf(row: FriendRow): Presence {
  if (!row.seen_at || row.state === "invisible" || !row.state) return "offline";
  if (Date.now() - new Date(row.seen_at).getTime() > ONLINE_WINDOW_MS) return "offline";
  if (row.state === "busy") return "busy";
  if (row.state === "away") return "away";
  return row.playing ? "playing" : "online";
}

export function lastSeen(row: FriendRow): string {
  if (!row.seen_at) return t("давно не заходил");
  const min = Math.floor((Date.now() - new Date(row.seen_at).getTime()) / 60000);
  if (min < 60) return t("был в сети {min} мин назад", { min: Math.max(1, min) });
  const h = Math.floor(min / 60);
  if (h < 24) return t("был в сети {h} ч назад", { h });
  const d = Math.floor(h / 24);
  return d === 1 ? t("был в сети вчера") : t("был в сети {d} дн. назад", { d });
}

const accepted = computed(() => rows.value.filter((r) => r.status === "accepted"));
const incoming = computed(() => rows.value.filter((r) => r.status === "pending" && r.incoming));
const outgoing = computed(() => rows.value.filter((r) => r.status === "pending" && !r.incoming));
const unreadTotal = computed(
  () => accepted.value.reduce((s, r) => s + Number(r.unread), 0) + groupChats.unreadTotal.value,
);
const onlineCount = computed(() => accepted.value.filter((r) => presenceOf(r) !== "offline").length);

async function refresh() {
  if (!userId.value) return;
  loadingOverview.value = true;
  const { data, error } = await supabase.rpc("friends_overview");
  loadingOverview.value = false;
  if (error) {
    console.error("friends_overview:", error.message);
    return;
  }
  rows.value = (data ?? []) as FriendRow[];
}

function refreshSoon() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refresh, 400);
}

async function loadMessages(friendId: string) {
  const me = userId.value;
  if (!me) return;
  const { data, error } = await supabase
    .from("messages")
    .select("*")
    .or(
      `and(sender.eq.${me},recipient.eq.${friendId}),and(sender.eq.${friendId},recipient.eq.${me})`,
    )
    .order("created_at", { ascending: false })
    .limit(150);
  if (error) {
    console.error("messages:", error.message);
    chatFailed.value = true;
    return;
  }
  messages.value[friendId] = ((data ?? []) as ChatMessage[]).reverse();
  chatFailed.value = false;
}

async function markRead(friendId: string) {
  const row = rows.value.find((r) => r.friend_id === friendId);
  if (row) row.unread = 0;
  await supabase.rpc("mark_messages_read", { friend: friendId });
}

async function open(friendId: string) {
  activeFriendId.value = friendId;
  chatFailed.value = false;
  await loadMessages(friendId);
  await markRead(friendId);
}

function close() {
  activeFriendId.value = null;
}

async function send(friendId: string, body: string, attachment?: Attachment) {
  const me = userId.value;
  if (!me) return { ok: false as const, error: t("Нет входа в аккаунт") };
  const text = body.trim();
  if (!text && !attachment) return { ok: false as const, error: t("Пустое сообщение") };
  const { data, error } = await supabase
    .from("messages")
    .insert({
      sender: me,
      recipient: friendId,
      body: text,
      attachment_url: attachment?.url ?? null,
      attachment_kind: attachment?.kind ?? null,
    })
    .select()
    .single();
  if (error) return { ok: false as const, error: error.message };
  pushMessage(data as ChatMessage);
  questEvent("message");
  bumpStat("messages");
  return { ok: true as const };
}

function pushMessage(m: ChatMessage) {
  const me = userId.value;
  if (!me) return;
  const friendId = m.sender === me ? m.recipient : m.sender;
  const list = messages.value[friendId];
  if (list) {
    if (!list.some((x) => x.id === m.id)) list.push(m);
  } else if (activeFriendId.value === friendId) {
    messages.value[friendId] = [m];
  }
  if (m.sender !== me) {
    if (activeFriendId.value === friendId) {
      markRead(friendId);
    } else {
      const row = rows.value.find((r) => r.friend_id === friendId);
      if (row) row.unread = Number(row.unread) + 1;
      else refreshSoon();
    }
  }
}

async function search(q: string): Promise<FoundUser[]> {
  const { data, error } = await supabase.rpc("search_profiles", { q });
  if (error) {
    console.error("search_profiles:", error.message);
    return [];
  }
  return (data ?? []) as FoundUser[];
}

async function loadMyCode() {
  if (!userId.value) return;
  const { data, error } = await supabase.rpc("get_my_friend_code");
  if (error) {
    console.error("get_my_friend_code:", error.message);
    return;
  }
  myCode.value = (data as string | null) ?? "";
}

async function resetMyCode() {
  const { data, error } = await supabase.rpc("reset_my_friend_code");
  if (error) return { ok: false as const, error: error.message };
  myCode.value = (data as string | null) ?? "";
  return { ok: true as const };
}

async function findByCode(code: string): Promise<FoundUser | null> {
  const { data, error } = await supabase.rpc("find_profile_by_code", { code });
  if (error) {
    console.error("find_profile_by_code:", error.message);
    return null;
  }
  return ((data ?? [])[0] as FoundUser | undefined) ?? null;
}

async function sendRequest(targetId: string) {
  const me = userId.value;
  if (!me) return { ok: false as const, error: t("Нет входа в аккаунт") };
  const existing = rows.value.find((r) => r.friend_id === targetId);
  if (existing?.status === "pending" && existing.incoming) return respond(existing.friendship_id, true);
  if (existing) return { ok: false as const, error: t("Заявка уже отправлена или вы уже друзья") };
  const { error } = await supabase.from("friendships").insert({ requester: me, addressee: targetId });
  if (error) return { ok: false as const, error: error.message };
  questEvent("friend_add");
  await refresh();
  return { ok: true as const };
}

async function respond(friendshipId: number, accept: boolean) {
  const { error } = accept
    ? await supabase.from("friendships").update({ status: "accepted" }).eq("id", friendshipId)
    : await supabase.from("friendships").delete().eq("id", friendshipId);
  if (error) return { ok: false as const, error: error.message };
  if (accept) questEvent("friend_add");
  await refresh();
  return { ok: true as const };
}

async function removeFriend(friendshipId: number) {
  return respond(friendshipId, false);
}

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX_IMAGE = 5 * 1024 * 1024;

async function uploadImage(file: File): Promise<{ ok: true; attachment: Attachment } | { ok: false; error: string }> {
  const me = userId.value;
  if (!me) return { ok: false, error: t("Нет входа в аккаунт") };
  if (!IMAGE_TYPES.includes(file.type)) return { ok: false, error: t("Можно отправлять PNG, JPG, WEBP и GIF") };
  if (file.size > MAX_IMAGE) return { ok: false, error: t("Файл больше 5 МБ") };
  const ext = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1];
  const path = `${me}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from("chat").upload(path, file, { contentType: file.type });
  if (error) return { ok: false, error: error.message };
  const url = supabase.storage.from("chat").getPublicUrl(path).data.publicUrl;
  return { ok: true, attachment: { url, kind: file.type === "image/gif" ? "gif" : "image" } };
}

let lastPresence: { state: string; playing: string | null } = { state: "online", playing: null };
let playingText: string | null = null;
let lastServer: string | null = null;
let stopServerWatch: (() => void) | null = null;

function sharedPlaying(): string | null {
  if (!lastPresence.playing || !showPlaying.value) return null;
  return playingText ?? lastPresence.playing;
}

let invisibleSent = false;

async function pushPresence() {
  if (!userId.value) return;
  if (lastPresence.state === "invisible") {
    if (invisibleSent) return;
    invisibleSent = true;
  } else {
    invisibleSent = false;
  }
  const { error } = await supabase.from("presence").upsert({
    user_id: userId.value,
    state: lastPresence.state,
    playing: sharedPlaying(),
    server: sharedPlaying() ? lastServer : null,
    updated_at: new Date().toISOString(),
  });
  if (error && lastPresence.state === "invisible") invisibleSent = false;
}

async function resync() {
  if (!userId.value) return;
  await refresh();
  const friendId = activeFriendId.value;
  if (friendId) {
    await loadMessages(friendId);
    await markRead(friendId);
  }
  if (!myCode.value) loadMyCode();
  await groupChats.resync();
  pushPresence();
}

async function enrichPlaying(name: string) {
  let text: string | null = null;
  try {
    const api = (window as unknown as { api: any }).api;
    const profiles = (await api.listProfiles()) as { id: number; remote_id: string | null }[];
    const me = profiles.find((p) => p.remote_id === userId.value);
    if (me) {
      const packs = (await api.listModpacks(me.id)) as { name: string; mc_version: string; loader: string }[];
      const pack = packs.find((m) => m.name === name);
      if (pack) text = formatPlaying(pack);
    }
  } catch {}
  if (lastPresence.playing !== name) return;
  playingText = text;
  pushPresence();
}

function setPresence(state: "online" | "away" | "busy" | "invisible", playing: string | null) {
  gameShare.setHidden(state === "invisible");
  lastPresence = { state, playing: state === "invisible" ? null : playing };
  if (lastPresence.playing) {
    void enrichPlaying(lastPresence.playing);
    return;
  }
  playingText = null;
  pushPresence();
}

function setServer(s: { host: string; port: number } | null) {
  const next = s ? (s.port === 25565 ? s.host : `${s.host}:${s.port}`) : null;
  if (next === lastServer) return;
  lastServer = next;
  pushPresence();
}

watch(showPlaying, () => pushPresence());

function start(id: string) {
  if (userId.value === id) return;
  stop();
  invisibleSent = false;
  userId.value = id;
  setQuestUser(id);
  setStatsUser(id);
  groupChats.start(id);
  gameShare.start(id, (fid) => accepted.value.find((r) => r.friend_id === fid)?.nickname ?? null);
  stopNetWatch = onBackOnline(resync);
  try {
    const api = (window as unknown as {
      api: { onGameServer?: (cb: (s: { host: string; port: number } | null) => void) => () => void };
    }).api;
    stopServerWatch = api.onGameServer?.(setServer) ?? null;
  } catch {}
  refresh();
  pushPresence();
  heartbeat = setInterval(() => {
    pushPresence();
    refresh();
    // задание «играй вместе с другом»: я в игре и хотя бы один друг тоже в игре
    if (lastPresence.playing && accepted.value.some((r) => presenceOf(r) === "playing")) {
      questEvent("friend_play_sec", 60);
    }
  }, 60 * 1000);

  channel = supabase
    .channel(`nexus-${id}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, (p) =>
      pushMessage(p.new as ChatMessage),
    )
    .on("postgres_changes", { event: "*", schema: "public", table: "friendships" }, () => refreshSoon())
    .on("postgres_changes", { event: "*", schema: "public", table: "presence" }, (p) => {
      const n = p.new as { user_id?: string; state?: FriendRow["state"]; playing?: string | null; server?: string | null; updated_at?: string };
      const row = n?.user_id ? rows.value.find((r) => r.friend_id === n.user_id) : null;
      if (row) {
        row.state = n.state ?? row.state;
        row.playing = n.playing ?? null;
        row.server = n.server ?? null;
        row.seen_at = n.updated_at ?? row.seen_at;
      }
    })
    .subscribe();
}

function stop() {
  groupChats.stop();
  gameShare.stop();
  stopNetWatch?.();
  stopNetWatch = null;
  stopServerWatch?.();
  stopServerWatch = null;
  lastServer = null;
  const old = userId.value;
  const ch = channel;
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = null;
  if (refreshTimer) clearTimeout(refreshTimer);
  channel = null;
  userId.value = null;
  playingText = null;
  setQuestUser(null);
  setStatsUser(null);
  rows.value = [];
  messages.value = {};
  activeFriendId.value = null;
  chatFailed.value = false;
  myCode.value = "";
  if (ch) void supabase.removeChannel(ch);
  if (old) {
    void supabase
      .from("presence")
      .upsert({ user_id: old, state: "invisible", playing: null, updated_at: new Date().toISOString() })
      .then(() => undefined);
  }
}

export const friends = {
  userId,
  rows,
  accepted,
  incoming,
  outgoing,
  unreadTotal,
  onlineCount,
  messages,
  activeFriendId,
  loadingOverview,
  chatFailed,
  start,
  stop,
  refresh,
  resync,
  open,
  close,
  send,
  search,
  myCode,
  loadMyCode,
  resetMyCode,
  findByCode,
  sendRequest,
  respond,
  removeFriend,
  uploadImage,
  setPresence,
};