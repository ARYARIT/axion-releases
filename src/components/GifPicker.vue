<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import NetworkNotice from "./NetworkNotice.vue";
import { isNetworkError, onBackOnline } from "../lib/network";
import { t } from "../lib/i18n";
import { ui } from "../lib/settings";

const KEY = (import.meta as any).env?.VITE_GIPHY_KEY as string | undefined;

type Gif = { id: string; preview: string; url: string; title: string };

const emit = defineEmits<{
  (e: "pick", gif: { url: string }): void;
}>();

const query = ref("");
const items = ref<Gif[]>([]);
const loading = ref(false);
const error = ref("");
const offline = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;

// имя файла и строка выделяются тегом <code>, поэтому подставляем их с маркерами и режем текст по ним
const hint = computed(() =>
  t("Добавьте в файл {file} строку {line} (бесплатный ключ выдаётся на developers.giphy.com) и перезапустите лаунчер.", {
    file: "\u0001.env\u0001",
    line: `\u0001VITE_GIPHY_KEY=${t("ваш_ключ")}\u0001`,
  }).split("\u0001"),
);

async function load(q: string) {
  if (!KEY) return;
  loading.value = true;
  error.value = "";
  offline.value = false;
  try {
    const base = "https://api.giphy.com/v1/gifs";
    const common = `api_key=${encodeURIComponent(KEY)}&limit=24&rating=pg-13`;
    const url = q.trim()
      ? `${base}/search?${common}&lang=${encodeURIComponent(ui.lang)}&q=${encodeURIComponent(q.trim())}`
      : `${base}/trending?${common}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as {
      data: { id: string; title: string; images: Record<string, { url: string }> }[];
    };
    items.value = json.data.map((g) => ({
      id: g.id,
      title: g.title,
      preview: g.images.fixed_height_small?.url ?? g.images.fixed_height.url,
      url: g.images.fixed_height.url,
    }));
  } catch (err) {
    offline.value = isNetworkError(err);
    error.value = t("Не удалось загрузить GIF. Проверьте интернет и ключ Giphy.");
    console.error("giphy:", err);
  } finally {
    loading.value = false;
  }
}

function onInput() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => load(query.value), 350);
}

onBackOnline(() => {
  if (error.value) load(query.value);
});

onMounted(() => load(""));
</script>

<template>
  <div class="gif" role="dialog" :aria-label="t('Выбор GIF')">
    <template v-if="KEY">
      <input v-model="query" type="search" :placeholder="t('Поиск GIF')" @input="onInput" />
      <NetworkNotice v-if="error && offline" compact :busy="loading" @retry="load(query)" />
      <p v-else-if="error" class="gif-msg err">{{ error }}</p>
      <p v-else-if="loading" class="gif-msg">{{ t("Загрузка…") }}</p>
      <p v-else-if="!items.length" class="gif-msg">{{ t("Ничего не найдено") }}</p>
      <div class="gif-grid">
        <button v-for="g in items" :key="g.id" type="button" :title="g.title" @click="emit('pick', { url: g.url })">
          <img :src="g.preview" :alt="g.title" loading="lazy" />
        </button>
      </div>
      <small class="gif-credit">{{ t("Работает на GIPHY") }}</small>
    </template>
    <div v-else class="gif-off">
      <strong>{{ t("Поиск GIF пока не подключён") }}</strong>
      <p>
        <template v-for="(s, i) in hint" :key="i"><code v-if="i % 2">{{ s }}</code><template v-else>{{ s }}</template></template>
      </p>
      <p>{{ t("А пока GIF-файлы можно отправлять кнопкой «Фото».") }}</p>
    </div>
  </div>
</template>

<style scoped>
.gif {
  width: 340px;
  padding: 10px;
  background: var(--panel, #151c19);
  border: 1px solid var(--line, #4a5550);
  box-shadow: 4px 4px 0 var(--bg-deep, #050706);
}
.gif input {
  width: 100%;
  height: 36px;
  padding: 0 10px;
  font-size: 14px;
  color: #edf2e7;
  background: var(--bg-deep, #0b0f0e);
  border: 1px solid var(--line, #343f38);
  outline: 0;
}
.gif input:focus {
  border-color: var(--accent);
}
.gif-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 6px;
  max-height: 260px;
  margin-top: 8px;
  overflow-y: auto;
}
.gif-grid button {
  padding: 0;
  background: var(--bg-deep, #0b0f0e);
  border: 1px solid transparent;
}
.gif-grid button:hover {
  border-color: var(--accent);
}
.gif-grid img {
  display: block;
  width: 100%;
  height: 90px;
  object-fit: cover;
}
.gif-msg {
  margin: 10px 0 0;
  font-size: 13px;
  color: #8a968c;
}
.gif-msg.err {
  color: #ff8d84;
}
.gif-credit {
  display: block;
  margin-top: 8px;
  font-size: 11px;
  color: #8a968c;
  text-align: right;
}
.gif-off {
  font-size: 14px;
  line-height: 1.5;
  color: #c3ccc2;
}
.gif-off p {
  margin: 8px 0 0;
  color: #8a968c;
}
.gif-off code {
  padding: 1px 5px;
  font-size: 12px;
  background: var(--bg-deep, #0b0f0e);
  border: 1px solid var(--line, #343f38);
}
</style>