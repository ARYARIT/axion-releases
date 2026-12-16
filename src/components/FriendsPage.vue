<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  Check,
  ImagePlus,
  MessageCircle,
  Phone,
  Send,
  Smile,
  UserMinus,
  UserPlus,
  UsersRound,
  Gamepad2,
  Plus,
  Settings,
  X,
} from "@lucide/vue";
import EmojiPicker from "./EmojiPicker.vue";
import GifPicker from "./GifPicker.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import { friends, lastSeen, presenceOf } from "../lib/friends";
import PlayingBadge from "./PlayingBadge.vue";
import type { Attachment, ChatMessage, FoundUser, FriendRow } from "../lib/friends";
import { openProfile } from "../lib/publicProfile";
import GroupMembersPanel from "./GroupMembersPanel.vue";
import GroupAvatar from "./GroupAvatar.vue";
import UserAvatar from "./UserAvatar.vue";
import StyledName from "./StyledName.vue";
import StatusBubble from "./StatusBubble.vue";
import SoundtrackChip from "./SoundtrackChip.vue";
import CallPanel from "./CallPanel.vue";
import { groupChats } from "../lib/groupChats";
import { calls } from "../lib/calls";
import { callLayout } from "../lib/callLayout";
import { callLogPreview, formatCallDuration, isCallLog, parseCallLog } from "../lib/callLog";
import { gameCardPreview, parseGameCard } from "../lib/gameInviteMsg";
import { gameInvites } from "../lib/gameInvites";
import GameInviteCard from "./GameInviteCard.vue";
import { t, tp, intlLocale } from "../lib/i18n";
import { net, networkMessage } from "../lib/network";
import NetworkNotice from "./NetworkNotice.vue";

const emit = defineEmits<{
  (e: "toast", text: string): void;
}>();

type ConfirmState = {
  title: string;
  message: string;
  confirmText: string;
  danger: boolean;
  resolve: (value: boolean) => void;
};
const confirmState = ref<ConfirmState | null>(null);

function askConfirm(options: { title: string; message: string; confirmText: string; danger?: boolean }) {
  return new Promise<boolean>((resolve) => {
    confirmState.value?.resolve(false);
    confirmState.value = { ...options, danger: options.danger ?? false, resolve };
  });
}

function answerConfirm(value: boolean) {
  const state = confirmState.value;
  confirmState.value = null;
  state?.resolve(value);
}

const { accepted, incoming, outgoing, messages, activeFriendId } = friends;
const { list: groupList, active: activeGroup, activeId: activeGroupId, unreadTotal: groupUnread } = groupChats;

const mode = ref<"list" | "add">("list");
const tab = ref<"friends" | "requests" | "groups">("friends");
const filter = ref("");

const filteredFriends = computed(() => {
  const q = filter.value.trim().toLowerCase();
  return accepted.value.filter((r) => !q || r.nickname.toLowerCase().includes(q));
});
const groups = computed(() => {
  const playing: FriendRow[] = [];
  const online: FriendRow[] = [];
  const offline: FriendRow[] = [];
  for (const r of filteredFriends.value) {
    const p = presenceOf(r);
    (p === "playing" ? playing : p === "offline" ? offline : online).push(r);
  }
  const byName = (a: FriendRow, b: FriendRow) => a.nickname.localeCompare(b.nickname, intlLocale());
  offline.sort((a, b) => (b.seen_at ?? "").localeCompare(a.seen_at ?? ""));
  return [
    { id: "playing", title: t("Играют"), items: playing.sort(byName) },
    { id: "online", title: t("В сети"), items: online.sort(byName) },
    { id: "offline", title: t("Не в сети"), items: offline },
  ].filter((g) => g.items.length);
});

const palette = ["#c9a227", "#6fa3d8", "#a77de0", "#68bb5d", "#df6055", "var(--accent)"];
function tint(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}

function statusText(r: FriendRow) {
  switch (presenceOf(r)) {
    case "playing":
      return t("В сети");
    case "online":
      return t("В сети");
    case "away":
      return t("Неактивен");
    case "busy":
      return t("Не беспокоить");
    default:
      return lastSeen(r);
  }
}

// ---------- Добавление по коду ----------
const query = ref("");
const results = ref<FoundUser[]>([]);
const searching = ref(false);
const searched = ref(false);
const myCode = friends.myCode;
const copied = ref(false);

const normCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const formatCode = (c: string) => (c ? `${c.slice(0, 4)}-${c.slice(4)}` : "········");

function onCodeInput() {
  const n = normCode(query.value).slice(0, 8);
  query.value = n.length > 4 ? `${n.slice(0, 4)}-${n.slice(4)}` : n;
  results.value = [];
  searched.value = false;
  if (n.length === 8) findByCode();
}

async function findByCode() {
  const n = normCode(query.value);
  if (n.length !== 8 || searching.value) return;
  searching.value = true;
  const user = await friends.findByCode(n);
  searching.value = false;
  if (!user && !net.online) {
    emit("toast", networkMessage());
    return;
  }
  results.value = user ? [user] : [];
  searched.value = true;
}

async function copyMyCode() {
  if (!myCode.value) return;
  try {
    await navigator.clipboard.writeText(formatCode(myCode.value));
    copied.value = true;
    setTimeout(() => (copied.value = false), 1500);
  } catch {
    emit("toast", t("Не удалось скопировать код"));
  }
}

async function resetMyCode() {
  const ok = await askConfirm({
    title: t("Сбросить код?"),
    message: t("Старый код перестанет работать, а друзья останутся в списке."),
    confirmText: t("Сбросить"),
  });
  if (!ok) return;
  const res = await friends.resetMyCode();
  emit("toast", res.ok ? t("Новый код создан") : res.error);
}

function relation(u: FoundUser): "friend" | "sent" | "incoming" | "none" {
  const r = friends.rows.value.find((x) => x.friend_id === u.id);
  if (!r) return "none";
  if (r.status === "accepted") return "friend";
  return r.incoming ? "incoming" : "sent";
}

