<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Camera, Check, Crown, LogOut, Trash2, UserPlus, X } from "@lucide/vue";
import GroupAvatar from "./GroupAvatar.vue";
import UserAvatar from "./UserAvatar.vue";
import StyledName from "./StyledName.vue";
import SoundtrackChip from "./SoundtrackChip.vue";
import { friends } from "../lib/friends";
import { groupChats } from "../lib/groupChats";
import type { GroupMember } from "../lib/groupChats";
import { openProfile } from "../lib/publicProfile";
import { MAX_CALL_PARTICIPANTS } from "../lib/calls";
import { intlLocale, t } from "../lib/i18n";
import { confirmDialog } from "../lib/confirmDialog";

const emit = defineEmits<{
  (e: "close"): void;
  (e: "toast", text: string): void;
}>();

const { active, activeMembers, amAdmin, amOwner } = groupChats;
const me = friends.userId;

const nameDraft = ref(active.value?.name ?? "");
const busy = ref(false);
const addSelected = ref<string[]>([]);

// группу удалили или нас из неё убрали, пока панель была открыта
watch(active, (g) => {
  if (!g) emit("close");
  else if (!amAdmin.value) nameDraft.value = g.name;
});

const nameChanged = computed(
  () => !!active.value && nameDraft.value.trim() !== active.value.name && nameDraft.value.trim().length > 0,
);

// в группе не больше MAX_CALL_PARTICIPANTS человек: столько выдерживает P2P-звонок
const slotsLeft = computed(() => Math.max(0, MAX_CALL_PARTICIPANTS - (active.value?.member_count ?? 0)));

const addCandidates = computed(() => {
  const inGroup = new Set(activeMembers.value.map((m) => m.user_id));
  return [...friends.accepted.value]
    .filter((r) => !inGroup.has(r.friend_id))
    .sort((a, b) => a.nickname.localeCompare(b.nickname, intlLocale()));
});

// те же правила, что проверяет сервер: интерфейс только прячет лишние кнопки
const canPromote = (m: GroupMember) => amAdmin.value && m.role === "member";
const canDemote = (m: GroupMember) => amOwner.value && m.role === "admin" && !m.is_owner;
const canRemove = (m: GroupMember) =>
  amAdmin.value && m.user_id !== me.value && (m.role === "member" || amOwner.value);

async function run(action: () => Promise<{ ok: true } | { ok: false; error: string }>, okText?: string) {
  busy.value = true;
  try {
    const res = await action();
    if (!res.ok) emit("toast", res.error);
    else if (okText) emit("toast", okText);
    return res.ok;
  } catch (e) {
    emit("toast", e instanceof Error ? e.message : String(e));
    return false;
  } finally {
    busy.value = false;
  }
}

async function saveName() {
  const g = active.value;
  if (!g || !nameChanged.value) return;
  await run(() => groupChats.rename(g.id, nameDraft.value.trim()), t("Название изменено"));
}

// ---------- иконка группы ----------
const iconInput = ref<HTMLInputElement | null>(null);

async function onIconPick(e: Event) {
  const el = e.target as HTMLInputElement;
  const file = el.files?.[0];
  el.value = "";
  const g = active.value;
  if (!file || !g) return;
  await run(() => groupChats.setIcon(g.id, file), t("Иконка группы обновлена"));
}

async function clearIcon() {
  const g = active.value;
  if (g) await run(() => groupChats.removeIcon(g.id), t("Иконка убрана"));
}

async function promote(m: GroupMember) {
  const g = active.value;
  if (g) await run(() => groupChats.setAdmin(g.id, m.user_id, true), t("{name} теперь админ", { name: m.nickname }));
}

async function demote(m: GroupMember) {
  const g = active.value;
  if (g) await run(() => groupChats.setAdmin(g.id, m.user_id, false), t("{name} больше не админ", { name: m.nickname }));
}

async function remove(m: GroupMember) {
  const g = active.value;
  if (!g) return;
  const sure = await confirmDialog({
    title: t("Удалить из группы"),
    message: t("Удалить {name} из группы?", { name: m.nickname }),
    confirmText: t("Удалить"),
    danger: true,
  });
  if (!sure) return;
  await run(() => groupChats.removeMember(g.id, m.user_id), t("{name} удалён из группы", { name: m.nickname }));
}

function toggleAdd(id: string) {
  const i = addSelected.value.indexOf(id);
  if (i >= 0) addSelected.value.splice(i, 1);
  else if (addSelected.value.length >= slotsLeft.value) {
    emit("toast", t("В группе может быть не больше {n} участников", { n: MAX_CALL_PARTICIPANTS }));
  } else addSelected.value.push(id);
}

async function addSelectedMembers() {
  const g = active.value;
  if (!g || !addSelected.value.length) return;
  const ok = await run(() => groupChats.addMembers(g.id, addSelected.value), t("Участники добавлены"));
  if (ok) addSelected.value = [];
}

