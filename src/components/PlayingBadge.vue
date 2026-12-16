<script setup lang="ts">
import { computed } from "vue";
import { Gamepad2 } from "@lucide/vue";
import { loaderTint, parsePlaying } from "../lib/playingInfo";
import { t } from "../lib/i18n";

const props = defineProps<{ raw?: string | null; compact?: boolean }>();
const info = computed(() => parsePlaying(props.raw));
</script>

<template>
  <span v-if="info" class="pb" :class="{ compact }" :title="t('Играет сейчас')">
    <Gamepad2 :size="compact ? 12 : 14" />
    <b class="pb-name">{{ info.name }}</b>
    <em v-if="info.mc" class="pb-chip">{{ info.mc }}</em>
    <em v-if="info.loader" class="pb-chip" :style="{ '--c': loaderTint(info.loader) }">{{ info.loader }}</em>
  </span>
</template>

<style scoped>
.pb {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  max-width: 100%;
  min-width: 0;
  padding: 4px 10px;
  font-size: 13px;
  color: #a9e2b1;
  background: linear-gradient(180deg, rgba(104, 187, 93, 0.2), rgba(104, 187, 93, 0.08));
  border: 1px solid rgba(104, 187, 93, 0.5);
  box-shadow: 0 0 14px -6px rgba(104, 187, 93, 0.8);
  vertical-align: middle;
}
.pb svg {
  flex: none;
}
.pb-name {
  min-width: 0;
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pb-chip {
  flex: none;
  padding: 1px 6px;
  font-size: 11.5px;
  font-style: normal;
  line-height: 1.5;
  color: var(--c, var(--muted, #9aa59d));
  background: rgba(0, 0, 0, 0.25);
  border: 1px solid color-mix(in srgb, var(--c, #9aa59d) 45%, transparent);
}
.pb.compact {
  gap: 5px;
  padding: 2px 8px;
  font-size: 12px;
}
.pb.compact .pb-chip {
  padding: 0 5px;
  font-size: 11px;
}
</style>