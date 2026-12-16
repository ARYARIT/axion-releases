import { computed, ref } from "vue";
import { supabase } from "./supabase";

// Состояние обновления лаунчера и «минимальная версия» (принудительное обновление).
// Подключается сам при первом импорте (его импортирует UpdateBanner.vue).

export type UpdateState = {
  status: "idle" | "checking" | "none" | "available" | "downloading" | "downloaded" | "error";
  current: string;
  version?: string;
  notes?: string;
  percent?: number;
  speed?: number;
  error?: string;
};

type UpdateApi = {
  get(): Promise<UpdateState>;
  check(): Promise<UpdateState>;
  download(): Promise<{ ok: boolean; error?: string }>;
  install(): Promise<{ ok: boolean; error?: string }>;
  onState(cb: (s: UpdateState) => void): () => void;
};
const api = () => (window as unknown as { updateApi?: UpdateApi }).updateApi;

const state = ref<UpdateState>({ status: "idle", current: "" });
const minVersion = ref("0.0.0");
const message = ref("");
const dismissed = ref(false);

// Сравнение версий вида 1.2.3 (часть после «-» игнорируем)
export function compareVersions(a: string, b: string): number {
  const x = a.split("-")[0].split(".").map((n) => Number(n) || 0);
  const y = b.split("-")[0].split(".").map((n) => Number(n) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

// Нужна ли обязательная установка обновления (версия лаунчера ниже минимальной)
const forced = computed(() => !!state.value.current && compareVersions(state.value.current, minVersion.value) < 0);

async function loadConfig() {
  try {
    const { data } = await supabase.from("launcher_config").select("key,value").in("key", ["min_version", "update_message"]);
    for (const r of (data ?? []) as { key: string; value: string }[]) {
      if (r.key === "min_version") minVersion.value = r.value || "0.0.0";
      if (r.key === "update_message") message.value = r.value || "";
    }
  } catch {
    /* нет связи: проверим в следующий раз */
  }
}

if (api()) {
  void api()!.get().then((s) => (state.value = s));
  api()!.onState((s) => {
    // новая версия найдена: плашку снова показываем
    if (s.status === "available" && s.version !== state.value.version) dismissed.value = false;
    state.value = s;
  });
  void loadConfig();
  setInterval(loadConfig, 30 * 60_000);
}

export const appUpdate = {
  state,
  forced,
  message,
  minVersion,
  dismissed,
  check: () => api()?.check(),
  download: () => api()?.download(),
  install: async () => {
    const r = await api()?.install();
    if (r && !r.ok && r.error === "busy") state.value = { ...state.value, error: "busy" };
    return r;
  },
};