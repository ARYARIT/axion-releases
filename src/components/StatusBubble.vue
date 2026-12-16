<script setup lang="ts">
import { computed } from "vue";
import McIcon from "./McIcon.vue";
import { activeStatus, styleOf, type Status } from "../lib/profileStyle";
import { t } from "../lib/i18n";

// Статус-бабл игрока: иконка (эмодзи или предмет Minecraft) и короткий текст.
// Либо передайте status (предпросмотр), либо userId (статус подтянется сам).
// inline = компактная строка без рамки, для списков друзей.
const props = defineProps<{
  userId?: string | null;
  status?: Status | null;
  inline?: boolean;
}>();

const st = computed(() => activeStatus(props.status !== undefined ? props.status : styleOf(props.userId).status));

const hint = computed(() => {
  const until = st.value?.until;
  if (!until) return "";
  const min = Math.max(1, Math.round((new Date(until).getTime() - Date.now()) / 60000));
  return min >= 60 ? t("Очистится через {n} ч", { n: Math.round(min / 60) }) : t("Очистится через {n} мин", { n: min });
});
</script>

<template>
  <div v-if="st" :class="['sb', { inline }]" :title="hint || undefined">
    <McIcon v-if="st.icon" :icon="st.icon" :size="inline ? 16 : 22" />
    <span v-if="st.text" class="sb-text">{{ st.text }}</span>
  </div>
</template>

<style>
.sb {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  margin-bottom: 8px;
  padding: 6px 11px;
  font-size: 13px;
  color: var(--text, #edf2e7);
  background: color-mix(in srgb, var(--accent, #ef762d) 13%, var(--panel-2, #151c19));
  border: 1px solid color-mix(in srgb, var(--accent, #ef762d) 40%, var(--line, #343f38));
  box-shadow: 3px 3px 0 var(--bg-deep, #0b0f0e);
}
/* хвостик бабла смотрит на аватар */
.sb::before {
  content: "";
  position: absolute;
  left: -6px;
  top: 50%;
  width: 9px;
  height: 9px;
  margin-top: -5px;
  background: inherit;
  border-left: 1px solid color-mix(in srgb, var(--accent, #ef762d) 40%, var(--line, #343f38));
  border-bottom: 1px solid color-mix(in srgb, var(--accent, #ef762d) 40%, var(--line, #343f38));
  transform: rotate(45deg);
}
.sb-text {
  min-width: 0;
  overflow-wrap: anywhere;
}
/* компактная строка под ником в списке друзей */
.sb.inline {
  display: flex;
  gap: 5px;
  margin: 0;
  padding: 0;
  font-size: 12px;
  color: var(--muted, #8a968c);
  background: none;
  border: 0;
  box-shadow: none;
}
.sb.inline::before {
  display: none;
}
.sb.inline .sb-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>