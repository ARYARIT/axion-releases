<script setup lang="ts">
import { ref } from "vue";
import { t } from "../lib/i18n";

const emit = defineEmits<{
  (e: "pick", emoji: string): void;
}>();

const groups: { title: string; icon: string; items: string[] }[] = [
  {
    title: "Эмоции",
    icon: "😀",
    items: [..."😀😃😄😁😆😅😂🤣🙂😉😊😇🥰😍🤩😘😋😛😜🤪😎🤓🥳😏😒😞😔😟😕🙁😣😖😫😩🥺😢😭😤😠😡🤬🤯😳🥵🥶😱😨😰😥😓🤗🤔🤭🤫😶😐😑😬🙄😯😮😲🥱😴🤤😪😵🤐🥴🤢🤮🤧😷🤒🤕"].filter((c) => c.trim()),
  },
  {
    title: "Жесты",
    icon: "👍",
    items: [..."👍👎👌✌🤞🤟🤘🤙👈👉👆👇☝✋🤚🖐🖖👋🤝🙏💪👏🙌👐🤲✍🤳💅"].filter((c) => c.trim()),
  },
  {
    title: "Сердца и символы",
    icon: "❤️",
    items: ["❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍", "🤎", "💔", "💕", "💞", "💓", "💗", "💖", "💘", "💝", "✨", "⭐", "🌟", "💫", "🔥", "💥", "💯", "✅", "❌", "❗", "❓", "⚡", "🎉", "🎊", "🏆", "🥇"],
  },
  {
    title: "Игры",
    icon: "🎮",
    items: ["🎮", "🕹️", "👾", "🧱", "⛏️", "🪓", "🗡️", "⚔️", "🛡️", "🏹", "💎", "🪙", "🧪", "🔮", "📦", "🗺️", "🧭", "🏠", "🏰", "🌲", "🌳", "🌋", "🌊", "☀️", "🌙", "⭐", "💣", "🧨", "🐷", "🐮", "🐔", "🐺", "🐱", "🐶", "🦊", "🐻", "🐼", "🐸", "🐲", "🦇", "🕷️", "🧟", "💀", "👻", "🤖", "👽"],
  },
  {
    title: "Еда",
    icon: "🍎",
    items: ["🍎", "🍏", "🍊", "🍋", "🍌", "🍉", "🍇", "🍓", "🍒", "🥕", "🌽", "🥔", "🍞", "🧀", "🍖", "🍗", "🥩", "🍔", "🍟", "🍕", "🌭", "🍿", "🍪", "🎂", "🍰", "🍫", "🍬", "🍩", "☕", "🍵", "🥤", "🍺"],
  },
];

const active = ref(0);
</script>

<template>
  <div class="emoji" role="dialog" :aria-label="t('Выбор смайлика')">
    <div class="emoji-tabs" role="tablist">
      <button
        v-for="(g, i) in groups"
        :key="g.title"
        type="button"
        role="tab"
        :class="{ on: active === i }"
        :title="t(g.title)"
        :aria-selected="active === i"
        @click="active = i"
      >
        {{ g.icon }}
      </button>
    </div>
    <p class="emoji-title">{{ t(groups[active].title) }}</p>
    <div class="emoji-grid">
      <button
        v-for="e in groups[active].items"
        :key="e"
        type="button"
        @click="emit('pick', e)"
      >
        {{ e }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.emoji {
  width: 320px;
  padding: 10px;
  background: var(--panel, #151c19);
  border: 1px solid var(--line, #4a5550);
  box-shadow: 4px 4px 0 var(--bg-deep);
}
.emoji-tabs {
  display: flex;
  gap: 4px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--line, #343f38);
}
.emoji-tabs button {
  flex: 1;
  height: 34px;
  font-size: 18px;
  background: transparent;
  border: 1px solid transparent;
}
.emoji-tabs button.on {
  background: color-mix(in srgb, var(--panel, #151c19) 88%, #fff);
  border-color: var(--accent);
}
.emoji-title {
  margin: 8px 0 6px;
  font-size: 12px;
  color: #8a968c;
}
.emoji-grid {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 2px;
  max-height: 200px;
  overflow-y: auto;
}
.emoji-grid button {
  height: 34px;
  font-size: 21px;
  background: transparent;
  border: 0;
}
.emoji-grid button:hover {
  background: color-mix(in srgb, var(--panel, #151c19) 88%, #fff);
}
button:focus-visible {
  outline: 2px solid #edf2e7;
  outline-offset: -2px;
}
</style>