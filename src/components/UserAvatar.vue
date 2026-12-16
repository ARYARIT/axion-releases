<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { friends } from "../lib/friends";
import { avatarUrl, myHead } from "../lib/avatar";
import { styleOf } from "../lib/profileStyle";

// Содержимое круглой/квадратной плитки аватара: голова скина или, если её нет, первая буква ника.
// custom: undefined = загруженный аватар игрока, null = только голова скина, строка = показать её (предпросмотр)
const props = defineProps<{ userId?: string | null; name?: string; custom?: string | null }>();

const failed = ref(false);
const isMe = computed(() => !!props.userId && props.userId === friends.userId.value);
const customSrc = computed(() => {
  if (props.custom !== undefined) return props.custom;
  return styleOf(props.userId).avatar_url;
});
const src = computed(() => {
  if (customSrc.value) return customSrc.value;
  if (!props.userId) return "";
  return isMe.value ? myHead.value : avatarUrl(props.userId);
});
const letter = computed(() => props.name?.[0]?.toUpperCase() ?? "P");

watch(() => [props.userId, customSrc.value], () => (failed.value = false));
</script>

<template>
  <img v-if="src && !failed" :src="src" :class="['ua-img', { head: !customSrc }]" alt="" draggable="false" @error="failed = true" />
  <template v-else>{{ letter }}</template>
</template>

<style scoped>
.ua-img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  user-select: none;
}
.ua-img.head {
  image-rendering: pixelated;
}
</style>