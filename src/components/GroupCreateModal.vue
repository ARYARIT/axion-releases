<script setup lang="ts">
import { t } from "../lib/i18n";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Check, UsersRound, X } from "@lucide/vue";
import { friends } from "../lib/friends";
import { groupChats } from "../lib/groupChats";

const emit = defineEmits<{
  (e: "created", groupId: number): void;
  (e: "toast", text: string): void;
}>();

const { createOpen, createSeed } = groupChats;

const name = ref("");
const filter = ref("");
const selected = ref<string[]>([]);
const busy = ref(false);
const nameInput = ref<HTMLInputElement | null>(null);

// при открытии: чистим форму и сразу отмечаем друга, с чьего профиля нажали «Создать группу»
watch(createOpen, (open) => {
  if (!open) return;
  name.value = "";
  filter.value = "";
  busy.value = false;
  selected.value = createSeed.value ? [createSeed.value] : [];
  nextTick(() => nameInput.value?.focus());
});

const candidates = computed(() => {
  const q = filter.value.trim().toLowerCase();
  return [...friends.accepted.value]
    .filter((r) => !q || r.nickname.toLowerCase().includes(q))
    .sort((a, b) => a.nickname.localeCompare(b.nickname, "ru"));
});

const MAX_MEMBERS = 49; // плюс вы, итого 50

function toggle(id: string) {
  const i = selected.value.indexOf(id);
  if (i >= 0) selected.value.splice(i, 1);
  else if (selected.value.length < MAX_MEMBERS) selected.value.push(id);
}

const canCreate = computed(() => name.value.trim().length > 0 && selected.value.length > 0 && !busy.value);

async function create() {
  if (!canCreate.value) return;
  busy.value = true;
  try {
    const res = await groupChats.create(name.value.trim(), selected.value);
    if (!res.ok) {
      emit("toast", res.error);
      return;
    }
    groupChats.closeCreate();
    emit("created", res.id);
  } catch (e) {
    emit("toast", e instanceof Error ? e.message : String(e));
  } finally {
    busy.value = false;
  }
}

const palette = ["#c9a227", "#6fa3d8", "#a77de0", "#68bb5d", "#df6055", "#ef762d"];
function tint(n: string) {
  let h = 0;
  for (const ch of n) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape" && createOpen.value) groupChats.closeCreate();
}
onMounted(() => document.addEventListener("keydown", onKey));
onBeforeUnmount(() => document.removeEventListener("keydown", onKey));
</script>

<template>
  <Transition name="modal">
  <div v-if="createOpen" class="gc-backdrop" @mousedown.self="groupChats.closeCreate()">
    <section class="gc" role="dialog" aria-modal="true" :aria-label="t('Новая группа')">
      <button type="button" class="gc-x" :title="t('Закрыть')" :aria-label="t('Закрыть')" @click="groupChats.closeCreate()">
        <X :size="18" />
      </button>

      <header class="gc-head">
        <span class="gc-icon"><UsersRound :size="22" /></span>
        <div>
          <h2>{{ t("Новая группа") }}</h2>
          <p>{{ t("Вы станете её админом и сможете добавлять и удалять участников.") }}</p>
        </div>
      </header>

      <label for="gc-name">{{ t("Название") }}</label>
      <input
        id="gc-name"
        ref="nameInput"
        v-model="name"
        type="text"
        maxlength="40"
        :placeholder="t('Например: Сборка с друзьями')"
        autocomplete="off"
        @keydown.enter.prevent="create"
      />

      <div class="gc-pick-head">
        <label for="gc-filter">{{ t("Кого добавить") }}</label>
        <small>{{ t("Выбрано: {length} из {MAX_MEMBERS}", { length: selected.length, MAX_MEMBERS }) }}</small>
      </div>
      <input
        v-if="friends.accepted.value.length > 6"
        id="gc-filter"
        v-model="filter"
        type="search"
        :placeholder="t('Поиск среди друзей')"
        autocomplete="off"
      />

      <ul v-if="candidates.length" class="gc-list">
        <li v-for="r in candidates" :key="r.friend_id">
          <button type="button" class="gc-row" :class="{ on: selected.includes(r.friend_id) }" @click="toggle(r.friend_id)">
            <span class="gc-ava" :style="{ background: tint(r.nickname) }">{{ r.nickname[0]?.toUpperCase() }}</span>
            <span class="gc-nick">{{ r.nickname }}</span>
            <span class="gc-check" aria-hidden="true"><Check v-if="selected.includes(r.friend_id)" :size="14" /></span>
          </button>
        </li>
      </ul>
      <p v-else-if="friends.accepted.value.length" class="gc-note">{{ t("Никого не нашли") }}</p>
      <p v-else class="gc-note">{{ t("В группу можно добавлять только друзей, а друзей пока нет.") }}</p>

      <footer class="gc-actions">
        <button type="button" class="gc-btn ghost" @click="groupChats.closeCreate()">{{ t("Отмена") }}</button>
        <button type="button" class="gc-btn" :disabled="!canCreate" @click="create">
          {{ busy ? t("Создаём…") : t("Создать группу") }}
        </button>
      </footer>
    </section>
  </div>
  </Transition>
