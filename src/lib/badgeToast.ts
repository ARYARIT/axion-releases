import { createApp, h, ref } from "vue";
import BadgeToast from "../components/BadgeToast.vue";
import type { Tier } from "./badgeCatalog";

export type ToastItem = { code: string; name: string; tier: Tier; tierLabel: string; xp: number; svg: string };

const current = ref<{ id: number; item: ToastItem } | null>(null);
const queue: ToastItem[] = [];
let seq = 0;
let mounted = false;

function next() {
  if (current.value || !queue.length) return;
  current.value = { id: ++seq, item: queue.shift()! };
}

function done() {
  current.value = null;
  setTimeout(next, 250);
}

function mount() {
  if (mounted) return;
  mounted = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  createApp({
    render: () =>
      current.value ? h(BadgeToast, { key: current.value.id, item: current.value.item, onDone: done }) : null,
  }).mount(host);
}

export function showBadgeToast(item: ToastItem) {
  mount();
  queue.push(item);
  next();
}