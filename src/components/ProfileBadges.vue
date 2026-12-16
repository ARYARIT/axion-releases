<script setup lang="ts">
import { computed, watch } from "vue";
import BadgeEmblem from "./BadgeEmblem.vue";
import { badges } from "../lib/badges";
import { glyphSvg } from "../lib/badgeCatalog";
import { t } from "../lib/i18n";

const props = defineProps<{ userId?: string | null }>();

const list = computed(() => badges.shownOf(props.userId));
const total = computed(() => badges.totalOf(props.userId));

watch(
  () => props.userId,
  (id) => {
    if (id) void badges.loadBadgesOf([id]);
  },
  { immediate: true },
);
</script>

<template>
  <div v-if="list.length" class="pbg">
    <span v-for="b in list" :key="b.code" class="pbg-i" :title="`${t(b.name)}: ${t(b.desc)}`">
      <BadgeEmblem :tier="b.tier" :svg="glyphSvg(b.icon)" :size="36" />
    </span>
    <small v-if="total">{{ t("Достижений: {n}", { n: total }) }}</small>
  </div>
</template>

<style scoped>
.pbg {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}
.pbg-i {
  display: inline-flex;
  transition: transform 0.2s;
}
.pbg-i:hover {
  transform: translateY(-2px) scale(1.06);
}
.pbg small {
  margin-left: 4px;
  font-size: 12px;
  color: var(--muted, #9aa59d);
}
</style>