// src/lib/groupChats.ts
import { computed, ref } from "vue";
import { callLogPreview } from "./callLog";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { t } from "./i18n";
import { bumpStat } from "./stats";

export type GroupRole = "admin" | "member";

export type GroupRow = {
  id: number;
  name: string;
  created_by: string; // владелец группы
  my_role: GroupRole;
  member_count: number;
  unread: number;
  last_body: string | null;
  last_at: string | null;
  icon_url: string | null;
};

export type GroupMember = {
  user_id: string;
  nickname: string;
  role: GroupRole;
  is_owner: boolean;
};

export type GroupMessage = {
  id: number;
  group_id: number;
  sender: string;
  body: string;
  attachment_url: string | null;
  attachment_kind: "image" | "gif" | null;
  created_at: string;
};

type Attachment = { url: string; kind: "image" | "gif" };
type Result = { ok: true } | { ok: false; error: string };

const userId = ref<string | null>(null);
const list = ref<GroupRow[]>([]);
const messages = ref<Record<number, GroupMessage[]>>({});
const members = ref<Record<number, GroupMember[]>>({});
const names = ref<Record<string, string>>({}); // кэш ников, чтобы подписывать и бывших участников
const activeId = ref<number | null>(null);
const chatFailed = ref(false);

// окно «Создать группу»: открыто ли и кто выбран заранее
const createOpen = ref(false);
const createSeed = ref<string | null>(null);

let channel: RealtimeChannel | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

const active = computed(() => list.value.find((g) => g.id === activeId.value) ?? null);
const unreadTotal = computed(() => list.value.reduce((s, g) => s + Number(g.unread), 0));
const activeMembers = computed(() => (activeId.value ? members.value[activeId.value] ?? [] : []));
const amAdmin = computed(() => active.value?.my_role === "admin");
const amOwner = computed(() => !!active.value && active.value.created_by === userId.value);

function sortList() {
  list.value.sort((a, b) =>
    (b.last_at ?? "").localeCompare(a.last_at ?? "") || b.id - a.id,
  );
}

async function refresh() {
  if (!userId.value) return;
  const { data, error } = await supabase.rpc("groups_overview");
  if (error) {
    console.error("groups_overview:", error.message);
    return;
  }
  list.value = ((data ?? []) as GroupRow[]).map((g) => ({
    ...g,
    member_count: Number(g.member_count),
    unread: Number(g.unread),
  }));
  // группу удалили или нас из неё убрали
  if (activeId.value && !list.value.some((g) => g.id === activeId.value)) close();
}

function refreshSoon() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    await refresh();
    if (activeId.value) await loadMembers(activeId.value);
  }, 400);
}

async function loadMembers(gid: number) {
  const { data, error } = await supabase.rpc("get_group_members", { p_group: gid });
  if (error) {
    console.error("get_group_members:", error.message);
    return;
  }
  const rows = (data ?? []) as GroupMember[];
  members.value[gid] = rows;
  for (const m of rows) names.value[m.user_id] = m.nickname;
}

async function loadMessages(gid: number) {
  const { data, error } = await supabase
    .from("group_messages")
    .select("*")
    .eq("group_id", gid)
    .order("created_at", { ascending: false })
    .limit(150);
  if (error) {
    console.error("group_messages:", error.message);
    chatFailed.value = true;
    return;
  }
  messages.value[gid] = ((data ?? []) as GroupMessage[]).reverse();
  chatFailed.value = false;
}

async function markRead(gid: number) {
  const row = list.value.find((g) => g.id === gid);
  if (row) row.unread = 0;
  await supabase.rpc("mark_group_read", { p_group: gid });
}

async function open(gid: number) {
  activeId.value = gid;
  chatFailed.value = false;
  await Promise.all([loadMembers(gid), loadMessages(gid)]);
  await markRead(gid);
}

function close() {
  activeId.value = null;
}

async function resync() {
  if (!userId.value) return;
  await refresh();
  const gid = activeId.value;
  if (!gid) return;
  await Promise.all([loadMembers(gid), loadMessages(gid)]);
  await markRead(gid);
}

function nameOf(uid: string): string {
  return names.value[uid] ?? t("Бывший участник");
}

function previewOf(m: GroupMessage) {
  return callLogPreview(m.body) || m.body || (m.attachment_kind === "gif" ? "GIF" : t("Фото"));
}

function pushMessage(m: GroupMessage) {
  const me = userId.value;
  if (!me) return;
  const row = list.value.find((g) => g.id === m.group_id);
  if (!row) {
    // нас только что добавили в группу, которой ещё нет в списке
    refreshSoon();
    return;
  }
  const arr = messages.value[m.group_id];
  if (arr) {
    if (!arr.some((x) => x.id === m.id)) arr.push(m);
  } else if (activeId.value === m.group_id) {
    messages.value[m.group_id] = [m];
  }
  row.last_body = previewOf(m);
  row.last_at = m.created_at;
  sortList();
  if (m.sender !== me) {
    if (activeId.value === m.group_id) markRead(m.group_id);
    else row.unread = Number(row.unread) + 1;
  }
}

