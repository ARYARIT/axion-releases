<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { CheckCircle2, LifeBuoy, MessageCircle, Plus, RotateCcw, Send, X } from "@lucide/vue";
import { t, intlLocale } from "../lib/i18n";
import { ago } from "../lib/format";
import { net } from "../lib/network";
import {
  BODY_MAX,
  CATEGORIES,
  SUBJECT_MAX,
  support,
  type Ticket,
  type TicketCategory,
  type TicketStatus,
} from "../lib/support";
import NetworkNotice from "./NetworkNotice.vue";

const emit = defineEmits<{ (e: "toast", text: string): void }>();

type Filter = "all" | "open" | "closed";
const filter = ref<Filter>("all");
const mode = ref<"view" | "new">("view");

// форма нового обращения
const category = ref<TicketCategory>("bug");
const subject = ref("");
const body = ref("");
const creating = ref(false);
const formError = ref("");

// ответ в открытом обращении
const reply = ref("");
const sending = ref(false);
const threadEl = ref<HTMLElement | null>(null);

const visible = computed(() =>
  support.tickets.value.filter((x) =>
    filter.value === "all" ? true : filter.value === "closed" ? x.status === "closed" : x.status !== "closed",
  ),
);
const openCount = computed(() => support.tickets.value.filter((x) => x.status !== "closed").length);
const canCreate = computed(() => subject.value.trim().length >= 3 && body.value.trim().length > 0 && !creating.value);
const canSend = computed(() => reply.value.trim().length > 0 && !sending.value);
const closed = computed(() => support.active.value?.status === "closed");