async function addFriend(u: FoundUser) {
  const res = await friends.sendRequest(u.id);
  emit("toast", res.ok ? t("Заявка отправлена: {name}", { name: u.nickname }) : res.error);
}

async function answer(r: FriendRow, accept: boolean) {
  const res = await friends.respond(r.friendship_id, accept);
  if (!res.ok) emit("toast", res.error);
  else if (accept) emit("toast", t("{name} теперь у вас в друзьях", { name: r.nickname }));
}

const activeRow = computed(() => accepted.value.find((r) => r.friend_id === activeFriendId.value) ?? null);
type AnyMessage = Pick<ChatMessage, "id" | "sender" | "body" | "attachment_url" | "attachment_kind" | "created_at">;
const list = computed<AnyMessage[]>(() => {
  if (activeGroupId.value) return groupChats.messages.value[activeGroupId.value] ?? [];
  return activeFriendId.value ? messages.value[activeFriendId.value] ?? [] : [];
});
const chatOpen = computed(() => !!activeRow.value || !!activeGroup.value);
const chatFailed = computed(() =>
  activeGroupId.value ? groupChats.chatFailed.value : friends.chatFailed.value,
);
const chatRetrying = ref(false);

async function reloadChat() {
  if (chatRetrying.value) return;
  chatRetrying.value = true;
  try {
    if (activeGroupId.value) await groupChats.resync();
    else await friends.resync();
  } finally {
    chatRetrying.value = false;
  }
}
const me = friends.userId;

const items = computed(() => {
  const out: ({ type: "day"; key: string; label: string } | { type: "msg"; key: number; m: AnyMessage; first: boolean })[] = [];
  let lastDay = "";
  // серия: один автор подряд и меньше 5 минут между сообщениями; новый день серию прерывает
  let prev: AnyMessage | null = null;
  for (const m of list.value) {
    const d = new Date(m.created_at);
    const day = d.toDateString();
    if (day !== lastDay) {
      lastDay = day;
      const today = new Date();
      const yest = new Date(Date.now() - 86400000);
      const label =
        day === today.toDateString()
          ? t("Сегодня")
          : day === yest.toDateString()
            ? t("Вчера")
            : d.toLocaleDateString(intlLocale(), { day: "numeric", month: "long" });
      out.push({ type: "day", key: `d-${day}`, label });
      prev = null;
    }
    const first =
      !prev || prev.sender !== m.sender || new Date(m.created_at).getTime() - new Date(prev.created_at).getTime() >= 5 * 60 * 1000;
    out.push({ type: "msg", key: m.id, m, first });
    prev = m;
  }
  return out;
});

const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString(intlLocale(), { hour: "2-digit", minute: "2-digit" });

const scroller = ref<HTMLElement | null>(null);
function toBottom() {
  nextTick(() => {
    if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight;
  });
}
watch(() => list.value.length, toBottom);

async function openChat(r: FriendRow) {
  mode.value = "list";
  popover.value = null;
  groupChats.close();
  await friends.open(r.friend_id);
  toBottom();
  nextTick(() => input.value?.focus());
}

async function openGroup(id: number) {
  mode.value = "list";
  popover.value = null;
  friends.close();
  await groupChats.open(id);
  toBottom();
  nextTick(() => input.value?.focus());
}

const membersOpen = ref(false);

// открыта может быть только одна беседа: либо друг, либо группа
watch(activeGroupId, (id) => {
  if (id) {
    tab.value = "groups";
    mode.value = "list";
    friends.close();
  } else {
    membersOpen.value = false;
  }
});
watch(activeFriendId, (id) => {
  if (!id) return;
  groupChats.close();
  if (tab.value === "groups") tab.value = "friends";
});

// запись о звонке в чате: рисуем карточку вместо текста
function callCard(body: string | null) {
  if (!isCallLog(body)) return [];
  const log = parseCallLog(body);
  if (!log) return [{ title: t("Звонок"), sub: "", missed: false }];
  const who = log.by === me.value ? t("вы") : log.n;
  const ended = activeGroup.value ? t("Звонок в группе завершён") : t("Звонок завершён");
  return log.a
    ? [{ title: ended, sub: t("Начал(а): {who}. Длился {dur}", { who, dur: formatCallDuration(log.e - log.s) }), missed: false }]
    : [{ title: log.by === me.value ? t("Никто не ответил") : t("Пропущенный звонок"), sub: t("Начал(а): {who}", { who }), missed: true }];
}
function lastPreview(body: string | null) {
  return callLogPreview(body) ?? (gameCardPreview(body) || body);
}

// приглашение в игру: вместо текста рисуем карточку
const isGameCard = (body: string | null) => !!parseGameCard(body);
const authorOf = (sender: string) => (activeGroup.value ? groupChats.nameOf(sender) : (activeRow.value?.nickname ?? ""));

// Хост: открыть игру для друзей (они смогут зайти без приглашения) или закрыть
async function toggleOpen() {
  const next = !gameInvites.mine.value?.open_to_friends;
  const r = await gameInvites.setOpen(next);
  emit("toast", r.ok ? (next ? t("Друзья могут зайти без приглашения") : t("Игра закрыта для друзей")) : r.error || t("Не удалось изменить"));
}

// Гость: зайти в открытую игру друга
async function joinFriend(friendId: string) {
  emit("toast", t("Готовлю игру…"));
  const r = await gameInvites.join(friendId);
  emit("toast", r.ok ? t("Запускаем игру…") : r.error || t("Не удалось присоединиться"));
}

async function inviteToGame() {
  if (!gameInvites.canInvite.value) {
    emit("toast", gameInvites.inviteHint.value || t("Сначала запусти игру в сборке"));
    return;
  }
  const r = activeGroup.value
    ? await gameInvites.inviteGroup(activeGroup.value.id)
    : activeRow.value
      ? await gameInvites.invite(activeRow.value.friend_id)
      : null;
  if (r) emit("toast", r.ok ? t("Приглашение отправлено") : r.error || t("Не удалось пригласить"));
}

