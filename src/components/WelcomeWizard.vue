<script setup lang="ts">
import { computed, ref } from "vue";
import { ArrowLeft, ArrowRight, Check } from "@lucide/vue";
import logo from "../assets/logo.png";
import { LANGS, t } from "../lib/i18n";
import { THEMES, ui } from "../lib/settings";
import { LEGAL_VERSION, legalDoc } from "../lib/legal";

const emit = defineEmits<{ (e: "done"): void }>();

const step = ref(0);
const STEPS = 4;
const TERMS_STEP = 2;
const accepted = ref(false);
const doc = computed(() => legalDoc(ui.lang));
const themeName = (name: string) => t(name);
const lastStep = computed(() => step.value === STEPS - 1);
const blocked = computed(() => step.value === TERMS_STEP && !accepted.value);

function next() {
  if (blocked.value) return;
  if (lastStep.value) {
    try {
      localStorage.setItem("nexus.terms.v1", JSON.stringify({ version: LEGAL_VERSION, at: new Date().toISOString() }));
    } catch { /* без хранилища согласие просто будет запрошено снова */ }
    emit("done");
  }
  else step.value++;
}
</script>

<template>
  <div class="ww" role="dialog" aria-modal="true" :aria-label="t('Добро пожаловать')">
    <div class="ww-card">
      <i class="ww-bar" aria-hidden="true"></i>

      <div class="ww-dots" aria-hidden="true">
        <i v-for="n in STEPS" :key="n" :class="{ on: n - 1 <= step }"></i>
      </div>

      <!-- 1: приветствие и язык -->
      <section v-if="step === 0" class="ww-step">
        <img :src="logo" class="ww-logo" alt="" draggable="false" />
        <span class="ww-over">{{ t("ПЕРВЫЙ ЗАПУСК") }}</span>
        <h1>{{ t("Добро пожаловать в Axion") }}</h1>
        <p class="ww-lead">{{ t("Давайте быстро настроим лаунчер. Это займёт меньше минуты, всё можно изменить позже в настройках.") }}</p>
        <label class="ww-label" for="ww-lang">{{ t("Язык интерфейса") }}</label>
        <select id="ww-lang" v-model="ui.lang" class="ww-input">
          <option v-for="l in LANGS" :key="l.id" :value="l.id">{{ l.name }}</option>
        </select>
      </section>

      <!-- 2: тема -->
      <section v-else-if="step === 1" class="ww-step">
        <span class="ww-over">{{ t("ВНЕШНИЙ ВИД") }}</span>
        <h1>{{ t("Выберите цветовую тему") }}</h1>
        <p class="ww-lead">{{ t("Акцентный цвет лаунчера. Остальное оформление настраивается в разделе «Настройки».") }}</p>
        <div class="ww-themes">
          <button
            v-for="th in THEMES"
            :key="th.id"
            type="button"
            class="ww-theme"
            :class="{ on: ui.theme === th.id }"
            :style="{ '--c': th.accent, '--b': th.bg }"
            @click="ui.theme = th.id"
          >
            <span class="ww-swatch"><i></i><Check v-if="ui.theme === th.id" :size="16" :stroke-width="3" /></span>
            <span>{{ themeName(th.name) }}</span>
          </button>
        </div>
      </section>

      <!-- 3: соглашение и конфиденциальность -->
      <section v-else-if="step === TERMS_STEP" class="ww-step">
        <span class="ww-over">{{ t("ДОКУМЕНТЫ") }}</span>
        <h1>{{ t("Соглашение и конфиденциальность") }}</h1>
        <div class="ww-doc" tabindex="0">
          <h2>{{ doc.title }}</h2>
          <template v-for="sec in doc.sections" :key="sec.h">
            <h3>{{ sec.h }}</h3>
            <p v-for="(para, i) in sec.p" :key="i">{{ para }}</p>
          </template>
        </div>
        <label class="ww-accept">
          <input v-model="accepted" type="checkbox" />
          <span>{{ t("Я прочитал(а) и принимаю условия использования и политику конфиденциальности") }}</span>
        </label>
      </section>

      <!-- 4: готово -->
      <section v-else class="ww-step">
        <img :src="logo" class="ww-logo" alt="" draggable="false" />
        <span class="ww-over">{{ t("ВСЁ ГОТОВО") }}</span>
        <h1>{{ t("Остался вход в аккаунт") }}</h1>
        <p class="ww-lead">{{ t("Войдите или создайте аккаунт, чтобы играть с друзьями, получать достижения и сохранять профиль.") }}</p>
      </section>

      <footer class="ww-foot">
        <button v-if="step > 0" type="button" class="ww-ghost" @click="step--">
          <ArrowLeft :size="15" :stroke-width="2.6" /> {{ t("Назад") }}
        </button>
        <span v-else></span>
        <button type="button" class="ww-next" :disabled="blocked" @click="next">
          {{ lastStep ? t("Войти") : t("Далее") }}
          <ArrowRight :size="15" :stroke-width="2.6" />
        </button>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.ww {
  --text: #edf2e7;
  --muted: #8a968c;
  position: fixed;
  inset: 0;
  z-index: 200;
  display: grid;
  place-items: center;
  padding: 24px;
  color: var(--text);
  background-color: var(--bg);
  background-image:
    linear-gradient(color-mix(in srgb, var(--panel) 20%, transparent) 1px, transparent 1px),
    linear-gradient(90deg, color-mix(in srgb, var(--panel) 20%, transparent) 1px, transparent 1px),
    radial-gradient(circle at 70% 20%, color-mix(in srgb, var(--accent) 12%, transparent), transparent 40%);
  background-size: 32px 32px, 32px 32px, 100% 100%;
}
.ww-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 18px;
  width: min(560px, 100%);
  min-height: 520px;
  padding: 30px 34px 24px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--panel), #fff 3%), var(--panel));
  border: 2px solid var(--line, #343f38);
  box-shadow: 0 0 0 2px var(--bg-deep, #0b0f0e), 6px 6px 0 2px rgba(0, 0, 0, 0.45);
}
.ww-bar {
  position: absolute;
  inset: 0 0 auto 0;
  height: 4px;
  background: var(--accent);
}
.ww-dots {
  display: flex;
  gap: 6px;
}
.ww-dots i {
  width: 28px;
  height: 5px;
  background: var(--line, #343f38);
}
.ww-dots i.on {
  background: var(--accent);
}

.ww-step {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 10px;
}
.ww-logo {
  width: 56px;
  height: 56px;
  object-fit: contain;
  filter: drop-shadow(0 0 8px color-mix(in srgb, var(--accent) 45%, transparent));
}
.ww-over {
  font-family: "Press Start 2P", monospace;
  font-size: 9px;
  line-height: 1.5;
  color: var(--accent);
  text-shadow: 1px 1px 0 var(--bg-deep);
}
.ww-step h1 {
  margin: 0;
  font-family: Inter, "Segoe UI", Roboto, Arial, sans-serif;
  font-size: 28px;
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: -0.01em;
}
.ww-lead {
  margin: 0 0 8px;
  font-size: 15px;
  line-height: 1.55;
  color: var(--muted);
}
.ww-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--muted);
}
.ww-input {
  width: 100%;
  height: 42px;
  padding: 0 12px;
  font-size: 15px;
  color: var(--text);
  background: var(--bg-deep, #0b0f0e);
  border: 1px solid var(--line, #343f38);
  outline: 0;
}
.ww-input:focus {
  border-color: var(--accent);
}

.ww-themes {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}
.ww-theme {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 12px 8px;
  font-size: 14px;
  color: #c3ccc2;
  background: var(--bg-deep, #0b0f0e);
  border: 1px solid var(--line, #343f38);
}
.ww-theme:hover {
  border-color: var(--line-hi, #4a5550);
}
.ww-theme.on {
  color: var(--text);
  border-color: var(--c);
  box-shadow: 0 0 0 1px var(--c);
}
.ww-swatch {
  position: relative;
  display: grid;
  place-items: center;
  width: 100%;
  height: 46px;
  color: var(--accent-ink, #1b130e);
  background: var(--b);
  border: 1px solid var(--line, #343f38);
}
.ww-swatch i {
  position: absolute;
  inset: 10px;
  background: var(--c);
  opacity: 0.95;
}
.ww-swatch svg {
  position: relative;
}

.ww-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.ww-next,
.ww-ghost {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 40px;
  padding: 0 18px;
  font-size: 15px;
  font-weight: 700;
}
.ww-next {
  color: var(--accent-ink, #1b130e);
  background: var(--accent);
  border: 1px solid var(--bg-deep);
  box-shadow: 2px 2px 0 var(--ac-dn4, #8d431e);
}
.ww-next:hover {
  background: var(--ac-up1, #f18545);
}
.ww-next:disabled {
  opacity: 0.45;
  cursor: default;
  box-shadow: none;
}
.ww-doc {
  flex: 1;
  min-height: 170px;
  max-height: 250px;
  padding: 12px 14px;
  overflow-y: auto;
  font-size: 13px;
  line-height: 1.5;
  color: #c3ccc2;
  background: var(--bg-deep, #0b0f0e);
  border: 1px solid var(--line, #343f38);
}
.ww-doc h2 { margin: 0 0 8px; font-size: 15px; color: var(--text); }
.ww-doc h3 { margin: 12px 0 4px; font-size: 13px; color: var(--text); }
.ww-doc p { margin: 0 0 6px; }
.ww-accept {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  font-size: 14px;
  line-height: 1.4;
  cursor: pointer;
}
.ww-accept input {
  flex: none;
  width: 18px;
  height: 18px;
  margin-top: 1px;
  accent-color: var(--accent);
}
.ww-ghost {
  color: var(--text);
  background: transparent;
  border: 1px solid var(--line, #4a5550);
}
.ww-ghost:hover {
  background: color-mix(in srgb, #fff 6%, var(--panel));
}
</style>
