// src/lib/support.ts: обращения в поддержку (таблицы и функции: supabase/support.sql)
import { computed, ref } from "vue";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { t } from "./i18n";
import { friendlyError, isNetworkError } from "./network";

export type TicketStatus = "open" | "answered" | "closed";
export type TicketCategory = "bug" | "account" | "launch" | "mods" | "other";

export const CATEGORIES: { id: TicketCategory; label: string }[] = [
  { id: "bug", label: "Ошибка в лаунчере" },
  { id: "launch", label: "Не запускается игра" },
  { id: "mods", label: "Моды и сборки" },
  { id: "account", label: "Аккаунт и вход" },
  { id: "other", label: "Другое" },
];

export type Ticket = {
  id: number;
  user_id: string;
  category: TicketCategory;
  subject: string;
  status: TicketStatus;
  user_unread: boolean;
  created_at: string;
  updated_at: string;
};

export type TicketMessage = {
  id: number;
  ticket_id: number;
  sender_id: string;
  is_staff: boolean;
  body: string;
  created_at: string;
};

type Result<T = void> = { ok: true; value: T } | { ok: false; error: string };

export const SUBJECT_MAX = 120;
export const BODY_MAX = 4000;

const userId = ref<string | null>(null);
const tickets = ref<Ticket[]>([]);
const messages = ref<Record<number, TicketMessage[]>>({});
const activeId = ref<number | null>(null);
const loading = ref(false);
const failed = ref(false); // не удалось загрузить: сеть или не создана схема
const offline = ref(false);

let channel: RealtimeChannel | null = null;

const active = computed(() => tickets.value.find((x) => x.id === activeId.value) ?? null);
const activeMessages = computed(() => (activeId.value ? messages.value[activeId.value] ?? [] : []));
// сколько обращений с непрочитанным ответом поддержки
const unread = computed(() => tickets.value.filter((x) => x.user_unread && x.id !== activeId.value).length);

// понятные тексты вместо сырых ошибок базы
function errorText(e: unknown): string {
  if (isNetworkError(e)) return friendlyError(e);
  const msg = String((e as { message?: string })?.message ?? e ?? "");
  if (/too many open tickets/i.test(msg)) return t("Слишком много открытых обращений. Закройте старые и попробуйте снова.");
  if (/ticket closed/i.test(msg)) return t("Обращение закрыто. Откройте его снова, чтобы написать.");
  if (/too fast/i.test(msg)) return t("Слишком быстро. Подождите секунду.");
  if (/subject too short/i.test(msg)) return t("Тема слишком короткая");
  if (/does not exist|schema cache|could not find/i.test(msg)) return t("Поддержка ещё не настроена на сервере.");
  return t("Не удалось выполнить действие: {error}", { error: msg });
}

async function refresh(): Promise<void> {
  if (!userId.value) return;
  const { data, error } = await supabase
    .from("support_tickets")
    .select("*")
    .eq("user_id", userId.value)
    .order("updated_at", { ascending: false })
    .limit(100);
  if (error) {
    console.error("support_tickets:", error.message);
    failed.value = true;
    offline.value = isNetworkError(error);
    return;
  }
  failed.value = false;
  offline.value = false;
  tickets.value = (data ?? []) as Ticket[];
}

async function loadMessages(id: number): Promise<void> {
  const { data, error } = await supabase
    .from("support_messages")
    .select("*")
    .eq("ticket_id", id)
    .order("created_at", { ascending: true })
    .limit(500);
  if (error) {
    console.error("support_messages:", error.message);
    return;
  }
  messages.value[id] = (data ?? []) as TicketMessage[];
}

async function load(): Promise<void> {
  loading.value = true;
  await refresh();
  if (activeId.value) await loadMessages(activeId.value);
  loading.value = false;
}

async function select(id: number | null): Promise<void> {
  activeId.value = id;
  if (id == null) return;
  await loadMessages(id);
  const tk = tickets.value.find((x) => x.id === id);
  if (tk?.user_unread) {
    tk.user_unread = false;
    await supabase.rpc("support_mark_read", { p_ticket: id });
  }
}

async function create(category: TicketCategory, subject: string, body: string): Promise<Result<number>> {
  const { data, error } = await supabase.rpc("support_create_ticket", {
    p_category: category,
    p_subject: subject.trim(),
    p_body: body.trim(),
  });
  if (error) return { ok: false, error: errorText(error) };
  await refresh();
  const id = Number(data);
  await select(id);
  return { ok: true, value: id };
}

async function send(body: string): Promise<Result> {
  const id = activeId.value;
  if (!id) return { ok: false, error: "" };
  const { error } = await supabase.rpc("support_send_message", { p_ticket: id, p_body: body.trim() });
  if (error) return { ok: false, error: errorText(error) };
  await Promise.all([loadMessages(id), refresh()]);
  return { ok: true, value: undefined };
}

async function setStatus(id: number, status: "open" | "closed"): Promise<Result> {
  const { error } = await supabase.rpc("support_set_status", { p_ticket: id, p_status: status });
  if (error) return { ok: false, error: errorText(error) };
  await refresh();
  return { ok: true, value: undefined };
}

function pushMessage(m: TicketMessage) {
  const list = messages.value[m.ticket_id];
  if (list && !list.some((x) => x.id === m.id)) list.push(m);
}

// ---------- Жизненный цикл (вызывается из App.vue при входе и выходе) ----------
function start(id: string) {
  if (userId.value === id) return;
  stop();
  userId.value = id;
  void refresh();
  channel = supabase
    .channel(`nexus-support-${id}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "support_messages" }, (p) => {
      const m = p.new as TicketMessage;
      pushMessage(m);
      void refresh().then(async () => {
        // ответ пришёл в уже открытое обращение: сразу считаем его прочитанным
        if (m.ticket_id === activeId.value && m.is_staff) {
          const tk = tickets.value.find((x) => x.id === m.ticket_id);
          if (tk?.user_unread) {
            tk.user_unread = false;
            await supabase.rpc("support_mark_read", { p_ticket: m.ticket_id });
          }
        }
      });
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "support_tickets" }, () => void refresh())
    .subscribe();
}

function stop() {
  if (channel) {
    void supabase.removeChannel(channel);
    channel = null;
  }
  userId.value = null;
  tickets.value = [];
  messages.value = {};
  activeId.value = null;
  failed.value = false;
  offline.value = false;
}

export const support = {
  tickets,
  messages,
  activeId,
  active,
  activeMessages,
  loading,
  failed,
  offline,
  unread,
  userId,
  start,
  stop,
  load,
  select,
  create,
  send,
  setStatus,
};
