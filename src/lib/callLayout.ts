// src/lib/callLayout.ts
// Где находится окно звонка: плавающее (его можно таскать по лаунчеру)
// или закреплено сверху чата, как в Discord. Выбор и позиция запоминаются.
import { ref, watch } from "vue";

export type CallDock = "float" | "chat";
export type Pos = { x: number; y: number };

const DOCK_KEY = "nexusmc-call-dock";
const POS_KEY = "nexusmc-call-pos";

function loadDock(): CallDock {
  try {
    return localStorage.getItem(DOCK_KEY) === "chat" ? "chat" : "float";
  } catch {
    return "float";
  }
}

function loadPos(): Pos | null {
  try {
    const p = JSON.parse(localStorage.getItem(POS_KEY) ?? "null") as Pos | null;
    return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null;
  } catch {
    return null;
  }
}

/** Куда закреплён звонок. */
const dock = ref<CallDock>(loadDock());
/** Позиция плавающего окна (левый верхний угол). null = по умолчанию, справа внизу. */
const pos = ref<Pos | null>(loadPos());
/**
 * Открыта ли сейчас страница чата. Закреплённое окно можно показать только там,
 * на других страницах звонок временно становится плавающим, чтобы кнопки были под рукой.
 */
const chatHostMounted = ref(false);

watch(dock, (v) => {
  try {
    localStorage.setItem(DOCK_KEY, v);
  } catch {
    /* не страшно */
  }
});

function setPos(p: Pos | null) {
  pos.value = p;
  try {
    if (p) localStorage.setItem(POS_KEY, JSON.stringify(p));
    else localStorage.removeItem(POS_KEY);
  } catch {
    /* не страшно */
  }
}

export const callLayout = { dock, pos, chatHostMounted, setPos };
