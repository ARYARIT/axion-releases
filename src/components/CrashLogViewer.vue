<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { Check, ChevronDown, CircleAlert, CircleCheck, Copy, FileText, Info, Sparkles, TriangleAlert, X } from "@lucide/vue";
import { analyze, importantLines, parseLines, type Problem } from "../lib/logAnalyzer";
import { friendlyError } from "../lib/network";
import { intlLocale, t } from "../lib/i18n";

type LogFile = { kind: "crash" | "log"; name: string; size: number; mtime: number };

const props = defineProps<{
  packId: number;
  packName?: string;
  // открыть конкретный файл (например, свежий отчёт о вылете); иначе берётся самый новый
  file?: { kind: "crash" | "log"; name: string };
}>();
const emit = defineEmits<{ (e: "close"): void }>();

const api = (window as any).api;
const MAX_SHOWN = 4000; // строк в режиме «весь лог»
const MAX_AI_CHARS = 20000;

const closing = ref(false);
function close() {
  if (closing.value) return;
  closing.value = true;
  setTimeout(() => emit("close"), 160);
}

const files = ref<LogFile[]>([]);
const current = ref<LogFile | null>(null);
const text = ref("");
const truncated = ref(false);
const loading = ref(true);
const error = ref("");
const copied = ref(false);
const mode = ref<"important" | "all">("all");
const menuOpen = ref(false);
const aiText = ref("");
const aiError = ref("");
const aiLoading = ref(false);
const pickEl = ref<HTMLElement | null>(null);
let copyTimer: ReturnType<typeof setTimeout> | undefined;

const keyOf = (f: LogFile) => `${f.kind}/${f.name}`;
const fmtDate = (ms: number) => new Date(ms).toLocaleString(intlLocale(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const fmtSize = (n: number) => (n >= 1048576 ? t("{n} МБ", { n: (n / 1048576).toFixed(1) }) : t("{n} КБ", { n: Math.max(1, Math.round(n / 1024)) }));
const fmtNum = (n: number) => n.toLocaleString(intlLocale());
const crashFiles = computed(() => files.value.filter((f) => f.kind === "crash"));
const gameLogs = computed(() => files.value.filter((f) => f.kind === "log"));

const lines = computed(() => parseLines(text.value));
const important = computed(() => importantLines(lines.value));
const problems = computed<Problem[]>(() => (text.value ? analyze(text.value) : []));
const errorCount = computed(() => problems.value.filter((p) => p.level === "error").length);
const shown = computed(() => {
  if (mode.value === "important") return important.value;
  return lines.value.length > MAX_SHOWN ? lines.value.slice(-MAX_SHOWN) : lines.value;
});
const cutNote = computed(() => mode.value === "all" && lines.value.length > MAX_SHOWN);

async function open(f: LogFile) {
  menuOpen.value = false;
  current.value = f;
  loading.value = true;
  error.value = "";
  text.value = "";
  truncated.value = false;
  aiText.value = "";
  aiError.value = "";
  aiLoading.value = false;
  try {
    const r = await api.logsRead(props.packId, f.kind, f.name);
    if (current.value !== f) return; // успели выбрать другой файл
    if (!r.ok) {
      error.value = r.error;
      return;
    }
    text.value = r.data.text;
    truncated.value = r.data.truncated;
    // есть ошибки: сразу показываем только важное
    mode.value = analyze(r.data.text).some((p) => p.level === "error") ? "important" : "all";
  } catch (e) {
    error.value = t("Не удалось прочитать лог: {error}", { error: e instanceof Error ? e.message : String(e) });
  } finally {
    if (current.value === f) loading.value = false;
  }
}

async function copy() {
  if (!shown.value.length) return;
  try {
    await navigator.clipboard.writeText(shown.value.map((l) => l.text).join("\n"));
    copied.value = true;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => (copied.value = false), 1600);
  } catch {
    error.value = t("Не удалось скопировать в буфер обмена");
  }
}

// отправляем на сервер диагностики только отфильтрованный лог, а не весь файл
async function diagnose() {
  if (!current.value || !text.value || aiLoading.value) return;
  let out = important.value.map((l) => l.text).join("\n");
  if (out.length > MAX_AI_CHARS) out = out.slice(-MAX_AI_CHARS);
  const f = current.value;
  aiLoading.value = true;
  aiError.value = "";
  try {
    const r = await api.logsDiagnose({
      name: f.name,
      text: out,
      problems: problems.value.map((p) => ({ title: p.title, detail: p.detail })),
    });
    if (current.value !== f) return; // за это время выбрали другой файл
    if (!r.ok) {
      aiError.value = friendlyError(r.error);
      return;
    }
    aiText.value = r.data;
  } catch (e) {
    aiError.value = friendlyError(t("Не удалось получить ответ: {error}", { error: e instanceof Error ? e.message : String(e) }));
  } finally {
    aiLoading.value = false;
  }
}

function onDocDown(e: MouseEvent) {
  if (menuOpen.value && pickEl.value && !pickEl.value.contains(e.target as Node)) menuOpen.value = false;
}
function onKey(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  if (menuOpen.value) {
    menuOpen.value = false;
    return;
  }
  close();
}

onMounted(async () => {
  window.addEventListener("keydown", onKey);
  document.addEventListener("mousedown", onDocDown);
  try {
    const r = await api.logsList(props.packId);
    if (!r.ok) {
      error.value = r.error;
      loading.value = false;
      return;
    }
    files.value = r.data;
    const wanted = props.file && files.value.find((f) => f.kind === props.file!.kind && f.name === props.file!.name);
    const first = wanted || files.value[0];
    if (first) await open(first);
    else loading.value = false;
  } catch (e) {
    error.value = t("Не удалось получить список логов: {error}", { error: e instanceof Error ? e.message : String(e) });
    loading.value = false;
  }
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKey);
  document.removeEventListener("mousedown", onDocDown);
  clearTimeout(copyTimer);
});
</script>