function memberLabel(n: number) {
  return tp("{n} участник|{n} участника|{n} участников", n);
}

async function removeActive() {
  const r = activeRow.value;
  if (!r) return;
  const ok = await askConfirm({
    title: t("Удалить из друзей?"),
    message: t("{name} пропадёт из вашего списка друзей. Чтобы снова переписываться, его нужно будет добавить заново.", { name: r.nickname }),
    confirmText: t("Удалить"),
    danger: true,
  });
  if (!ok) return;
  const res = await friends.removeFriend(r.friendship_id);
  if (!res.ok) emit("toast", res.error);
  else friends.close();
}

const text = ref("");
const input = ref<HTMLTextAreaElement | null>(null);
const popover = ref<"emoji" | "gif" | null>(null);
const busy = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);
const dragging = ref(false);
const preview = ref<string | null>(null);

function autosize() {
  const el = input.value;
  if (!el) return;
  el.style.height = "auto";
  el.style.height = Math.min(el.scrollHeight, 120) + "px";
}

async function sendMsg(body: string, attachment?: Attachment) {
  if (activeGroupId.value) return groupChats.send(activeGroupId.value, body, attachment);
  if (activeFriendId.value) return friends.send(activeFriendId.value, body, attachment);
  return { ok: false as const, error: t("Чат не выбран") };
}

async function submit() {
  const body = text.value;
  if (!chatOpen.value || !body.trim()) return;
  text.value = "";
  nextTick(autosize);
  const res = await sendMsg(body);
  if (!res.ok) {
    text.value = body;
    emit("toast", res.error);
  }
  toBottom();
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    submit();
  }
}

function insertEmoji(emoji: string) {
  const el = input.value;
  if (!el) {
    text.value += emoji;
    return;
  }
  const start = el.selectionStart ?? text.value.length;
  const end = el.selectionEnd ?? start;
  text.value = text.value.slice(0, start) + emoji + text.value.slice(end);
  nextTick(() => {
    el.focus();
    el.setSelectionRange(start + emoji.length, start + emoji.length);
    autosize();
  });
}

async function sendFile(file: File) {
  if (!chatOpen.value) return;
  busy.value = true;
  const up = await friends.uploadImage(file);
  if (!up.ok) {
    emit("toast", up.error);
    busy.value = false;
    return;
  }
  const res = await sendMsg("", up.attachment);
  if (!res.ok) emit("toast", res.error);
  busy.value = false;
  toBottom();
}

function onFilePick(e: Event) {
  const el = e.target as HTMLInputElement;
  const file = el.files?.[0];
  if (file) sendFile(file);
  el.value = "";
}

function onPaste(e: ClipboardEvent) {
  const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
  if (file) {
    e.preventDefault();
    sendFile(file);
  }
}

function onDrop(e: DragEvent) {
  dragging.value = false;
  const file = [...(e.dataTransfer?.files ?? [])].find((f) => f.type.startsWith("image/"));
  if (file && chatOpen.value) sendFile(file);
}

async function sendGif(g: { url: string }) {
  popover.value = null;
  if (!chatOpen.value) return;
  const res = await sendMsg("", { url: g.url, kind: "gif" });
  if (!res.ok) emit("toast", res.error);
  toBottom();
}

function onDocDown(e: MouseEvent) {
  if (popover.value && !(e.target as HTMLElement).closest(".fr-compose")) popover.value = null;
}
function onDocKey(e: KeyboardEvent) {
  if (e.key === "Escape") {
    if (preview.value) preview.value = null;
    else popover.value = null;
  }
}

// окно звонка, закреплённое сверху чата, показываем только пока открыта эта страница
const callDocked = computed(() => !!calls.current.value && callLayout.dock.value === "chat");

onMounted(async () => {
  callLayout.chatHostMounted.value = true;
  document.addEventListener("mousedown", onDocDown);
  document.addEventListener("keydown", onDocKey);
  friends.loadMyCode();
  groupChats.refresh();
  if (activeGroupId.value) tab.value = "groups";
  await friends.refresh();
  const unread = accepted.value.find((r) => Number(r.unread) > 0);
  if (unread && !activeFriendId.value && !activeGroupId.value) openChat(unread);
});
onBeforeUnmount(() => {
  callLayout.chatHostMounted.value = false;
  document.removeEventListener("mousedown", onDocDown);
  document.removeEventListener("keydown", onDocKey);
  friends.close();
  groupChats.close();
});
</script>

