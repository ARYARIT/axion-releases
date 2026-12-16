// src/lib/serverStatus.ts
// Статус Minecraft-сервера для виджета в профиле. Адрес проверяется регуляркой,
// запросы кэшируются на минуту и не дублируются, если одно и то же открыто в нескольких местах.
import { reactive } from "vue";

export const ADDRESS_RE = /^[A-Za-z0-9.-]{1,100}(:\d{1,5})?$/;

export type ServerStatus =
  | { state: "loading" }
  | { state: "online"; players: number; max: number; version: string }
  | { state: "offline" }
  | { state: "unknown" }; // не удалось проверить (нет сети или сервис недоступен)

const TTL_MS = 60_000;
const cache = reactive<Record<string, { at: number; status: ServerStatus }>>({});
const inflight = new Map<string, Promise<void>>();

async function ask(address: string): Promise<ServerStatus> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 7000);
  try {
    const res = await fetch(`https://api.mcstatus.io/v2/status/java/${encodeURIComponent(address)}`, {
      signal: ctl.signal,
    });
    if (!res.ok) return { state: "unknown" };
    const j = (await res.json()) as {
      online?: boolean;
      version?: { name_clean?: string };
      players?: { online?: number; max?: number };
    };
    if (!j.online) return { state: "offline" };
    return {
      state: "online",
      players: Number(j.players?.online ?? 0),
      max: Number(j.players?.max ?? 0),
      version: String(j.version?.name_clean ?? "").slice(0, 32),
    };
  } catch {
    return { state: "unknown" };
  } finally {
    clearTimeout(timer);
  }
}

// Можно вызывать прямо из шаблона: пока идёт проверка, вернётся { state: "loading" }.
export function serverStatusOf(address: string | null | undefined): ServerStatus {
  if (!address || !ADDRESS_RE.test(address)) return { state: "unknown" };
  const hit = cache[address];
  if (!hit || Date.now() - hit.at > TTL_MS) {
    if (!inflight.has(address)) {
      const p = ask(address).then((status) => {
        cache[address] = { at: Date.now(), status };
        inflight.delete(address);
      });
      inflight.set(address, p);
    }
  }
  return hit?.status ?? { state: "loading" };
}