<template>
  <Teleport to="body">
    <div class="cl-backdrop" :class="{ closing }" @mousedown.self="close()">
      <div class="cl-box" role="dialog" aria-modal="true" :aria-label="t('Лог игры')">
        <header class="cl-head">
          <div class="cl-title">
            <h2>{{ t("Логи игры") }}</h2>
            <p v-if="packName">{{ packName }}</p>
          </div>
          <button class="cl-x" type="button" :aria-label="t('Закрыть')" @click="close()"><X :size="18" /></button>
        </header>

        <div class="cl-cols">
          <section class="cl-main">
            <div class="cl-bar">
              <!-- свой выбор файла -->
              <div v-if="files.length" ref="pickEl" class="cl-pick">
                <button
                  class="cl-pick-btn"
                  :class="{ open: menuOpen }"
                  type="button"
                  aria-haspopup="listbox"
                  :aria-expanded="menuOpen"
                  @click="menuOpen = !menuOpen"
                >
                  <span class="cl-fico" :class="current?.kind">
                    <TriangleAlert v-if="current?.kind === 'crash'" :size="15" />
                    <FileText v-else :size="15" />
                  </span>
                  <span class="cl-pick-name">{{ current?.name ?? t("Выбери файл") }}</span>
                  <small v-if="current">{{ fmtDate(current.mtime) }}</small>
                  <ChevronDown :size="16" class="cl-chev" />
                </button>

                <Transition name="cl-menu">
                  <div v-if="menuOpen" class="cl-menu" role="listbox">
                    <template v-if="crashFiles.length">
                      <div class="cl-group">{{ t("Отчёты о вылете") }} <b>{{ crashFiles.length }}</b></div>
                      <button
                        v-for="f in crashFiles"
                        :key="keyOf(f)"
                        type="button"
                        role="option"
                        class="cl-opt"
                        :class="{ sel: current && keyOf(current) === keyOf(f) }"
                        :aria-selected="!!current && keyOf(current) === keyOf(f)"
                        @click="open(f)"
                      >
                        <span class="cl-fico crash"><TriangleAlert :size="15" /></span>
                        <span class="cl-opt-name">{{ f.name }}</span>
                        <small>{{ fmtDate(f.mtime) }} · {{ fmtSize(f.size) }}</small>
                      </button>
                    </template>
                    <template v-if="gameLogs.length">
                      <div class="cl-group">{{ t("Логи игры") }} <b>{{ gameLogs.length }}</b></div>
                      <button
                        v-for="f in gameLogs"
                        :key="keyOf(f)"
                        type="button"
                        role="option"
                        class="cl-opt"
                        :class="{ sel: current && keyOf(current) === keyOf(f) }"
                        :aria-selected="!!current && keyOf(current) === keyOf(f)"
                        @click="open(f)"
                      >
                        <span class="cl-fico log"><FileText :size="15" /></span>
                        <span class="cl-opt-name">{{ f.name }}</span>
                        <small>{{ fmtDate(f.mtime) }} · {{ fmtSize(f.size) }}</small>
                      </button>
                    </template>
                  </div>
                </Transition>
              </div>
              <span v-else class="cl-muted-inline">{{ t("Файлов нет") }}</span>

              <button class="cl-btn" type="button" :disabled="!shown.length" @click="copy">
                <template v-if="copied"><Check :size="15" /> {{ t("Скопировано") }}</template>
                <template v-else><Copy :size="15" /> {{ t("Копировать") }}</template>
              </button>
            </div>

            <p v-if="truncated" class="cl-hint">{{ t("Лог большой, показан только конец файла.") }}</p>
            <p v-else-if="cutNote" class="cl-hint">{{ t("Показаны последние {n} строк. Включи «Только важное», чтобы увидеть ошибки.", { n: fmtNum(MAX_SHOWN) }) }}</p>
            <p v-if="error" class="cl-err">{{ error }}</p>
            <p v-else-if="loading" class="cl-muted">{{ t("Загрузка…") }}</p>
            <p v-else-if="!files.length" class="cl-muted">{{ t("В этой сборке пока нет логов и отчётов о вылете.") }}</p>
            <div v-else class="cl-log">
              <div v-for="(l, i) in shown" :key="i" class="cl-ln" :class="l.level">{{ l.text || " " }}</div>
              <p v-if="!shown.length" class="cl-muted">{{ t("Файл пустой.") }}</p>
            </div>
          </section>

          <aside class="cl-side">
            <div class="cl-card">
              <div class="cl-card-head">
                <h3>{{ t("Диагностика") }}</h3>
                <span v-if="loading || error || !text" class="cl-badge">—</span>
                <span v-else-if="errorCount" class="cl-badge bad">{{ t("Проблем: {n}", { n: errorCount }) }}</span>
                <span v-else class="cl-badge ok">{{ t("Чисто") }}</span>
              </div>

              <ul v-if="problems.length" class="cl-problems">
                <li v-for="(p, i) in problems" :key="i" :class="p.level">
                  <span class="cl-pico">
                    <CircleAlert v-if="p.level === 'error'" :size="17" />
                    <Info v-else :size="17" />
                  </span>
                  <div>
                    <b>{{ p.title }}</b>
                    <p v-if="p.detail">{{ p.detail }}</p>
                    <p v-if="p.fix" class="fix">{{ p.fix }}</p>
                  </div>
                </li>
              </ul>
              <div v-else-if="text && !loading" class="cl-clean">
                <CircleCheck :size="26" />
                <span>{{ t("Явных причин вылета не найдено") }}</span>
              </div>
              <p v-else class="cl-muted">{{ t("Выбери файл лога.") }}</p>
            </div>

            <div class="cl-card">
              <div class="cl-card-head"><h3>{{ t("Фильтр лога") }}</h3></div>
              <div class="cl-seg" role="group" :aria-label="t('Фильтр лога')">
                <button type="button" :class="{ on: mode === 'important' }" :disabled="!text" @click="mode = 'important'">{{ t("Только важное") }}</button>
                <button type="button" :class="{ on: mode === 'all' }" :disabled="!text" @click="mode = 'all'">{{ t("Весь лог") }}</button>
              </div>
              <p class="cl-count">
                <template v-if="text">{{ t("Строк: {n} из {total}", { n: fmtNum(shown.length), total: fmtNum(lines.length) }) }}</template>
                <template v-else>—</template>
              </p>
            </div>

            <div class="cl-card cl-ai-card">
              <div v-if="aiLoading || aiText || aiError" class="cl-ai-out">
                <p v-if="aiLoading" class="cl-muted">{{ t("ИИ анализирует лог…") }}</p>
                <p v-else-if="aiError" class="cl-err">{{ aiError }}</p>
                <p v-else class="cl-ai-text">{{ aiText }}</p>
              </div>
              <button class="cl-btn cl-ai" type="button" :disabled="!text || loading || aiLoading" @click="diagnose">
                <Sparkles :size="16" />
                {{ aiLoading ? t("Анализируем…") : aiText || aiError ? t("Спросить ещё раз") : t("Диагностика с ИИ") }}
              </button>
              <p class="cl-note">{{ t("На анализ уходит только отфильтрованный лог (ошибки и стеки), а не весь файл.") }}</p>
            </div>
          </aside>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.cl-backdrop {
  position: fixed;
  inset: 0;
  z-index: 950;
  display: grid;
  place-items: center;
  padding: 24px;
  background: color-mix(in srgb, color-mix(in srgb, var(--panel, #111614), #000 60%) 75%, transparent);
  animation: cl-fade 0.2s var(--ease-out);
}
.cl-box {
  width: min(1100px, 100%);
  height: min(700px, calc(100vh - 48px));
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 20px;
  color: #edf2e7;
  background: var(--panel, #111614);
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  box-shadow: 6px 6px 0 var(--bg-deep);
  animation: cl-pop 0.3s var(--ease-spring);
}
.cl-head {
  display: flex;
  justify-content: space-between;
  gap: 16px;
}
.cl-title h2 {
  margin: 0;
  font-size: 20px;
}
.cl-title p {
  margin: 4px 0 0;
  font-size: 13px;
  color: #8a968c;
}
.cl-x {
  flex: none;
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  color: #edf2e7;
  background: transparent;
  border: 1px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
  cursor: pointer;
}
.cl-x:hover {
  border-color: var(--accent);
}
.cl-cols {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 14px;
  min-height: 0;
  flex: 1;
}
.cl-main {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  min-height: 0;
}
.cl-bar {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* ---------- свой выбор файла ---------- */
.cl-pick {
  position: relative;
  flex: 1;
  min-width: 0;
}
.cl-pick-btn {
  width: 100%;
  height: 38px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 10px;
  color: #edf2e7;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
  cursor: pointer;
  transition: border-color 0.15s;
}
.cl-pick-btn:hover,
.cl-pick-btn.open {
  border-color: var(--accent);
}
.cl-pick-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cl-pick-btn small,
.cl-opt small {
  flex: none;
  font-size: 12px;
  color: #8a968c;
}
.cl-chev {
  flex: none;
  color: #8a968c;
  transition: transform 0.18s;
}
.cl-pick-btn.open .cl-chev {
  transform: rotate(180deg);
}
.cl-fico {
  flex: none;
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border: 1px solid var(--line, #343f38);
}
.cl-fico.crash {
  color: #ffb3ab;
  background: #3a1f1c;
  border-color: #a8433a;
}
.cl-fico.log {
  color: #b8e3c4;
  background: #1b2c22;
  border-color: #3d6a4c;
}
.cl-menu {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  z-index: 5;
  max-height: 300px;
  overflow-y: auto;
  padding: 4px;
  background: color-mix(in srgb, var(--panel, #111614), #000 30%);
  border: 1px solid var(--accent);
  box-shadow: 4px 4px 0 var(--bg-deep);
}
.cl-group {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 8px 4px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #8a968c;
}
.cl-group b {
  font-weight: 600;
}
.cl-opt {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 8px;
  color: #c3ccc2;
  text-align: left;
  background: transparent;
  border: 0;
  border-left: 3px solid transparent;
  cursor: pointer;
}
.cl-opt:hover {
  color: #fff;
  background: color-mix(in srgb, var(--panel, #111614), #fff 6%);
}
.cl-opt.sel {
  color: #fff;
  background: linear-gradient(90deg, color-mix(in srgb, var(--accent, #ef762d) 16%, var(--panel, #111614)), color-mix(in srgb, var(--panel, #111614), #fff 8%));
  border-left-color: var(--accent);
}
.cl-opt-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cl-menu-enter-active,
.cl-menu-leave-active {
  transition: opacity 0.14s, transform 0.14s;
}
.cl-menu-enter-from,
.cl-menu-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

/* ---------- лог ---------- */
.cl-log {
  flex: 1;
  min-height: 0;
  padding: 10px 0;
  overflow: auto;
  font: 12px/1.5 Consolas, "Cascadia Mono", monospace;
  color: #b3bdb3;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
  user-select: text;
}
.cl-ln {
  min-width: max-content;
  padding: 0 12px;
  white-space: pre;
  border-left: 3px solid transparent;
}
.cl-ln.error {
  color: #ffb3ab;
  background: rgba(168, 67, 58, 0.14);
  border-left-color: #a8433a;
}
.cl-ln.warn {
  color: #ffd49a;
  border-left-color: #b8832e;
}

/* ---------- правая часть ---------- */
.cl-side {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  overflow-y: auto;
  padding-right: 2px;
}
.cl-card {
  padding: 12px;
  background: color-mix(in srgb, var(--panel, #111614), #000 40%);
  border: 1px solid var(--line, #343f38);
}
.cl-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}
.cl-card-head h3 {
  margin: 0;
  font-size: 14px;
}
.cl-badge {
  padding: 1px 8px;
  font-size: 12px;
  font-weight: 600;
  color: #b3bdb3;
  background: color-mix(in srgb, var(--panel, #111614), #fff 3%);
  border: 1px solid var(--line, #343f38);
}
.cl-badge.bad {
  color: #ffb3ab;
  background: #3a1f1c;
  border-color: #a8433a;
}
.cl-badge.ok {
  color: #b8e3c4;
  background: #1b2c22;
  border-color: #3d6a4c;
}
.cl-problems {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.cl-problems li {
  display: flex;
  gap: 10px;
  padding: 10px;
  background: color-mix(in srgb, var(--panel, #111614), #fff 3%);
  border: 1px solid var(--line, #343f38);
  border-left: 3px solid color-mix(in srgb, var(--line, #343f38), #fff 12%);
}
.cl-problems li.error {
  border-left-color: #df6055;
}
.cl-pico {
  flex: none;
  margin-top: 1px;
  color: #8a968c;
}
.cl-problems li.error .cl-pico {
  color: #ff8d84;
}
.cl-problems b {
  display: block;
  font-size: 13px;
  line-height: 1.3;
}
.cl-problems p {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: #b3bdb3;
  overflow-wrap: anywhere;
}
.cl-problems p.fix {
  color: #ffd49a;
}
.cl-clean {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 18px 0;
  font-size: 13px;
  text-align: center;
  color: #8fcf9f;
  border: 1px dashed var(--line, #343f38);
}
.cl-seg {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px;
}
.cl-seg button {
  padding: 7px 4px;
  font-size: 13px;
  color: #8a968c;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
  cursor: pointer;
}
.cl-seg button.on {
  color: #edf2e7;
  background: color-mix(in srgb, var(--panel, #111614), #fff 8%);
  border-color: var(--accent);
}
.cl-seg button:disabled {
  opacity: 0.5;
  cursor: default;
}
.cl-count {
  margin: 8px 0 0;
  font-size: 12px;
  color: #8a968c;
}
.cl-ai-card {
  margin-top: auto;
}
.cl-ai-out {
  margin-bottom: 10px;
  padding: 10px;
  background: color-mix(in srgb, var(--panel, #111614), #fff 3%);
  border: 1px solid var(--line, #343f38);
  border-left: 3px solid var(--accent);
}
.cl-ai-out p {
  margin: 0;
}
.cl-ai-text {
  font-size: 13px;
  line-height: 1.5;
  color: #dfe6da;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
}
.cl-note {
  margin: 10px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: #8a968c;
}
.cl-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 36px;
  padding: 0 14px;
  font-size: 13px;
  font-weight: 600;
  color: var(--accent-ink, #1b130e);
  background: var(--accent);
  border: 1px solid var(--bg-deep);
  box-shadow: 2px 2px 0 color-mix(in srgb, var(--accent, #ef762d), #000 45%);
  cursor: pointer;
}
.cl-btn:disabled {
  opacity: 0.6;
  cursor: default;
}
.cl-ai {
  width: 100%;
  height: 40px;
}
.cl-muted,
.cl-muted-inline {
  margin: 8px 0;
  font-size: 14px;
  color: #8a968c;
}
.cl-muted-inline {
  flex: 1;
  margin: 0;
}
.cl-hint {
  margin: 0;
  font-size: 12px;
  color: #ffc46b;
}
.cl-err {
  margin: 8px 0;
  font-size: 14px;
  color: #ff8d84;
}
@media (max-width: 800px) {
  .cl-cols {
    grid-template-columns: 1fr;
  }
}
.cl-backdrop.closing {
  animation: cl-fade-out 0.16s ease-in forwards;
  pointer-events: none;
}
.cl-backdrop.closing .cl-box {
  animation: cl-pop-out 0.16s ease-in forwards;
}
@keyframes cl-fade {
  from { opacity: 0; }
}
@keyframes cl-pop {
  from { opacity: 0; transform: translateY(20px) scale(0.96); }
}
@keyframes cl-fade-out {
  to { opacity: 0; }
}
@keyframes cl-pop-out {
  to { opacity: 0; transform: translateY(10px) scale(0.97); }
}
</style>