function categoryLabel(id: string) {
  return t(CATEGORIES.find((c) => c.id === id)?.label ?? "Другое");
}
function statusLabel(s: TicketStatus) {
  return s === "open" ? t("Ожидает ответа") : s === "answered" ? t("Есть ответ") : t("Закрыто");
}
function clock(iso: string) {
  return new Date(iso).toLocaleString(intlLocale(), {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function scrollDown() {
  await nextTick();
  const el = threadEl.value;
  if (el) el.scrollTop = el.scrollHeight;
}

async function open(tk: Ticket) {
  mode.value = "view";
  reply.value = "";
  await support.select(tk.id);
  void scrollDown();
}

function startNew() {
  mode.value = "new";
  formError.value = "";
}

async function submitNew() {
  if (!canCreate.value) return;
  creating.value = true;
  formError.value = "";
  const r = await support.create(category.value, subject.value, body.value);
  creating.value = false;
  if (!r.ok) {
    formError.value = r.error;
    return;
  }
  subject.value = "";
  body.value = "";
  mode.value = "view";
  emit("toast", t("Обращение отправлено. Мы ответим здесь."));
  void scrollDown();
}

async function submitReply() {
  if (!canSend.value) return;
  sending.value = true;
  const text = reply.value;
  const r = await support.send(text);
  sending.value = false;
  if (!r.ok) {
    emit("toast", r.error);
    return;
  }
  reply.value = "";
  void scrollDown();
}

function onReplyKey(e: KeyboardEvent) {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    void submitReply();
  }
}

async function toggleClosed() {
  const tk = support.active.value;
  if (!tk) return;
  const r = await support.setStatus(tk.id, tk.status === "closed" ? "open" : "closed");
  if (!r.ok) emit("toast", r.error);
}

async function retry() {
  await support.load();
}

watch(() => support.activeMessages.value.length, () => void scrollDown());

onMounted(async () => {
  await support.load();
  // если обращение уже было открыто раньше, возвращаемся к нему, иначе показываем первое
  if (!support.active.value && support.tickets.value.length) await support.select(support.tickets.value[0].id);
  if (!support.tickets.value.length) mode.value = "new";
  void scrollDown();
});
</script>

<template>
  <section class="sp">
    <aside class="sp-side">
      <header class="sp-side-head">
        <h1>{{ t("Поддержка") }}</h1>
        <button type="button" class="sp-add" :class="{ on: mode === 'new' }" @click="mode === 'new' && support.tickets.value.length ? (mode = 'view') : startNew()">
          <component :is="mode === 'new' && support.tickets.value.length ? X : Plus" :size="15" :stroke-width="2.6" />
          {{ mode === "new" && support.tickets.value.length ? t("Отмена") : t("Новое") }}
        </button>
      </header>

      <div class="sp-tabs" role="tablist">
        <button type="button" role="tab" :aria-selected="filter === 'all'" :class="{ on: filter === 'all' }" @click="filter = 'all'">
          {{ t("Все") }}
        </button>
        <button type="button" role="tab" :aria-selected="filter === 'open'" :class="{ on: filter === 'open' }" @click="filter = 'open'">
          {{ t("Открытые") }} <b :class="{ hot: openCount }">{{ openCount }}</b>
        </button>
        <button type="button" role="tab" :aria-selected="filter === 'closed'" :class="{ on: filter === 'closed' }" @click="filter = 'closed'">
          {{ t("Закрытые") }}
        </button>
      </div>

      <NetworkNotice v-if="support.offline.value" compact :busy="support.loading.value" @retry="retry" />
      <p v-else-if="support.failed.value" class="sp-hint">{{ t("Поддержка ещё не настроена на сервере.") }}</p>

      <div v-else-if="visible.length" class="sp-list">
        <button
          v-for="tk in visible"
          :key="tk.id"
          type="button"
          class="sp-row"
          :class="{ sel: support.activeId.value === tk.id && mode === 'view' }"
          @click="open(tk)"
        >
          <span class="sp-row-top">
            <strong>{{ tk.subject }}</strong>
            <i v-if="tk.user_unread" class="sp-dot" :title="t('Есть ответ')"></i>
          </span>
          <span class="sp-row-meta">
            <span class="sp-st" :class="tk.status">{{ statusLabel(tk.status) }}</span>
            <small>{{ categoryLabel(tk.category) }} · {{ ago(tk.updated_at) }}</small>
          </span>
        </button>
      </div>
      <p v-else-if="support.tickets.value.length" class="sp-hint">{{ t("Здесь пока ничего нет") }}</p>
      <div v-else class="sp-noone">
        <LifeBuoy :size="30" />
        <p>{{ t("Пока нет обращений") }}</p>
      </div>
    </aside>

    <div class="sp-main">
      <!-- новое обращение -->
      <form v-if="mode === 'new'" class="sp-new" @submit.prevent="submitNew">
        <span class="sp-over">{{ t("НОВОЕ ОБРАЩЕНИЕ") }}</span>
        <h2>{{ t("Расскажите, что случилось") }}</h2>
        <p class="sp-lead">{{ t("Опишите проблему как можно подробнее: что вы делали, что ожидали и что получилось. Ответ появится здесь.") }}</p>

        <label class="sp-label">{{ t("Тема") }}</label>
        <div class="sp-chips">
          <button
            v-for="c in CATEGORIES"
            :key="c.id"
            type="button"
            class="sp-chip"
            :class="{ on: category === c.id }"
            @click="category = c.id"
          >
            {{ t(c.label) }}
          </button>
        </div>

        <label class="sp-label" for="sp-subject">{{ t("Заголовок") }}</label>
        <input
          id="sp-subject"
          v-model="subject"
          type="text"
          class="sp-input"
          :maxlength="SUBJECT_MAX"
          :placeholder="t('Коротко: например, «Игра закрывается при запуске»')"
          autocomplete="off"
        />

        <label class="sp-label" for="sp-body">{{ t("Описание") }}</label>
        <textarea
          id="sp-body"
          v-model="body"
          class="sp-input sp-area"
          :maxlength="BODY_MAX"
          rows="8"
          :placeholder="t('Версия Minecraft, сборка, загрузчик, текст ошибки…')"
        ></textarea>
        <small class="sp-count">{{ body.length }} / {{ BODY_MAX }}</small>

        <p v-if="formError" class="sp-error" role="alert">{{ formError }}</p>
        <p v-else-if="!net.online" class="sp-error" role="alert">{{ t("Нет связи с интернетом. Проверьте подключение и попробуйте снова.") }}</p>

        <div class="sp-actions">
          <button type="submit" class="sp-send" :disabled="!canCreate || !net.online">
            <Send :size="15" :stroke-width="2.4" />
            {{ creating ? t("Отправляю…") : t("Отправить") }}
          </button>
        </div>
      </form>

      <!-- переписка -->
      <template v-else-if="support.active.value">
        <header class="sp-chat-head">
          <div class="sp-chat-title">
            <h2>{{ support.active.value.subject }}</h2>
            <small>
              <span class="sp-st" :class="support.active.value.status">{{ statusLabel(support.active.value.status) }}</span>
              {{ categoryLabel(support.active.value.category) }} · #{{ support.active.value.id }}
            </small>
          </div>
          <button type="button" class="sp-ghost" @click="toggleClosed">
            <component :is="closed ? RotateCcw : CheckCircle2" :size="15" />
            {{ closed ? t("Открыть снова") : t("Проблема решена") }}
          </button>
        </header>

        <div ref="threadEl" class="sp-thread">
          <article
            v-for="m in support.activeMessages.value"
            :key="m.id"
            class="sp-msg"
            :class="m.is_staff ? 'staff' : 'mine'"
          >
            <span class="sp-msg-who">{{ m.is_staff ? t("Поддержка Axion") : t("Вы") }}</span>
            <p>{{ m.body }}</p>
            <time>{{ clock(m.created_at) }}</time>
          </article>
          <p v-if="support.active.value.status === 'open' && support.activeMessages.value.length" class="sp-wait">
            <MessageCircle :size="14" /> {{ t("Мы получили обращение и скоро ответим.") }}
          </p>
        </div>

        <form v-if="!closed" class="sp-composer" @submit.prevent="submitReply">
          <textarea
            v-model="reply"
            class="sp-input sp-reply"
            :maxlength="BODY_MAX"
            rows="2"
            :placeholder="t('Написать сообщение…')"
            @keydown="onReplyKey"
          ></textarea>
          <button type="submit" class="sp-send" :disabled="!canSend || !net.online" :aria-label="t('Отправить')">
            <Send :size="16" :stroke-width="2.4" />
          </button>
        </form>
        <p v-else class="sp-closed">{{ t("Обращение закрыто. Откройте его снова, чтобы написать.") }}</p>
      </template>

      <div v-else class="sp-placeholder">
        <LifeBuoy :size="44" />
        <h2>{{ t("Выберите обращение") }}</h2>
        <p>{{ t("Или создайте новое, если нужна помощь.") }}</p>
        <button type="button" class="sp-send" @click="startNew"><Plus :size="15" :stroke-width="2.6" /> {{ t("Новое") }}</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.sp {
  --panel-2: color-mix(in srgb, #fff 3%, var(--panel, #111614));
  --text: #edf2e7;
  --muted: #8a968c;
  --orange: var(--accent);
  display: grid;
  grid-template-columns: 340px minmax(0, 1fr);
  gap: 18px;
  height: calc(100vh - 200px);
  min-height: 520px;
  color: var(--text);
}

.sp-side,
.sp-main {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
}
.sp-side {
  gap: 12px;
  padding: 14px;
}
.sp-main {
  padding: 0;
}

.sp-side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.sp-side-head h1 {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
}
.sp-add {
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
.sp-add.on {
  color: var(--text);
  background: transparent;
  border-color: var(--line, #4a5550);
  box-shadow: none;
}

.sp-tabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 2px;
}
.sp-tabs button {
  padding: 8px 4px;
  font-size: 14px;
  color: var(--muted);
  background: var(--bg-deep, #0b0f0e);
  border: 1px solid var(--line, #343f38);
}
.sp-tabs button.on {
  color: var(--text);
  background: color-mix(in srgb, #fff 6%, var(--panel, #111614));
  border-color: var(--line, #4a5550);
}
.sp-tabs b {
  margin-left: 4px;
  font-weight: 600;
}
.sp-tabs b.hot {
  padding: 1px 6px;
  color: var(--accent-ink, #1b130e);
  background: var(--orange);
}

.sp-hint {
  margin: 4px 2px;
  font-size: 13px;
  color: var(--muted);
}

.sp-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  overflow-y: auto;
  margin: 0 -4px;
  padding: 0 4px;
}
.sp-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
  width: 100%;
  padding: 9px 10px;
  text-align: left;
  color: #c3ccc2;
  background: transparent;
  border-left: 3px solid transparent;
}
.sp-row:hover {
  background: color-mix(in srgb, #fff 6%, var(--panel, #111614));
}
.sp-row.sel {
  background: linear-gradient(90deg, color-mix(in srgb, var(--accent) 18%, var(--panel, #111614)), color-mix(in srgb, #fff 6%, var(--panel, #111614)));
  border-left-color: var(--orange);
}
.sp-row-top {
  display: flex;
  align-items: center;
  gap: 8px;
}
.sp-row-top strong {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
}
.sp-dot {
  flex: none;
  width: 9px;
  height: 9px;
  background: var(--orange);
  box-shadow: 0 0 7px var(--orange);
}
.sp-row-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.sp-row-meta small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--muted);
}

.sp-st {
  flex: none;
  padding: 1px 7px;
  font-size: 11px;
  font-weight: 600;
  color: #c9d3c8;
  background: color-mix(in srgb, #fff 8%, var(--bg-deep, #0b0f0e));
  border: 1px solid var(--line, #343f38);
}
.sp-st.open {
  color: #f1c66e;
  border-color: color-mix(in srgb, #f1c66e 45%, var(--line, #343f38));
}
.sp-st.answered {
  color: #7fe08f;
  border-color: color-mix(in srgb, #7fe08f 45%, var(--line, #343f38));
}
.sp-st.closed {
  color: var(--muted);
}

.sp-noone {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  margin: auto 0;
  padding: 20px 10px;
  text-align: center;
  color: var(--muted);
}
.sp-noone p {
  margin: 0;
  font-size: 14px;
}

/* правая часть */
.sp-chat-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 14px 18px;
  border-bottom: 1px solid var(--line, #343f38);
}
.sp-chat-title {
  min-width: 0;
}
.sp-chat-title h2 {
  margin: 0 0 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 19px;
  font-weight: 650;
}
.sp-chat-title small {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--muted);
}
.sp-ghost {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 12px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
  background: transparent;
  border: 1px solid var(--line, #4a5550);
}
.sp-ghost:hover {
  background: color-mix(in srgb, #fff 6%, var(--panel, #111614));
}

.sp-thread {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  padding: 18px;
  overflow-y: auto;
}
.sp-msg {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-width: min(560px, 82%);
  padding: 10px 14px;
  background: var(--panel-2);
  border: 1px solid var(--line, #343f38);
}
.sp-msg.mine {
  align-self: flex-end;
  background: color-mix(in srgb, var(--accent) 14%, var(--panel, #111614));
  border-color: color-mix(in srgb, var(--accent) 45%, var(--line, #343f38));
}
.sp-msg.staff {
  align-self: flex-start;
  border-left: 3px solid #7fe08f;
}
.sp-msg-who {
  font-size: 12px;
  font-weight: 700;
  color: var(--muted);
}
.sp-msg.staff .sp-msg-who {
  color: #7fe08f;
}
.sp-msg p {
  margin: 0;
  font-size: 15px;
  line-height: 1.45;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.sp-msg time {
  align-self: flex-end;
  font-size: 11px;
  color: var(--muted);
}
.sp-wait {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--muted);
}

.sp-composer {
  display: flex;
  align-items: flex-end;
  gap: 10px;
  padding: 12px 18px 16px;
  border-top: 1px solid var(--line, #343f38);
}
.sp-reply {
  flex: 1;
  min-height: 44px;
  max-height: 140px;
}
.sp-closed {
  margin: 0;
  padding: 16px 18px;
  font-size: 14px;
  text-align: center;
  color: var(--muted);
  border-top: 1px solid var(--line, #343f38);
}

.sp-input {
  width: 100%;
  padding: 10px 12px;
  font-size: 14px;
  color: var(--text);
  background: var(--bg-deep, #0b0f0e);
  border: 1px solid var(--line, #343f38);
  outline: 0;
}
.sp-input:focus {
  border-color: var(--orange);
}
.sp-area,
.sp-reply {
  resize: vertical;
  font-family: inherit;
  line-height: 1.45;
}

.sp-send {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 40px;
  padding: 0 18px;
  font-size: 15px;
  font-weight: 700;
  color: var(--accent-ink, #1b130e);
  background: var(--orange);
  border: 1px solid var(--bg-deep);
  box-shadow: 2px 2px 0 var(--ac-dn4, #8d431e);
}
.sp-send:hover:not(:disabled) {
  background: var(--ac-up1, #f18545);
}
.sp-send:disabled {
  opacity: 0.45;
  cursor: default;
  box-shadow: none;
}

/* форма нового обращения */
.sp-new {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 680px;
  padding: 24px 28px;
  overflow-y: auto;
}
.sp-over {
  font-family: "Press Start 2P", monospace;
  font-size: 9px;
  line-height: 1.5;
  color: var(--orange);
  text-shadow: 1px 1px 0 var(--bg-deep);
}
.sp-new h2 {
  margin: 2px 0 0;
  font-size: 24px;
  font-weight: 700;
}
.sp-lead {
  margin: 0 0 10px;
  font-size: 14px;
  line-height: 1.5;
  color: var(--muted);
}
.sp-label {
  margin-top: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--muted);
}
.sp-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.sp-chip {
  padding: 7px 12px;
  font-size: 14px;
  color: #c3ccc2;
  background: var(--bg-deep, #0b0f0e);
  border: 1px solid var(--line, #343f38);
}
.sp-chip:hover {
  border-color: var(--line-hi, #4a5550);
}
.sp-chip.on {
  color: var(--accent-ink, #1b130e);
  font-weight: 700;
  background: var(--orange);
  border-color: var(--bg-deep);
  box-shadow: 2px 2px 0 var(--ac-dn4, #8d431e);
}
.sp-count {
  align-self: flex-end;
  font-size: 12px;
  color: var(--muted);
}
.sp-error {
  margin: 0;
  padding: 8px 12px;
  font-size: 13px;
  color: #ff8a7e;
  background: color-mix(in srgb, #df6055 12%, var(--bg-deep, #0b0f0e));
  border: 1px solid color-mix(in srgb, #df6055 55%, var(--line, #343f38));
}
.sp-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 6px;
}

.sp-placeholder {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 30px;
  text-align: center;
  color: var(--muted);
}
.sp-placeholder h2 {
  margin: 8px 0 0;
  font-size: 20px;
  color: var(--text);
}
.sp-placeholder p {
  margin: 0 0 10px;
  font-size: 14px;
}
</style>
