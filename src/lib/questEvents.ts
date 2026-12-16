// Связь интерфейса с заданиями и серией:
//  - сообщает основному процессу о событиях (скин, звонки, друзья, сообщения);
//  - отправляет серию дней на сервер, чтобы её видели в публичном профиле.
// Игрок определяется по id аккаунта: его выставляет friends.start()/stop().
import { supabase } from "./supabase";

export type QuestMetric = "skin_upload" | "call_sec" | "friend_play_sec" | "message" | "friend_add";

let remoteId: string | null = null;
let offChanged: (() => void) | undefined;
let pushTimer: ReturnType<typeof setTimeout> | undefined;
let lastKey = "";

export function setQuestUser(id: string | null) {
  if (remoteId === id) return;
  remoteId = id;
  lastKey = "";
  offChanged?.();
  offChanged = undefined;
  clearTimeout(pushTimer);
  if (!id) return;
  const api = (window as any).api;
  offChanged = api?.onQuestsChanged?.(() => schedulePush());
  schedulePush(500);
}

export function questEvent(metric: QuestMetric, value = 1) {
  const api = (window as any).api;
  if (!remoteId || !api?.questEvent) return;
  void Promise.resolve(api.questEvent(remoteId, metric, value)).catch(() => undefined);
}

function schedulePush(delay = 3000) {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void pushStreak(), delay);
}

// Серия уходит на сервер вместе с моментом, когда она сгорит. Сервер сам показывает 0
// после этого момента, даже если игрок больше не открывал лаунчер.
async function pushStreak() {
  const api = (window as any).api;
  if (!remoteId || !api?.questStreakRemote) return;
  try {
    const s = await api.questStreakRemote(remoteId);
    if (!s) return;
    const payload = { p_streak: s.streak, p_best: s.best, p_expires: s.expiresAt };
    const key = JSON.stringify(payload);
    if (key === lastKey) return;
    const { error } = await supabase.rpc("sync_my_streak", payload);
    if (error) console.error("sync_my_streak:", error.message);
    else lastKey = key;
  } catch (e) {
    console.error("STREAK SYNC FAILED:", e);
  }
}