<script setup lang="ts">
import { ref } from "vue";
import { gameInvites } from "../lib/gameInvites";
import { t } from "../lib/i18n";

// Подключи один раз в App.vue: <GameInviteToasts />
const error = ref("");
let errTimer: ReturnType<typeof setTimeout> | null = null;
const busy = ref<number | null>(null);

async function answer(id: number, accept: boolean) {
  busy.value = id;
  const r = await gameInvites.respond(id, accept);
  busy.value = null;
  if (!r.ok) {
    error.value = r.error ?? "";
    if (errTimer) clearTimeout(errTimer);
    errTimer = setTimeout(() => (error.value = ""), 5000);
  }
}
</script>

<template>
  <div class="gi-wrap">
    <div v-for="v in gameInvites.pending.value" :key="v.invite.id" class="gi-card">
      <div class="gi-text">
        <b>{{ v.name || t("Друг") }}</b> {{ t("зовёт тебя играть") }}
        <small>{{ v.session?.pack_name }} · {{ v.session?.mc_version }} {{ v.session?.loader }}</small>
      </div>
      <div class="gi-btns">
        <button class="ok" :disabled="busy === v.invite.id" @click="answer(v.invite.id, true)">{{ t("Принять") }}</button>
        <button class="no" :disabled="busy === v.invite.id" @click="answer(v.invite.id, false)">{{ t("Отклонить") }}</button>
      </div>
    </div>
    <div v-if="error" class="gi-card gi-err">{{ error }}</div>
  </div>
</template>

<style scoped>
.gi-wrap {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 9000;
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-width: 360px;
}
.gi-card {
  padding: 12px 14px;
  color: var(--text, #fff);
  background: var(--panel, #1b1f24);
  border: 1px solid var(--accent, #5b8cff);
  border-radius: 10px;
  box-shadow: 0 14px 40px -12px rgba(0, 0, 0, 0.7);
}
.gi-text small {
  display: block;
  margin-top: 2px;
  opacity: 0.65;
}
.gi-btns {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}
.gi-btns button {
  flex: 1;
  padding: 6px 10px;
  color: inherit;
  cursor: pointer;
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 8px;
}
.gi-btns .ok {
  background: var(--accent, #5b8cff);
  border-color: transparent;
}
.gi-btns button:disabled {
  opacity: 0.5;
  cursor: default;
}
.gi-err {
  border-color: #ed4245;
}
</style>