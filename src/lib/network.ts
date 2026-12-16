import { reactive, watch } from "vue";
import { t } from "./i18n";

export const net = reactive({
  online: typeof navigator === "undefined" ? true : navigator.onLine,
});

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    net.online = true;
  });
  window.addEventListener("offline", () => {
    net.online = false;
  });
}

const NETWORK_RE =
  /failed to fetch|fetch failed|networkerror|network request failed|network error|load failed|net::err_|err_internet_disconnected|err_network|err_name_not_resolved|err_connection|enotfound|eai_again|econnreset|econnrefused|econnaborted|etimedout|ehostunreach|enetunreach|enetdown|socket hang up|getaddrinfo|timed out|timeout|aborterror|operation was aborted/i;

function messageOf(e: unknown) {
  if (typeof e === "string") return e;
  if (e instanceof Error) {
    const cause = (e as { cause?: unknown }).cause;
    const code = cause && typeof cause === "object" ? String((cause as { code?: unknown }).code ?? "") : "";
    return `${e.name}: ${e.message} ${code}`;
  }
  return String(e ?? "");
}

export const looksLikeNetworkError = (e: unknown) => NETWORK_RE.test(messageOf(e));

export const isNetworkError = (e: unknown) => !!e && (!net.online || looksLikeNetworkError(e));

export const networkMessage = () => t("Нет связи с интернетом. Проверьте подключение и попробуйте снова.");

export function friendlyError(e: unknown) {
  if (looksLikeNetworkError(e)) return networkMessage();
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return String(e ?? "");
}

export function onBackOnline(cb: () => void) {
  return watch(
    () => net.online,
    (now, was) => {
      if (now && !was) cb();
    },
  );
}