async function send(gid: number, body: string, attachment?: Attachment): Promise<Result> {
  const me = userId.value;
  if (!me) return { ok: false, error: t("Нет входа в аккаунт") };
  const text = body.trim();
  if (!text && !attachment) return { ok: false, error: t("Пустое сообщение") };
  const { data, error } = await supabase
    .from("group_messages")
    .insert({
      group_id: gid,
      sender: me,
      body: text,
      attachment_url: attachment?.url ?? null,
      attachment_kind: attachment?.kind ?? null,
    })
    .select()
    .single();
  if (error) return { ok: false, error: error.message };
  pushMessage(data as GroupMessage);
  bumpStat("messages");
  return { ok: true };
}

// ---------- Управление группой (все проверки прав делает сервер) ----------
async function call(fn: string, args: Record<string, unknown>): Promise<Result> {
  const { error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, error: error.message };
  await refresh();
  if (activeId.value) await loadMembers(activeId.value);
  return { ok: true };
}

async function create(
  name: string,
  memberIds: string[],
): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  const { data, error } = await supabase.rpc("create_group", {
    p_name: name,
    p_members: memberIds,
  });
  if (error) return { ok: false, error: error.message };
  await refresh();
  return { ok: true, id: Number(data) };
}

const addMembers = (gid: number, ids: string[]) =>
  call("add_group_members", { p_group: gid, p_users: ids });
const removeMember = (gid: number, uid: string) =>
  call("remove_group_member", { p_group: gid, p_user: uid });
const setAdmin = (gid: number, uid: string, admin: boolean) =>
  call("set_group_admin", { p_group: gid, p_user: uid, p_admin: admin });
const rename = (gid: number, name: string) => call("rename_group", { p_group: gid, p_name: name });

// ---------- Иконка группы ----------
const ICON_SIZE = 256;

// квадратная обрезка по центру и сжатие до 256x256 (webp), чтобы файл был лёгким
async function squareIcon(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const canvas = document.createElement("canvas");
  canvas.width = ICON_SIZE;
  canvas.height = ICON_SIZE;
  const c = canvas.getContext("2d");
  if (!c) throw new Error("canvas");
  c.drawImage(
    bmp,
    (bmp.width - side) / 2,
    (bmp.height - side) / 2,
    side,
    side,
    0,
    0,
    ICON_SIZE,
    ICON_SIZE,
  );
  bmp.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob"))), "image/webp", 0.88),
  );
}

async function setIcon(gid: number, file: File): Promise<Result> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
    return { ok: false, error: t("Выберите картинку PNG, JPG, WEBP или GIF") };
  }
  if (file.size > 10 * 1024 * 1024) return { ok: false, error: t("Файл слишком большой (максимум 10 МБ)") };
  let blob: Blob;
  try {
    blob = await squareIcon(file);
  } catch {
    return { ok: false, error: t("Не удалось обработать картинку") };
  }
  const path = `${gid}/${Date.now()}.webp`;
  const up = await supabase.storage.from("group-icons").upload(path, blob, {
    contentType: "image/webp",
    cacheControl: "31536000",
  });
  if (up.error) return { ok: false, error: up.error.message };
  const url = supabase.storage.from("group-icons").getPublicUrl(path).data.publicUrl;
  const res = await call("set_group_icon", { p_group: gid, p_url: url });
  if (!res.ok) void supabase.storage.from("group-icons").remove([path]);
  return res;
}

async function removeIcon(gid: number): Promise<Result> {
  return call("set_group_icon", { p_group: gid, p_url: null });
}

async function leave(gid: number): Promise<Result> {
  const res = await call("leave_group", { p_group: gid });
  if (res.ok && activeId.value === gid) close();
  return res;
}

// ---------- Окно создания ----------
function openCreate(seedFriendId?: string) {
  createSeed.value = seedFriendId ?? null;
  createOpen.value = true;
}
function closeCreate() {
  createOpen.value = false;
  createSeed.value = null;
}

// ---------- Жизненный цикл (вызывается из friends.start / friends.stop) ----------
function start(id: string) {
  if (userId.value === id) return;
  stop();
  userId.value = id;
  refresh();

  channel = supabase
    .channel(`nexus-groups-${id}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "group_messages" }, (p) =>
      pushMessage(p.new as GroupMessage),
    )
    .on("postgres_changes", { event: "*", schema: "public", table: "chat_group_members" }, () =>
      refreshSoon(),
    )
    .on("postgres_changes", { event: "*", schema: "public", table: "chat_groups" }, () =>
      refreshSoon(),
    )
    .subscribe();
}

function stop() {
  const ch = channel;
  channel = null;
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = null;
  userId.value = null;
  list.value = [];
  messages.value = {};
  members.value = {};
  names.value = {};
  activeId.value = null;
  chatFailed.value = false;
  createOpen.value = false;
  createSeed.value = null;
  if (ch) void supabase.removeChannel(ch);
}

export const groupChats = {
  list,
  messages,
  members,
  activeId,
  chatFailed,
  active,
  activeMembers,
  amAdmin,
  amOwner,
  unreadTotal,
  createOpen,
  createSeed,
  start,
  stop,
  refresh,
  resync,
  open,
  close,
  send,
  create,
  addMembers,
  removeMember,
  setAdmin,
  rename,
  setIcon,
  removeIcon,
  leave,
  nameOf,
  openCreate,
  closeCreate,
};