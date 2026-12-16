import { computed, ref } from "vue";

export type Activity = "В сети" | "Неактивен" | "Не беспокоить" | "Невидимый";

export const ACTIVITIES: Activity[] = ["В сети", "Неактивен", "Не беспокоить", "Невидимый"];

const STORAGE_KEY = "nexusmc.activity";
const IDLE_AFTER_MS = 5 * 60 * 1000;
const CHECK_EVERY_MS = 15 * 1000;

function load(): Activity {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (ACTIVITIES.includes(saved as Activity)) return saved as Activity;
  } catch {
    return "В сети";
  }
  return "В сети";
}

const chosen = ref<Activity>(load());
const autoIdle = ref(false);
const idleBlocked = ref(false);

const activity = computed<Activity>(() =>
  chosen.value === "В сети" && autoIdle.value ? "Неактивен" : chosen.value,
);
const isDnd = computed(() => chosen.value === "Не беспокоить");

function choose(value: Activity) {
  chosen.value = value;
  autoIdle.value = false;
  lastActive = Date.now();
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    return;
  }
}

let lastActive = Date.now();
let timer: ReturnType<typeof setInterval> | null = null;

function onInput() {
  lastActive = Date.now();
  if (autoIdle.value) autoIdle.value = false;
}

function check() {
  if (chosen.value !== "В сети" || idleBlocked.value) {
    autoIdle.value = false;
    return;
  }
  if (Date.now() - lastActive > IDLE_AFTER_MS) autoIdle.value = true;
}

const EVENTS = ["mousemove", "mousedown", "keydown", "wheel", "touchstart"] as const;

function startIdleWatch() {
  stopIdleWatch();
  lastActive = Date.now();
  for (const e of EVENTS) window.addEventListener(e, onInput, { passive: true });
  timer = setInterval(check, CHECK_EVERY_MS);
}

function stopIdleWatch() {
  for (const e of EVENTS) window.removeEventListener(e, onInput);
  if (timer) clearInterval(timer);
  timer = null;
  autoIdle.value = false;
}

export const status = {
  chosen,
  activity,
  isDnd,
  idleBlocked,
  choose,
  startIdleWatch,
  stopIdleWatch,
};