<script setup lang="ts">
import { computed } from "vue";
import { appUpdate } from "../lib/appUpdate";
import { t } from "../lib/i18n";

// Плашка обновления лаунчера. Подключается один раз в App.vue: <UpdateBanner />
const s = appUpdate.state;

const speed = computed(() => {
  const v = s.value.speed ?? 0;
  return v > 1024 * 1024 ? (v / 1024 / 1024).toFixed(1) + " " + t("МБ/с") : Math.round(v / 1024) + " " + t("КБ/с");
});
const notes = computed(() => (s.value.notes ?? "").split("\n").slice(0, 6).join("\n"));
const busy = computed(() => s.value.error === "busy");

// обычная плашка показывается, пока обновление не обязательное
const showCard = computed(
  () => !appUpdate.forced.value && !appUpdate.dismissed.value && ["available", "downloading", "downloaded"].includes(s.value.status),
);
</script>

<template>
  <!-- Обязательное обновление: лаунчер ниже минимальной версии, закрыть нельзя -->
  <div v-if="appUpdate.forced.value" class="up-force">
    <div class="up-box">
      <h2>{{ t("Нужно обновить лаунчер") }}</h2>
      <p>{{ appUpdate.message.value || t("Эта версия лаунчера устарела и больше не работает с сервером. Обновись, чтобы продолжить.") }}</p>
      <p class="up-ver">{{ t("Твоя версия") }}: {{ s.current }} · {{ t("нужна не ниже") }}: {{ appUpdate.minVersion.value }}</p>

      <div v-if="s.status === 'downloading'" class="up-bar"><i :style="{ width: (s.percent ?? 0) + '%' }" /></div>
      <p v-if="s.status === 'downloading'" class="up-ver">{{ s.percent ?? 0 }}% · {{ speed }}</p>

      <button v-if="s.status === 'available'" class="up-btn" @click="appUpdate.download()">{{ t("Скачать обновление") }}</button>
      <button v-else-if="s.status === 'downloaded'" class="up-btn" @click="appUpdate.install()">{{ t("Перезапустить и обновить") }}</button>
      <button v-else-if="s.status !== 'downloading'" class="up-btn" @click="appUpdate.check()">{{ t("Проверить обновление") }}</button>

      <p v-if="busy" class="up-err">{{ t("Игра запущена: закрой её, потом обнови лаунчер.") }}</p>
      <p v-else-if="s.status === 'error'" class="up-err">{{ s.error }}</p>
      <p v-else-if="s.status === 'none'" class="up-err">{{ t("Новая версия ещё не опубликована. Попробуй позже.") }}</p>
    </div>
  </div>

  <!-- Обычная плашка -->
  <Transition name="up">
    <div v-if="showCard" class="up-card">
      <template v-if="s.status === 'available'">
        <div class="up-title">{{ t("Доступно обновление") }} <b>v{{ s.version }}</b></div>
        <pre v-if="notes" class="up-notes">{{ notes }}</pre>
        <div class="up-row">
          <button class="up-btn" @click="appUpdate.download()">{{ t("Скачать") }}</button>
          <button class="up-ghost" @click="appUpdate.dismissed.value = true">{{ t("Позже") }}</button>
        </div>
      </template>

      <template v-else-if="s.status === 'downloading'">
        <div class="up-title">{{ t("Скачиваю обновление") }} <b>v{{ s.version }}</b></div>
        <div class="up-bar"><i :style="{ width: (s.percent ?? 0) + '%' }" /></div>
        <div class="up-ver">{{ s.percent ?? 0 }}% · {{ speed }}</div>
      </template>

      <template v-else>
        <div class="up-title">{{ t("Обновление скачано") }} <b>v{{ s.version }}</b></div>
        <div class="up-row">
          <button class="up-btn" @click="appUpdate.install()">{{ t("Перезапустить и обновить") }}</button>
          <button class="up-ghost" @click="appUpdate.dismissed.value = true">{{ t("Позже") }}</button>
        </div>
        <div v-if="busy" class="up-err">{{ t("Игра запущена: закрой её, потом обнови лаунчер.") }}</div>
        <div v-else class="up-ver">{{ t("Если закрыть лаунчер, обновление поставится само.") }}</div>
      </template>
    </div>
  </Transition>
</template>

<style scoped>
.up-card {
  position: fixed;
  left: 20px;
  bottom: 20px;
  z-index: 9100;
  width: 320px;
  padding: 14px 16px;
  color: var(--text, #fff);
  background: var(--panel, #1b1f24);
  border: 1px solid var(--accent, #5b8cff);
  border-radius: var(--radius, 0);
  box-shadow: 0 14px 40px -12px rgba(0, 0, 0, 0.7), 0 0 24px -10px var(--accent, #5b8cff);
}
.up-title {
  font-size: 14px;
  line-height: 1.4;
}
.up-title b {
  color: var(--accent, #5b8cff);
}
.up-notes {
  max-height: 110px;
  padding: 0;
  margin: 8px 0 0;
  overflow: auto;
  font: inherit;
  font-size: 12px;
  line-height: 1.45;
  white-space: pre-wrap;
  opacity: 0.8;
}
.up-row {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}
.up-btn,
.up-ghost {
  padding: 8px 14px;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  border-radius: var(--radius, 0);
}
.up-btn {
  color: #fff;
  background: linear-gradient(180deg, var(--accent, #5b8cff), color-mix(in srgb, var(--accent, #5b8cff) 68%, #000));
  border: 0;
  box-shadow: 0 6px 18px -6px var(--accent, #5b8cff);
}
.up-btn:hover {
  filter: brightness(1.1);
}
.up-ghost {
  color: inherit;
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.25);
}
.up-bar {
  height: 6px;
  margin-top: 10px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.12);
}
.up-bar i {
  display: block;
  height: 100%;
  background: var(--accent, #5b8cff);
  transition: width 0.3s;
}
.up-ver {
  margin-top: 8px;
  font-size: 12px;
  opacity: 0.65;
}
.up-err {
  margin-top: 8px;
  font-size: 12px;
  color: #ff8d84;
}
.up-force {
  position: fixed;
  inset: 0;
  z-index: 99999;
  display: grid;
  place-items: center;
  background: rgba(0, 0, 0, 0.82);
  backdrop-filter: blur(6px);
}
.up-box {
  width: min(440px, 90vw);
  padding: 26px 28px;
  color: var(--text, #fff);
  background: var(--panel, #1b1f24);
  border: 1px solid var(--accent, #5b8cff);
  border-radius: var(--radius, 0);
}
.up-box h2 {
  margin: 0 0 10px;
  font-size: 20px;
}
.up-box p {
  margin: 0 0 10px;
  line-height: 1.5;
}
.up-box .up-btn {
  width: 100%;
  margin-top: 10px;
}
.up-enter-active,
.up-leave-active {
  transition: opacity 0.25s, transform 0.25s;
}
.up-enter-from,
.up-leave-to {
  opacity: 0;
  transform: translateY(12px);
}
</style>