<template>
  <div class="fr">
    <aside class="fr-side">
      <header class="fr-side-head">
        <h1>{{ t("Друзья") }}</h1>
        <button
          type="button"
          class="fr-add"
          :class="{ on: mode === 'add' }"
          @click="mode = mode === 'add' ? 'list' : 'add'"
        >
          <component :is="mode === 'add' ? X : UserPlus" :size="16" />
          {{ mode === "add" ? t("Закрыть") : t("Добавить") }}
        </button>
      </header>

      <div v-if="gameInvites.canInvite.value" class="fr-open">
        <span>{{ t("Игра открыта для друзей") }}</span>
        <button
          type="button"
          class="fr-switch"
          :class="{ on: gameInvites.mine.value?.open_to_friends }"
          role="switch"
          :aria-checked="!!gameInvites.mine.value?.open_to_friends"
          :title="t('Друзья смогут зайти без приглашения')"
          @click="toggleOpen"
        >
          <i></i>
        </button>
      </div>

      <section v-if="mode === 'add'" class="fr-addbox">
        <div class="fr-mycode">
          <span>{{ t("Ваш код") }}</span>
          <div class="fr-mycode-row">
            <strong>{{ formatCode(myCode) }}</strong>
            <button type="button" class="fr-btn" :disabled="!myCode" @click="copyMyCode">
              {{ copied ? t("Скопировано") : t("Копировать") }}
            </button>
          </div>
          <small>
            {{ t("Отправьте код другу, и он сможет вас добавить. Если код попал не туда,") }}
            <button type="button" class="fr-link" @click="resetMyCode">{{ t("сбросьте его") }}</button>{{ t(".") }}
          </small>
        </div>

        <label for="fr-code">{{ t("Код друга") }}</label>
        <input
          id="fr-code"
          v-model="query"
          type="text"
          placeholder="XXXX-XXXX"
          autocomplete="off"
          spellcheck="false"
          @input="onCodeInput"
          @keydown.enter.prevent="findByCode"
        />
        <p v-if="searching" class="fr-hint">{{ t("Ищем…") }}</p>
        <p v-else-if="searched && !results.length" class="fr-hint">{{ t("Игрок с таким кодом не найден. Проверьте код.") }}</p>
        <ul v-if="results.length" class="fr-results">
          <li v-for="u in results" :key="u.id">
            <span class="fr-ava" role="button" :title="t('Открыть профиль')" :style="{ background: tint(u.nickname) }" @click="openProfile(u.id)"><UserAvatar :user-id="u.id" :name="u.nickname" /></span>
            <span class="fr-nick"><StyledName :user-id="u.id" :name="u.nickname" still /></span>
            <span v-if="relation(u) === 'friend'" class="fr-tag">{{ t("Друг") }}</span>
            <span v-else-if="relation(u) === 'sent'" class="fr-tag">{{ t("Заявка отправлена") }}</span>
            <button v-else type="button" class="fr-btn" @click="addFriend(u)">
              {{ relation(u) === "incoming" ? t("Принять") : t("Добавить") }}
            </button>
          </li>
        </ul>
      </section>

      <template v-else>
        <div class="fr-tabs" role="tablist">
          <button type="button" role="tab" :aria-selected="tab === 'friends'" :class="{ on: tab === 'friends' }" @click="tab = 'friends'">
            {{ t("Друзья") }} <b>{{ accepted.length }}</b>
          </button>
          <button type="button" role="tab" :aria-selected="tab === 'requests'" :class="{ on: tab === 'requests' }" @click="tab = 'requests'">
            {{ t("Заявки") }} <b :class="{ hot: incoming.length }">{{ incoming.length }}</b>
          </button>
          <button type="button" role="tab" :aria-selected="tab === 'groups'" :class="{ on: tab === 'groups' }" @click="tab = 'groups'">
            {{ t("Группы") }} <b :class="{ hot: groupUnread }">{{ groupUnread || groupList.length }}</b>
          </button>
        </div>

        <template v-if="tab === 'friends'">
          <input v-if="accepted.length > 6" v-model="filter" class="fr-filter" type="search" :placeholder="t('Поиск среди друзей')" />
          <div v-if="accepted.length" class="fr-list">
            <template v-for="g in groups" :key="g.id">
              <p class="fr-group">{{ g.title }} <b>{{ g.items.length }}</b></p>
              <button
                v-for="r in g.items"
                :key="r.friend_id"
                type="button"
                class="fr-row"
                :class="{ sel: activeFriendId === r.friend_id, off: g.id === 'offline' }"
                @click="openChat(r)"
              >
                <span class="fr-ava" role="button" :title="t('Открыть профиль')" :style="{ background: tint(r.nickname) }" @click.stop="openProfile(r.friend_id)">
                  <UserAvatar :user-id="r.friend_id" :name="r.nickname" />
                  <i class="fr-dot" :class="presenceOf(r)"></i>
                </span>
                <span class="fr-info">
                  <span class="fr-nick"><StyledName :user-id="r.friend_id" :name="r.nickname" still /></span>
                  <small :class="{ play: presenceOf(r) === 'playing' }">{{ statusText(r) }}</small>
                  <PlayingBadge v-if="presenceOf(r) === 'playing'" :raw="r.playing" compact />
                  <StatusBubble :user-id="r.friend_id" inline />
                  <SoundtrackChip :user-id="r.friend_id" />
                </span>
                <span v-if="gameInvites.openSessionOf(r.friend_id)" class="fr-join" role="button" :title="t('Присоединиться к игре')" @click.stop="joinFriend(r.friend_id)">{{ t("Играть") }}</span>
                <span v-if="Number(r.unread) > 0" class="fr-unread">{{ r.unread }}</span>
              </button>
            </template>
            <p v-if="!groups.length" class="fr-hint">{{ t("Никого не нашли") }}</p>
          </div>
          <div v-else class="fr-noone">
            <UsersRound :size="34" :stroke-width="1.6" />
            <p>{{ t("Друзей пока нет") }}</p>
            <button type="button" class="fr-btn" @click="mode = 'add'">{{ t("Найти друга") }}</button>
          </div>
        </template>

        <div v-else-if="tab === 'requests'" class="fr-list">
          <p class="fr-group">{{ t("Входящие") }} <b>{{ incoming.length }}</b></p>
          <p v-if="!incoming.length" class="fr-hint">{{ t("Новых заявок нет") }}</p>
          <div v-for="r in incoming" :key="r.friendship_id" class="fr-req">
            <span class="fr-ava" role="button" :title="t('Открыть профиль')" :style="{ background: tint(r.nickname) }" @click="openProfile(r.friend_id)"><UserAvatar :user-id="r.friend_id" :name="r.nickname" /></span>
            <span class="fr-nick"><StyledName :user-id="r.friend_id" :name="r.nickname" still /></span>
            <button type="button" class="fr-icon ok" :title="t('Принять')" :aria-label="t('Принять')" @click="answer(r, true)"><Check :size="16" /></button>
            <button type="button" class="fr-icon no" :title="t('Отклонить')" :aria-label="t('Отклонить')" @click="answer(r, false)"><X :size="16" /></button>
          </div>

          <p v-if="outgoing.length" class="fr-group">{{ t("Отправленные") }} <b>{{ outgoing.length }}</b></p>
          <div v-for="r in outgoing" :key="r.friendship_id" class="fr-req">
            <span class="fr-ava" role="button" :title="t('Открыть профиль')" :style="{ background: tint(r.nickname) }" @click="openProfile(r.friend_id)"><UserAvatar :user-id="r.friend_id" :name="r.nickname" /></span>
            <span class="fr-nick"><StyledName :user-id="r.friend_id" :name="r.nickname" still /></span>
            <button type="button" class="fr-btn ghost" @click="answer(r, false)">{{ t("Отменить") }}</button>
          </div>
        </div>

        <div v-else class="fr-list">
          <button type="button" class="fr-btn fr-newgroup" @click="groupChats.openCreate()">
            <Plus :size="16" /> {{ t("Новая группа") }}
          </button>
          <button
            v-for="g in groupList"
            :key="g.id"
            type="button"
            class="fr-row"
            :class="{ sel: activeGroupId === g.id }"
            @click="openGroup(g.id)"
          >
            <GroupAvatar :name="g.name" :icon-url="g.icon_url" :size="38" />
            <span class="fr-info">
              <span class="fr-nick">{{ g.name }}</span>
              <small>{{ lastPreview(g.last_body) || memberLabel(g.member_count) }}</small>
            </span>
            <span v-if="Number(g.unread) > 0" class="fr-unread">{{ g.unread }}</span>
          </button>
          <div v-if="!groupList.length" class="fr-noone">
            <UsersRound :size="34" :stroke-width="1.6" />
            <p>{{ t("Групп пока нет") }}</p>
            <small>{{ t("Откройте профиль друга и нажмите «Создать группу»") }}</small>
          </div>
        </div>
      </template>
    </aside>

    <section
      class="fr-chat"
      :class="{ drag: dragging }"
      @dragover.prevent="dragging = chatOpen"
      @dragleave="dragging = false"
      @drop.prevent="onDrop"
    >
      <!-- звонок закреплён сверху чата, как в Discord -->
      <CallPanel v-if="callDocked" docked />

      <template v-if="activeRow || activeGroup">
        <header v-if="activeRow" :key="activeRow.friend_id" class="fr-chat-head">
          <span class="fr-ava big" role="button" :title="t('Открыть профиль')" :style="{ background: tint(activeRow.nickname) }" @click="openProfile(activeRow.friend_id)">
            <UserAvatar :user-id="activeRow.friend_id" :name="activeRow.nickname" />
            <i class="fr-dot" :class="presenceOf(activeRow)"></i>
          </span>
          <div class="fr-chat-title">
            <strong><StyledName :user-id="activeRow.friend_id" :name="activeRow.nickname" /></strong>
            <small :class="{ play: presenceOf(activeRow) === 'playing' }">{{ statusText(activeRow) }}</small>
            <PlayingBadge v-if="presenceOf(activeRow) === 'playing'" :raw="activeRow.playing" compact />
            <StatusBubble :user-id="activeRow.friend_id" inline />
            <SoundtrackChip :user-id="activeRow.friend_id" />
          </div>
          <button type="button" class="fr-icon ok" :title="t('Позвонить')" :aria-label="t('Позвонить')" @click="calls.callFriend(activeRow.friend_id, activeRow.nickname)">
            <Phone :size="17" />
          </button>
          <button type="button" class="fr-icon ok" :class="{ off: !gameInvites.canInvite.value }" :title="t('Пригласить в игру')" :aria-label="t('Пригласить в игру')" @click="inviteToGame">
            <Gamepad2 :size="17" />
          </button>
          <button type="button" class="fr-icon no" :title="t('Удалить из друзей')" :aria-label="t('Удалить из друзей')" @click="removeActive">
            <UserMinus :size="17" />
          </button>
        </header>
        <header v-else-if="activeGroup" :key="'g' + activeGroup.id" class="fr-chat-head">
          <GroupAvatar :name="activeGroup.name" :icon-url="activeGroup.icon_url" :size="46" />
          <div class="fr-chat-title">
            <strong>{{ activeGroup.name }}</strong>
            <small>{{ activeGroup.my_role === "admin" ? t("{members} · вы админ", { members: memberLabel(activeGroup.member_count) }) : memberLabel(activeGroup.member_count) }}</small>
          </div>
          <button type="button" class="fr-icon ok" :title="t('Позвонить в группу')" :aria-label="t('Позвонить в группу')" @click="calls.callGroup(activeGroup.id)">
            <Phone :size="17" />
          </button>
          <button type="button" class="fr-icon ok" :class="{ off: !gameInvites.canInvite.value }" :title="t('Пригласить в игру')" :aria-label="t('Пригласить в игру')" @click="inviteToGame">
            <Gamepad2 :size="17" />
          </button>
          <button type="button" class="fr-icon" :title="t('Участники и настройки')" :aria-label="t('Участники и настройки')" @click="membersOpen = true">
            <Settings :size="17" />
          </button>
        </header>

        <div ref="scroller" class="fr-messages">
          <NetworkNotice
            v-if="chatFailed && !items.length"
            class="fr-netfail"
            :message="t('Не удалось загрузить сообщения. Проверьте подключение и попробуйте снова.')"
            :busy="chatRetrying"
            @retry="reloadChat"
          />
          <div v-else-if="!items.length" class="fr-startchat">
            <MessageCircle :size="34" :stroke-width="1.6" />
            <p>{{ t("Напишите первое сообщение") }}</p>
            <small>{{ t("Можно отправить смайлик, фото или GIF") }}</small>
          </div>
          <template v-for="it in items" :key="it.key">
            <div v-if="it.type === 'day'" class="fr-day">{{ it.label }}</div>
            <div
              v-else
              class="fr-msg"
              :class="{ mine: it.m.sender === me, grp: activeGroup && it.m.sender !== me, cont: activeGroup && !it.first }"
            >
              <template v-if="activeGroup && it.m.sender !== me">
                <span
                  v-if="it.first"
                  class="fr-ava sm"
                  role="button"
                  :title="t('Открыть профиль')"
                  :style="{ background: tint(groupChats.nameOf(it.m.sender)) }"
                  @click="openProfile(it.m.sender)"
                >
                  <UserAvatar :user-id="it.m.sender" :name="groupChats.nameOf(it.m.sender)" />
                </span>
                <span v-else class="fr-gsp" aria-hidden="true"></span>
              </template>
              <div class="fr-bubble" :class="{ gc: isGameCard(it.m.body) }">
                <button
                  v-if="activeGroup && it.m.sender !== me && it.first"
                  type="button"
                  class="fr-sender"
                  :style="{ color: tint(groupChats.nameOf(it.m.sender)) }"
                  @click="openProfile(it.m.sender)"
                >
                  <StyledName :user-id="it.m.sender" :name="groupChats.nameOf(it.m.sender)" still />
                </button>
                <img
                  v-if="it.m.attachment_url"
                  class="fr-img"
                  :src="it.m.attachment_url"
                  :alt="t('Вложение')"
                  loading="lazy"
                  @click="preview = it.m.attachment_url"
                  @load="toBottom"
                />
                <div v-for="c in callCard(it.m.body)" :key="'call'" class="fr-calllog" :class="{ missed: c.missed }">
                  <Phone :size="18" />
                  <span>
                    <strong>{{ c.title }}</strong>
                    <small v-if="c.sub">{{ c.sub }}</small>
                  </span>
                </div>
                <GameInviteCard
                  v-if="isGameCard(it.m.body)"
                  :body="it.m.body"
                  :mine="it.m.sender === me"
                  :author="authorOf(it.m.sender)"
                  @toast="(msg: string) => emit('toast', msg)"
                />
                <p v-if="it.m.body && !isCallLog(it.m.body) && !isGameCard(it.m.body)">{{ it.m.body }}</p>
                <time>{{ timeOf(it.m.created_at) }}</time>
              </div>
            </div>
          </template>
        </div>

        <div class="fr-compose">
          <Transition name="pop">
            <div v-if="popover" class="fr-pop">
              <EmojiPicker v-if="popover === 'emoji'" @pick="insertEmoji" />
              <GifPicker v-else @pick="sendGif" />
            </div>
          </Transition>
          <button type="button" class="fr-tool" :class="{ on: popover === 'emoji' }" :title="t('Смайлики')" :aria-label="t('Смайлики')" @click="popover = popover === 'emoji' ? null : 'emoji'">
            <Smile :size="20" />
          </button>
          <button type="button" class="fr-tool gif" :class="{ on: popover === 'gif' }" title="GIF" aria-label="GIF" @click="popover = popover === 'gif' ? null : 'gif'">GIF</button>
          <button type="button" class="fr-tool" :title="t('Фото')" :aria-label="t('Отправить фото')" :disabled="busy" @click="fileInput?.click()">
            <ImagePlus :size="20" />
          </button>
          <input ref="fileInput" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden @change="onFilePick" />
          <textarea
            ref="input"
            v-model="text"
            rows="1"
            maxlength="2000"
            :placeholder="t('Написать сообщение… (Enter отправить, Shift+Enter новая строка)')"
            @keydown="onKey"
            @input="autosize"
            @paste="onPaste"
          ></textarea>
          <button type="button" class="fr-send" :disabled="!text.trim()" :title="t('Отправить')" :aria-label="t('Отправить')" @click="submit">
            <Send :size="18" />
          </button>
        </div>
        <Transition name="fade"><div v-if="dragging" class="fr-drop">{{ t("Отпустите, чтобы отправить картинку") }}</div></Transition>
      </template>

      <div v-else class="fr-empty">
        <span class="fr-emptyicon"><MessageCircle :size="38" :stroke-width="1.6" /></span>
        <h2>{{ t("Выберите друга или группу, чтобы начать чат") }}</h2>
        <p v-if="accepted.length">{{ t("Нажмите на друга в списке слева. Новые сообщения придут сюда сразу.") }}</p>
        <p v-else>{{ t("Добавьте друзей по коду, и они появятся в списке. Тогда можно будет переписываться.") }}</p>
        <button v-if="!accepted.length" type="button" class="fr-btn" @click="mode = 'add'">
          <UserPlus :size="16" /> {{ t("Добавить друга") }}
        </button>
      </div>
    </section>

    <GroupMembersPanel v-if="membersOpen && activeGroup" @close="membersOpen = false" @toast="emit('toast', $event)" />

    <Transition name="light">
      <div v-if="preview" class="fr-light" @click="preview = null">
        <img :src="preview" :alt="t('Просмотр')" />
      </div>
    </Transition>

    <ConfirmDialog
      v-if="confirmState"
      :title="confirmState.title"
      :message="confirmState.message"
      :confirm-text="confirmState.confirmText"
      :danger="confirmState.danger"
      @confirm="answerConfirm(true)"
      @cancel="answerConfirm(false)"
    />
  </div>
