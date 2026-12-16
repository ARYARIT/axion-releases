<script setup lang="ts">
import { t } from "../lib/i18n";
import { computed } from "vue";

const props = defineProps<{ pack: Modpack; selected: boolean }>();
const emit = defineEmits<{
  (e: "toggle"): void;
  (e: "play"): void;
  (e: "edit"): void;
  (e: "favorite"): void;
}>();

const LOADERS: Record<string, string> = {
  forge: "Forge",
  fabric: "Fabric",
  neoforge: "NeoForge",
};
const loaderName = computed(() => LOADERS[props.pack.loader] ?? props.pack.loader);
const ram = (mb: number) => `${+(mb / 1024).toFixed(2)} ${t("ГБ")}`;
</script>

<template>
  <article
    class="pack"
    :class="[pack.loader, { selected }]"
    @click="emit('toggle')"
  >
    <div class="pack-art">
      <template v-if="pack.icon">
        <img class="pack-art-bg" :src="pack.icon" alt="" draggable="false" />
        <img class="pack-logo" :src="pack.icon" alt="" draggable="false" />
      </template>
      <span v-else class="pack-letter">{{ pack.name[0]?.toUpperCase() }}</span>

      <button
        type="button"
        class="pack-fav"
        :class="{ on: pack.favorite }"
        :title="pack.favorite ? t('Убрать из избранного') : t('В избранное')"
        @click.stop="emit('favorite')"
      >
        {{ pack.favorite ? "★" : "☆" }}
      </button>
      <span class="pack-badge">{{ loaderName }}</span>
    </div>

    <div class="pack-body">
      <h3 :title="pack.name">{{ pack.name }}</h3>
      <div class="pack-meta">
        <span>{{ loaderName }}</span>
        <i>•</i>
        <span>Minecraft {{ pack.mc_version }}</span>
      </div>
      <p class="pack-desc">{{ pack.description || t("Без описания") }}</p>

      <div class="pack-specs">
        <span>Java {{ pack.java_version }}</span>
        <span>{{ ram(pack.ram_min) }} – {{ ram(pack.ram_max) }}</span>
      </div>

      <div class="pack-actions">
        <button type="button" class="pack-play" @click.stop="emit('play')">
          {{ t("▶ ИГРАТЬ") }}
        </button>
        <button
          type="button"
          class="pack-edit"
          :title="t('Настройки сборки')"
          @click.stop="emit('edit')"
        >
          ✎
        </button>
      </div>
    </div>
  </article>
</template>

<style scoped>
.pack {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  background: #1a1013;
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-radius: 14px;
  color: #f4ece6;
  cursor: pointer;
  transition: transform 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
}
.pack:hover {
  transform: translateY(-3px);
  border-color: rgba(255, 157, 46, 0.6);
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
}
.pack.selected {
  border-color: #ff9d2e;
  box-shadow: 0 0 0 2px rgba(255, 157, 46, 0.35);
}

.pack-art {
  position: relative;
  aspect-ratio: 16 / 9;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, #5a3a22, #1b1010);
  overflow: hidden;
}
.pack.forge .pack-art { background: linear-gradient(135deg, #8a4516, #2a1208); }
.pack.fabric .pack-art { background: linear-gradient(135deg, #3d7a52, #10261a); }
.pack.neoforge .pack-art { background: linear-gradient(135deg, #6b46a3, #1d1230); }
.pack-art::after {
  content: "";
  position: absolute;
  inset: 0;
  background: radial-gradient(circle at 30% 20%, rgba(255, 255, 255, 0.18), transparent 55%),
    linear-gradient(to top, rgba(0, 0, 0, 0.45), transparent 50%);
  pointer-events: none;
}
.pack-art-bg {
  position: absolute;
  inset: -24px;
  width: calc(100% + 48px);
  height: calc(100% + 48px);
  object-fit: cover;
  filter: blur(24px) saturate(1.2);
  opacity: 0.6;
  user-select: none;
}
.pack-logo {
  position: relative;
  z-index: 1;
  height: 76%;
  aspect-ratio: 1;
  object-fit: cover;
  border-radius: 16px;
  box-shadow: 0 8px 26px rgba(0, 0, 0, 0.55);
  user-select: none;
}
.pack-letter {
  position: relative;
  z-index: 1;
  font-size: 64px;
  font-weight: 800;
  line-height: 1;
  color: rgba(255, 255, 255, 0.88);
  text-shadow: 0 4px 18px rgba(0, 0, 0, 0.5);
}
.pack-fav {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 2;
  width: 34px;
  height: 34px;
  border: 0;
  border-radius: 50%;
  background: rgba(10, 5, 6, 0.6);
  color: #f4ece6;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  backdrop-filter: blur(4px);
}
.pack-fav:hover { background: rgba(10, 5, 6, 0.85); color: #ffc46b; }
.pack-fav.on { color: #ffc46b; }
.pack-badge {
  position: absolute;
  left: 10px;
  bottom: 10px;
  z-index: 2;
  padding: 3px 9px;
  border-radius: 6px;
  background: rgba(10, 5, 6, 0.65);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.5px;
}

.pack-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px 16px 16px;
  flex: 1;
}
.pack-body h3 {
  margin: 0;
  font-size: 18px;
  line-height: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pack-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: #ff9d2e;
}
.pack-meta i { font-style: normal; opacity: 0.5; }
.pack-desc {
  margin: 0;
  min-height: 2.8em;
  font-size: 13px;
  line-height: 1.4;
  opacity: 0.65;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.pack-specs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.pack-specs span {
  padding: 4px 10px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.07);
  font-size: 12px;
}

.pack-actions {
  display: flex;
  gap: 8px;
  margin-top: auto;
  padding-top: 6px;
}
.pack-play {
  flex: 1;
  min-width: 0;
  padding: 12px 10px;
  border: 0;
  border-radius: 9px;
  background: #ff9d2e;
  color: #1a0f05;
  font: inherit;
  font-size: 14px;
  font-weight: 800;
  letter-spacing: 0.5px;
  cursor: pointer;
}
.pack-play:hover { background: #ffae4d; }
.pack-edit {
  width: 44px;
  border-radius: 9px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: transparent;
  color: inherit;
  font-size: 18px;
  cursor: pointer;
}
.pack-edit:hover { border-color: #ff9d2e; background: rgba(255, 157, 46, 0.1); }
</style>