</template>

<style scoped>
.gc-backdrop {
  position: fixed;
  inset: 0;
  z-index: 210;
  display: grid;
  place-items: center;
  padding: 24px;
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 60%) 72%, transparent);
}
.gc {
  --text: #edf2e7;
  --muted: #8a968c;
  --orange: var(--accent);
  position: relative;
  width: min(460px, 100%);
  max-height: 100%;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 22px;
  color: var(--text);
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
}
.gc-x {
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
.gc-x:hover { color: var(--text); background: color-mix(in srgb, var(--panel, #111614), #fff 3%); }
.gc-x:focus-visible, .gc-btn:focus-visible, .gc-row:focus-visible { outline: 2px solid var(--orange); outline-offset: 2px; }

.gc-head { display: flex; align-items: center; gap: 14px; padding-right: 28px; margin-bottom: 4px; }
.gc-head h2 { margin: 0; font-size: 20px; }
.gc-head p { margin: 2px 0 0; font-size: 13px; color: var(--muted); }
.gc-icon { flex: none; display: grid; place-items: center; width: 46px; height: 46px; color: var(--accent-ink, #1b130e); background: var(--orange); }

.gc label { font-size: 13px; color: var(--muted); }
.gc input {
  width: 100%;
  height: 36px;
  padding: 0 10px;
  font-size: 14px;
  color: var(--text);
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
  outline: 0;
}
.gc input:focus { border-color: var(--orange); }
.gc-pick-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-top: 6px; }
.gc-pick-head small { font-size: 12px; color: var(--muted); }

.gc-list { flex: 1; min-height: 0; max-height: 280px; margin: 0; padding: 0; overflow-y: auto; list-style: none; border: 1px solid var(--line, #343f38); }
.gc-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px 10px;
  font: inherit;
  color: var(--text);
  text-align: left;
  background: transparent;
  border: 0;
  border-bottom: 1px solid var(--line, #343f38);
  cursor: pointer;
}
.gc-row:hover { background: color-mix(in srgb, var(--panel, #111614), #fff 3%); }
.gc-row.on { background: color-mix(in srgb, var(--panel, #111614), #fff 8%); }
.gc-ava { flex: none; display: grid; place-items: center; width: 32px; height: 32px; font-weight: 700; color: #1b130e; border: 2px solid var(--bg-deep); }
.gc-nick { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gc-check { flex: none; display: grid; place-items: center; width: 20px; height: 20px; color: var(--accent-ink, #1b130e); border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%); }
.gc-row.on .gc-check { background: var(--orange); border-color: var(--orange); }
.gc-note { margin: 4px 2px; font-size: 13px; color: var(--muted); }

.gc-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 6px; }
.gc-btn {
  padding: 9px 16px;
  font: inherit;
  font-weight: 700;
  color: var(--accent-ink, #1b130e);
  background: var(--orange);
  border: 1px solid var(--orange);
  cursor: pointer;
}
.gc-btn.ghost { color: var(--text); background: transparent; border-color: var(--line, #343f38); }
.gc-btn:hover:not(:disabled) { filter: brightness(1.1); }
.gc-btn:disabled { opacity: 0.5; cursor: default; }
</style>