async function leave() {
  const g = active.value;
  if (!g) return;
  const extra =
    amOwner.value && g.member_count > 1 ? "\n\n" + t("Владельцем станет другой участник.") : "";
  const last = g.member_count <= 1 ? "\n\n" + t("Вы последний участник, группа будет удалена.") : "";
  const sure = await confirmDialog({
    title: t("Выйти из группы"),
    message: `${t("Выйти из группы «{name}»?", { name: g.name })}${extra}${last}`,
    confirmText: t("Выйти"),
    danger: true,
  });
  if (!sure) return;
  const ok = await run(() => groupChats.leave(g.id), t("Вы вышли из группы"));
  if (ok) emit("close");
}

const palette = ["#c9a227", "#6fa3d8", "#a77de0", "#68bb5d", "#df6055", "#ef762d"];
function tint(n: string) {
  let h = 0;
  for (const ch of n) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") emit("close");
}
onMounted(() => document.addEventListener("keydown", onKey));
onBeforeUnmount(() => document.removeEventListener("keydown", onKey));
</script>

<template>
  <div v-if="active" class="gm-backdrop" @mousedown.self="emit('close')">
    <section class="gm" role="dialog" aria-modal="true" :aria-label="t('Участники группы')">
      <button type="button" class="gm-x" :title="t('Закрыть')" :aria-label="t('Закрыть')" @click="emit('close')">
        <X :size="18" />
      </button>

      <h2>{{ t("Группа") }}</h2>

      <div class="gm-icon-row">
        <GroupAvatar :name="active.name" :icon-url="active.icon_url" :size="72" />
        <div v-if="amAdmin" class="gm-icon-actions">
          <button type="button" class="gm-btn ghost sm" :disabled="busy" @click="iconInput?.click()">
            <Camera :size="14" /> {{ t("Сменить иконку") }}
          </button>
          <button v-if="active.icon_url" type="button" class="gm-btn ghost sm" :disabled="busy" @click="clearIcon">
            <Trash2 :size="14" /> {{ t("Убрать") }}
          </button>
          <input ref="iconInput" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden @change="onIconPick" />
        </div>
      </div>

      <div v-if="amAdmin" class="gm-name">
        <input
          v-model="nameDraft"
          type="text"
          maxlength="40"
          :aria-label="t('Название группы')"
          @keydown.enter.prevent="saveName"
        />
        <button type="button" class="gm-btn" :disabled="!nameChanged || busy" @click="saveName">{{ t("Сохранить") }}</button>
      </div>
      <p v-else class="gm-title">{{ active.name }}</p>

      <p class="gm-sub">
        {{ t("Участников: {n} из {max}.", { n: active.member_count, max: MAX_CALL_PARTICIPANTS }) }}
        {{ amAdmin ? t("Вы админ этой группы.") : t("Управлять группой могут только админы.") }}
      </p>

      <ul class="gm-list">
        <li v-for="m in activeMembers" :key="m.user_id" class="gm-member">
          <button
            type="button"
            class="gm-ava"
            :title="t('Открыть профиль')"
            :style="{ background: tint(m.nickname) }"
            @click="openProfile(m.user_id)"
          >
            <UserAvatar :user-id="m.user_id" :name="m.nickname" />
          </button>
          <span class="gm-info">
            <span class="gm-nick">
              <StyledName :user-id="m.user_id" :name="m.nickname" still />
              <em v-if="m.user_id === me">{{ t("вы") }}</em>
            </span>
            <small v-if="m.is_owner" class="owner"><Crown :size="12" /> {{ t("Владелец") }}</small>
            <small v-else-if="m.role === 'admin'" class="admin">{{ t("Админ") }}</small>
            <SoundtrackChip :user-id="m.user_id" />
          </span>
          <span class="gm-actions">
            <button v-if="canPromote(m)" type="button" class="gm-btn ghost sm" :disabled="busy" @click="promote(m)">{{ t("Сделать админом") }}</button>
            <button v-if="canDemote(m)" type="button" class="gm-btn ghost sm" :disabled="busy" @click="demote(m)">{{ t("Снять админа") }}</button>
            <button
              v-if="canRemove(m)"
              type="button"
              class="gm-icon"
              :title="t('Удалить из группы')"
              :aria-label="t('Удалить из группы')"
              :disabled="busy"
              @click="remove(m)"
            >
              <X :size="15" />
            </button>
          </span>
        </li>
      </ul>

      <section v-if="amAdmin" class="gm-add">
        <h3><UserPlus :size="16" /> {{ t("Добавить участников") }}</h3>
        <ul v-if="addCandidates.length" class="gm-list pick">
          <li v-for="r in addCandidates" :key="r.friend_id">
            <button type="button" class="gm-row" :class="{ on: addSelected.includes(r.friend_id) }" @click="toggleAdd(r.friend_id)">
              <span class="gm-ava static" :style="{ background: tint(r.nickname) }"><UserAvatar :user-id="r.friend_id" :name="r.nickname" /></span>
              <span class="gm-nick"><StyledName :user-id="r.friend_id" :name="r.nickname" still /></span>
              <span class="gm-check" aria-hidden="true"><Check v-if="addSelected.includes(r.friend_id)" :size="13" /></span>
            </button>
          </li>
        </ul>
        <p v-else class="gm-sub">{{ t("Все ваши друзья уже в этой группе.") }}</p>
        <button v-if="addCandidates.length" type="button" class="gm-btn" :disabled="!addSelected.length || busy" @click="addSelectedMembers">
          {{ t("Добавить выбранных") }}{{ addSelected.length ? ` (${addSelected.length})` : "" }}
        </button>
      </section>

      <footer class="gm-foot">
        <button type="button" class="gm-btn danger" :disabled="busy" @click="leave">
          <LogOut :size="16" /> {{ t("Выйти из группы") }}
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.gm-backdrop {
  position: fixed;
  inset: 0;
  z-index: 190;
  display: grid;
  place-items: center;
  padding: 24px;
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 60%) 72%, transparent);
}
.gm {
  --text: #edf2e7;
  --muted: #8a968c;
  --orange: var(--accent);
  position: relative;
  width: min(500px, 100%);
  max-height: 100%;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 22px;
  color: var(--text);
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
}
.gm h2 { margin: 0; font-size: 20px; }
.gm-title { margin: 0; font-size: 18px; font-weight: 700; overflow-wrap: anywhere; }
.gm-sub { margin: 0; font-size: 13px; color: var(--muted); }
.gm-x {
  position: absolute;
  top: 10px;
  right: 10px;
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  color: var(--muted);
  background: transparent;
  border: 0;
  cursor: pointer;
}
.gm-x:hover { color: var(--text); background: color-mix(in srgb, var(--panel, #111614), #fff 3%); }
.gm-x:focus-visible, .gm-btn:focus-visible, .gm-icon:focus-visible, .gm-row:focus-visible, .gm-ava:focus-visible {
  outline: 2px solid var(--orange);
  outline-offset: 2px;
}

.gm-icon-row { display: flex; align-items: center; gap: 14px; }
.gm-icon-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.gm-name { display: flex; gap: 8px; }
.gm-name input {
  flex: 1;
  min-width: 0;
  height: 36px;
  padding: 0 10px;
  font-size: 14px;
  color: var(--text);
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
  outline: 0;
}
.gm-name input:focus { border-color: var(--orange); }

.gm-list { margin: 0; padding: 0; list-style: none; border: 1px solid var(--line, #343f38); }
.gm-list.pick { max-height: 200px; overflow-y: auto; }
.gm-member { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-bottom: 1px solid var(--line, #343f38); }
.gm-member:last-child { border-bottom: 0; }
.gm-ava {
  flex: none;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  padding: 0;
  overflow: hidden;
  font: inherit;
  font-weight: 700;
  color: #1b130e;
  border: 2px solid var(--bg-deep);
  cursor: pointer;
}
.gm-ava.static { cursor: inherit; width: 30px; height: 30px; }
.gm-ava:not(.static):hover { outline: 2px solid var(--orange); }
.gm-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.gm-nick { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gm-nick em { margin-left: 4px; font-size: 12px; font-style: normal; color: var(--muted); }
.gm-info small { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--muted); }
.gm-info small.owner { color: #f1c66e; }
.gm-info small.admin { color: var(--orange); }
.gm-actions { flex: none; display: flex; align-items: center; gap: 6px; }

.gm-icon {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  color: #df6055;
  background: transparent;
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  cursor: pointer;
}
.gm-icon:hover:not(:disabled) { background: #2a1714; border-color: #df6055; }

.gm-add { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
.gm-add h3 { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 15px; }
.gm-add .gm-list { width: 100%; }
.gm-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 7px 10px;
  font: inherit;
  color: var(--text);
  text-align: left;
  background: transparent;
  border: 0;
  border-bottom: 1px solid var(--line, #343f38);
  cursor: pointer;
}
.gm-row:hover { background: color-mix(in srgb, var(--panel, #111614), #fff 3%); }
.gm-row.on { background: color-mix(in srgb, var(--panel, #111614), #fff 8%); }
.gm-row .gm-nick { flex: 1; }
.gm-check { flex: none; display: grid; place-items: center; width: 20px; height: 20px; color: var(--accent-ink, #1b130e); border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%); }
.gm-row.on .gm-check { background: var(--orange); border-color: var(--orange); }

.gm-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 9px 14px;
  font: inherit;
  font-weight: 700;
  color: var(--accent-ink, #1b130e);
  background: var(--orange);
  border: 1px solid var(--orange);
  cursor: pointer;
}
.gm-btn.sm { padding: 5px 8px; font-size: 12px; }
.gm-btn.ghost { color: var(--text); background: transparent; border-color: var(--line, #343f38); }
.gm-btn.danger { color: #df6055; background: transparent; border-color: #6b3a35; }
.gm-btn:hover:not(:disabled) { filter: brightness(1.12); }
.gm-btn:disabled, .gm-icon:disabled { opacity: 0.5; cursor: default; }

.gm-foot { display: flex; justify-content: flex-end; padding-top: 4px; border-top: 1px solid var(--line, #343f38); }
.gm-foot .gm-btn { margin-top: 10px; }
</style>