</template>

<style scoped>
.fr {
  --panel-2: color-mix(in srgb, #fff 3%, var(--panel, #111614));
  --text: #edf2e7;
  --muted: #8a968c;
  --orange: var(--accent);
  display: grid;
  grid-template-columns: 330px minmax(0, 1fr);
  gap: 18px;
  height: calc(100vh - 200px);
  min-height: 520px;
  color: var(--text);
}

.fr-side {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  padding: 14px;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
}
.fr-side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.fr-side-head h1 {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
}
.fr-add {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 12px;
  font-size: 14px;
  font-weight: 600;
  color: var(--accent-ink, #1b130e);
  background: var(--orange);
  border: 1px solid var(--bg-deep);
  box-shadow: 2px 2px 0 var(--ac-dn4, #8d431e);
}
.fr-add.on {
  color: var(--text);
  background: transparent;
  border-color: var(--line, #4a5550);
  box-shadow: none;
}

.fr-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px;
}
.fr-tabs button {
  padding: 8px;
  font-size: 14px;
  color: var(--muted);
  background: var(--bg-deep, #0b0f0e);
  border: 1px solid var(--line, #343f38);
}
.fr-tabs button.on {
  color: var(--text);
  background: color-mix(in srgb, #fff 6%, var(--panel, #111614));
  border-color: var(--line, #4a5550);
}
.fr-tabs b {
  margin-left: 4px;
  font-weight: 600;
}
.fr-tabs b.hot {
  padding: 1px 6px;
  color: var(--accent-ink, #1b130e);
  background: var(--orange);
}

.fr-filter,
.fr-addbox input {
  width: 100%;
  height: 36px;
  padding: 0 10px;
  font-size: 14px;
  color: var(--text);
  background: var(--bg-deep, #0b0f0e);
  border: 1px solid var(--line, #343f38);
  outline: 0;
}
.fr-filter:focus,
.fr-addbox input:focus {
  border-color: var(--orange);
}
.fr-addbox {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
}
.fr-addbox label {
  font-size: 13px;
  color: var(--muted);
}
.fr-hint {
  margin: 4px 2px;
  font-size: 13px;
  color: var(--muted);
}
.fr-results {
  list-style: none;
  margin: 0;
  padding: 0;
  overflow-y: auto;
}
.fr-results li,
.fr-req {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 2px;
  border-bottom: 1px solid var(--line, #343f38);
}
.fr-tag {
  margin-left: auto;
  font-size: 12px;
  color: var(--muted);
}

.fr-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  overflow-y: auto;
  margin: 0 -4px;
  padding: 0 4px;
}
.fr-group {
  margin: 10px 2px 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
}
.fr-group b {
  margin-left: 4px;
  font-weight: 500;
}
.fr-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 7px 8px;
  text-align: left;
  color: #c3ccc2;
  background: transparent;
  border-left: 3px solid transparent;
}
.fr-row:hover {
  background: color-mix(in srgb, #fff 6%, var(--panel, #111614));
}
.fr-row.sel {
  background: linear-gradient(90deg, color-mix(in srgb, var(--accent) 18%, var(--panel, #111614)), color-mix(in srgb, #fff 6%, var(--panel, #111614)));
  border-left-color: var(--orange);
}
.fr-row.off .fr-nick {
  color: var(--muted);
}
.fr-info {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}
.fr-nick {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
}
.fr-info small,
.fr-chat-title small {
  display: flex;
  align-items: center;
  gap: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--muted);
}
.fr-info small.play,
.fr-chat-title small.play {
  color: #7fe08f;
}
.fr-unread {
  min-width: 20px;
  padding: 1px 6px;
  text-align: center;
  font-size: 12px;
  font-weight: 700;
  color: var(--accent-ink, #1b130e);
  background: var(--orange);
}

.fr-ava {
  position: relative;
  flex: none;
  width: 38px;
  height: 38px;
  display: grid;
  place-items: center;
  font-size: 16px;
  font-weight: 700;
  color: var(--accent-ink, #1b130e);
  border: 2px solid var(--bg-deep);
}
.fr-ava.big {
  width: 46px;
  height: 46px;
  font-size: 19px;
}
.fr-dot {
  position: absolute;
  right: -5px;
  bottom: -5px;
  width: 11px;
  height: 11px;
  background: #5b665f;
  border: 2px solid var(--panel, #111614);
}
.fr-dot.online { background: #62d17e; }
.fr-dot.playing { background: #7fe08f; box-shadow: 0 0 6px #7fe08f; }
.fr-dot.away { background: #f1c66e; }
.fr-dot.busy { background: #df6055; }

.fr-noone {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  margin: auto 0;
  padding: 20px 10px;
  text-align: center;
  color: var(--muted);
}
.fr-noone p {
  margin: 0 0 6px;
  font-size: 14px;
}

.fr-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  font-size: 13px;
  font-weight: 600;
  color: var(--accent-ink, #1b130e);
  background: var(--orange);
  border: 1px solid var(--bg-deep);
  box-shadow: 2px 2px 0 var(--ac-dn4, #8d431e);
}
.fr-btn.ghost {
  color: var(--text);
  background: transparent;
  border-color: var(--line, #4a5550);
  box-shadow: none;
}
.fr-req .fr-nick {
  flex: 1;
}
.fr-icon {
  flex: none;
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  color: var(--text);
  background: transparent;
  border: 1px solid var(--line, #4a5550);
}
.fr-icon.ok:hover { color: #7fe08f; border-color: #7fe08f; }
.fr-icon.no:hover { color: #ff8d84; border-color: #df6055; }
.fr-icon.off { opacity: 0.5; }
.fr-open {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  margin: 8px 0 0;
  font-size: 13px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.12);
}
.fr-switch {
  position: relative;
  flex: none;
  width: 38px;
  height: 20px;
  padding: 0;
  cursor: pointer;
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.3);
}
.fr-switch i {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  background: #8a8a8a;
  transition: left 0.15s, background 0.15s;
}
.fr-switch.on {
  border-color: var(--orange);
}
.fr-switch.on i {
  left: 20px;
  background: var(--orange);
}
.fr-join {
  flex: none;
  padding: 2px 9px;
  font-size: 12px;
  font-weight: 700;
  color: var(--accent-ink, #1b130e);
  cursor: pointer;
  background: var(--orange);
  border: 1px solid var(--bg-deep);
}
.fr-join:hover {
  filter: brightness(1.1);
}

.fr-chat {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
}
.fr-chat.drag {
  border-color: var(--orange);
}
.fr-chat-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--line, #343f38);
}
.fr-chat-title {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.fr-chat-title strong {
  font-size: 17px;
}

.fr-calllog {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 220px;
  padding: 6px 2px;
}
.fr-calllog svg {
  flex: none;
  color: #7fe08f;
}
.fr-calllog.missed svg {
  color: #ff8d84;
}
.fr-calllog span {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.fr-calllog small {
  opacity: 0.7;
}

.fr-messages {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 16px;
  overflow-y: auto;
}
.fr-day {
  align-self: center;
  margin: 8px 0;
  padding: 2px 10px;
  font-size: 12px;
  color: var(--muted);
  background: var(--bg-deep, #0b0f0e);
}
.fr-msg {
  display: flex;
}
.fr-msg.mine {
  justify-content: flex-end;
}
.fr-bubble {
  max-width: min(520px, 78%);
  padding: 8px 12px;
  background: var(--panel-2);
  border: 1px solid var(--line, #343f38);
}
.fr-msg.mine .fr-bubble {
  background: color-mix(in srgb, var(--accent) 14%, var(--panel, #111614));
  border-color: color-mix(in srgb, var(--accent) 50%, transparent);
}
.fr-msg .fr-bubble.gc,
.fr-msg.mine .fr-bubble.gc {
  padding: 0;
  background: none;
  border: 0;
}
.fr-bubble.gc time {
  padding: 0 2px;
}
.fr-bubble p {
  margin: 0;
  font-size: 15px;
  line-height: 1.45;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.fr-bubble time {
  display: block;
  margin-top: 4px;
  text-align: right;
  font-size: 11px;
  color: var(--muted);
}
.fr-img {
  display: block;
  max-width: 100%;
  max-height: 260px;
  margin-bottom: 6px;
  cursor: zoom-in;
}
.fr-startchat {
  margin: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  color: var(--muted);
  text-align: center;
}
.fr-startchat p {
  margin: 4px 0 0;
  font-size: 16px;
  color: var(--text);
}
.fr-netfail {
  margin: auto;
  max-width: 420px;
}

.fr-compose {
  position: relative;
  display: flex;
  align-items: flex-end;
  gap: 6px;
  padding: 12px;
  border-top: 1px solid var(--line, #343f38);
}
.fr-pop {
  position: absolute;
  left: 12px;
  bottom: calc(100% + 6px);
  z-index: 5;
}
.fr-tool {
  flex: none;
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  color: var(--muted);
  background: transparent;
  border: 1px solid transparent;
}
.fr-tool:hover:not(:disabled),
.fr-tool.on {
  color: var(--text);
  background: color-mix(in srgb, #fff 6%, var(--panel, #111614));
  border-color: var(--line, #4a5550);
}
.fr-tool.gif {
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.04em;
}
.fr-tool:disabled {
  opacity: 0.5;
}
.fr-compose textarea {
  flex: 1;
  min-width: 0;
  min-height: 40px;
  max-height: 120px;
  padding: 10px 12px;
  font: inherit;
  font-size: 15px;
  line-height: 1.35;
  color: var(--text);
  background: var(--bg-deep, #0b0f0e);
  border: 1px solid var(--line, #343f38);
  outline: 0;
  resize: none;
}
.fr-compose textarea:focus {
  border-color: var(--orange);
}
.fr-compose textarea {
  scrollbar-width: none;
}
.fr-compose textarea::-webkit-scrollbar {
  display: none;
}
.fr-send {
  flex: none;
  width: 44px;
  height: 40px;
  display: grid;
  place-items: center;
  color: var(--accent-ink, #1b130e);
  background: var(--orange);
  border: 1px solid var(--bg-deep);
  box-shadow: 2px 2px 0 var(--ac-dn4, #8d431e);
}
.fr-send:disabled {
  opacity: 0.45;
  box-shadow: none;
}
.fr-drop {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: 18px;
  color: var(--text);
  background: color-mix(in srgb, var(--bg-deep, #0b0f0e) 85%, transparent);
  border: 2px dashed var(--orange);
  pointer-events: none;
}

.fr-empty {
  margin: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  max-width: 380px;
  padding: 20px;
  text-align: center;
}
.fr-emptyicon {
  width: 76px;
  height: 76px;
  display: grid;
  place-items: center;
  color: var(--orange);
  background: color-mix(in srgb, #fff 6%, var(--panel, #111614));
  border: 2px solid var(--line, #343f38);
  box-shadow: 4px 4px 0 var(--bg-deep);
}
.fr-empty h2 {
  margin: 6px 0 0;
  font-size: 20px;
}
.fr-empty p {
  margin: 0;
  font-size: 14px;
  line-height: 1.5;
  color: var(--muted);
}

.fr-light {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--bg-deep, #050706) 90%, transparent);
  cursor: zoom-out;
}
.fr-light img {
  max-width: 90vw;
  max-height: 88vh;
}

button:focus-visible,
input:focus-visible,
textarea:focus-visible {
  outline: 2px solid var(--text);
  outline-offset: 2px;
}

@media (max-width: 960px) {
  .fr {
    grid-template-columns: 1fr;
    height: auto;
  }
  .fr-chat {
    min-height: 480px;
  }
}
.fr-ava[role="button"] {
  cursor: pointer;
}
.fr-ava[role="button"]:hover {
  outline: 2px solid var(--orange);
}
.fr-mycode {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px;
  background: var(--panel-2);
  border: 1px solid var(--line, #343f38);
}
.fr-mycode > span {
  font-size: 13px;
  color: var(--muted);
}
.fr-mycode-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.fr-mycode strong {
  font-size: 22px;
  letter-spacing: 3px;
  color: var(--orange);
  user-select: all;
}
.fr-mycode small {
  font-size: 12px;
  color: var(--muted);
}
.fr-link {
  padding: 0;
  font: inherit;
  color: var(--orange);
  background: none;
  border: 0;
  text-decoration: underline;
  cursor: pointer;
}
.fr-addbox input#fr-code {
  letter-spacing: 2px;
  text-transform: uppercase;
}
.fr-tabs {
  grid-template-columns: 1fr 1fr 1fr;
}
.fr-tabs button {
  padding: 8px 4px;
  font-size: 13px;
}
.fr-newgroup {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
}
.fr-ava.sm {
  width: 34px;
  height: 34px;
  font-size: 14px;
  align-self: flex-start;
}
.fr-gsp {
  flex: none;
  width: 34px;
}
.fr-msg.grp {
  gap: 8px;
}
.fr-msg.cont {
  margin-top: -3px;
}
.fr-sender {
  display: block;
  margin: 0 0 3px;
  padding: 0;
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  text-align: left;
  background: none;
  border: 0;
  cursor: pointer;
}
.fr-sender:hover {
  text-decoration: underline;
}
</style>