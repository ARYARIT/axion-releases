import { watch } from "vue";
import { friends } from "./friends";
import { gameInvites } from "./gameInvites";
import { supabase } from "./supabase";
import { t } from "./i18n";

// Соединение между друзьями напрямую (WebRTC). Сигналинг идёт через Supabase (таблица game_signals).
// Каждое TCP-соединение Minecraft едет в своём канале данных, а сокеты открывает electron/tunnel.ts.
//   гость:  Minecraft -> 127.0.0.1:<порт гостя> -> канал -> хост
//   хост:   канал -> 127.0.0.1:<порт открытого мира>

type Result = { ok: boolean; error?: string };

type TunnelApi = {
  listen(): Promise<{ ok: boolean; port?: number; error?: string }>;
  connect(key: string): Promise<Result>;
  write(key: string, data: Uint8Array): void;
  end(key: string): void;
  pause(key: string): void;
  resume(key: string): void;
  closeAll(): void;
  onData(cb: (key: string, data: Uint8Array) => void): () => void;
  onClose(cb: (key: string) => void): () => void;
  onAccept(cb: (key: string) => void): () => void;
};
const api = () => (window as unknown as { tunnelApi: TunnelApi }).tunnelApi;

type Signal = {
  id: number;
  session_id: string;
  from_user: string;
  to_user: string;
  kind: "offer" | "answer" | "ice" | "bye";
  payload: Record<string, unknown>;
};

type Link = {
  id: string;
  role: "host" | "guest";
  session: string;
  peer: string;
  pc: RTCPeerConnection | null;
  chain: Promise<void>; // входящие сигналы одной связи обрабатываются строго по очереди
  out: Promise<void>; // исходящие уходят строго по очереди: иначе ICE может обогнать offer/answer и потеряться
  descSent: boolean; // offer/answer уже отправлен: теперь можно отправлять ICE
  outIce: RTCIceCandidateInit[]; // кандидаты, которые появились раньше, чем ушёл offer/answer
  timer?: ReturnType<typeof setTimeout>;
  remoteSet: boolean;
  pendingIce: RTCIceCandidateInit[];
  keys: Set<string>;
  ctlOpen: boolean;
  closed: boolean;
  onReady?: () => void;
  onFail?: (why: string) => void;
};

type Chan = {
  key: string;
  dc: RTCDataChannel;
  pending: Uint8Array[]; // данные сокета, пока канал ещё открывается (гость)
  inbox: Uint8Array[] | null; // данные канала, пока на хосте ещё не открылся сокет к миру (null: сокет готов)
};

const CHUNK = 16 * 1024; // безопасный размер сообщения канала данных
const HIGH = 1024 * 1024; // выше этого сокет ставим на паузу
const LOW = 256 * 1024; // ниже этого возобновляем
const CONNECT_TIMEOUT = 30_000;

const links = new Map<string, Link>();
const chans = new Map<string, Chan>();

// ---------- ICE ----------
const STUN: RTCIceServer[] = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];
let iceCache: { at: number; servers: RTCIceServer[] } | null = null;

// Если в Supabase развёрнута функция turn-credentials, подключаем и TURN (для сетей, где прямое соединение не пробивается)
async function iceServers(): Promise<RTCIceServer[]> {
  if (iceCache && Date.now() - iceCache.at < 10 * 60_000) return iceCache.servers;
  let servers = STUN;
  try {
    const { data, error } = await supabase.functions.invoke("turn-credentials");
    const raw = (data as { iceServers?: unknown } | null)?.iceServers;
    if (!error && raw) servers = [...STUN, ...((Array.isArray(raw) ? raw : [raw]) as RTCIceServer[])];
  } catch {
    /* TURN не настроен, остаёмся на STUN */
  }
  iceCache = { at: Date.now(), servers };
  return servers;
}

async function newPc(): Promise<RTCPeerConnection> {
  // nexusCoopRelay=1: весь трафик только через TURN, друг не увидит твой IP (медленнее и нужен TURN)
  const relayOnly = localStorage.getItem("nexusCoopRelay") === "1";
  return new RTCPeerConnection({ iceServers: await iceServers(), iceTransportPolicy: relayOnly ? "relay" : "all" });
}

// ---------- Сигналы ----------
async function sendSignal(session: string, to: string, kind: Signal["kind"], payload: unknown) {
  const { error } = await supabase.rpc("send_game_signal", { p_session: session, p_to: to, p_kind: kind, p_payload: payload });
  if (error) console.warn("COOP SIGNAL FAILED:", kind, error.message);
}

// Все исходящие сигналы связи идут через одну очередь. ICE-кандидаты ждут, пока уйдёт offer/answer:
// иначе кандидат мог прийти к хосту раньше offer, и хост его выбросил бы (связи ещё нет).
function emit(link: Link, kind: Signal["kind"], payload: unknown): Promise<void> {
  link.out = link.out.then(() => (link.closed && kind !== "bye" ? undefined : sendSignal(link.session, link.peer, kind, payload)));
  return link.out;
}

async function sendDesc(link: Link, kind: "offer" | "answer", d: RTCSessionDescriptionInit) {
  await emit(link, kind, { type: d.type, sdp: d.sdp });
  link.descSent = true;
  for (const c of link.outIce.splice(0)) void emit(link, "ice", c);
}

const desc = (p: Record<string, unknown>, type: "offer" | "answer"): RTCSessionDescriptionInit => ({ type, sdp: String(p.sdp ?? "") });
const cand = (p: Record<string, unknown>): RTCIceCandidateInit => ({
  candidate: String(p.candidate ?? ""),
  sdpMid: (p.sdpMid as string | null) ?? null,
  sdpMLineIndex: (p.sdpMLineIndex as number | null) ?? null,
  usernameFragment: (p.usernameFragment as string | undefined) ?? undefined,
});

async function flushIce(link: Link) {
  const list = link.pendingIce.splice(0);
  for (const c of list) await link.pc?.addIceCandidate(c).catch(() => {});
}

async function applySignal(link: Link, sig: Signal) {
  const pc = link.pc;
  if (!pc || link.closed) return;
  if (sig.kind === "offer") {
    await pc.setRemoteDescription(desc(sig.payload, "offer"));
    link.remoteSet = true;
    await flushIce(link);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await sendDesc(link, "answer", answer);
  } else if (sig.kind === "answer") {
    await pc.setRemoteDescription(desc(sig.payload, "answer"));
    link.remoteSet = true;
    await flushIce(link);
  } else if (sig.kind === "ice") {
    const c = cand(sig.payload);
    if (link.remoteSet) await pc.addIceCandidate(c).catch(() => {});
    else link.pendingIce.push(c);
  }
}

function enqueue(link: Link, sig: Signal) {
  link.chain = link.chain.then(() => applySignal(link, sig)).catch((e) => console.warn("COOP SIGNAL APPLY FAILED:", sig.kind, e));
}

// ---------- Связи и каналы ----------
function makeLink(role: Link["role"], session: string, peer: string): Link {
  const link: Link = {
    id: `${session}:${peer}`,
    role,
    session,
    peer,
    pc: null,
    chain: Promise.resolve(),
    out: Promise.resolve(),
    descSent: false,
    outIce: [],
    remoteSet: false,
    pendingIce: [],
    keys: new Set(),
    ctlOpen: false,
    closed: false,
  };
  links.set(link.id, link);
  return link;
}

function closeLink(link: Link, notify = false) {
  if (link.closed) return;
  link.closed = true;
  if (link.timer) clearTimeout(link.timer);
  if (notify) void emit(link, "bye", {});
  for (const key of [...link.keys]) {
    chans.get(key)?.dc.close();
    chans.delete(key);
    api().end(key);
  }
  link.keys.clear();
  try {
    link.pc?.close();
  } catch {
    /* уже закрыт */
  }
  links.delete(link.id);
  if (link.role === "guest") api().closeAll();
  link.onFail?.("closed");
}

function pushToDc(ch: Chan, data: Uint8Array) {
  try {
    for (let i = 0; i < data.length; i += CHUNK) ch.dc.send(data.slice(i, i + CHUNK));
  } catch {
    ch.dc.close(); // канал закрывается, send бросает исключение: не роняем обработчик данных
    return;
  }
  if (ch.dc.bufferedAmount > HIGH) api().pause(ch.key);
}

function attachChan(link: Link, key: string, dc: RTCDataChannel): Chan {
  dc.binaryType = "arraybuffer";
  dc.bufferedAmountLowThreshold = LOW;
  const ch: Chan = { key, dc, pending: [], inbox: null };
  chans.set(key, ch);
  link.keys.add(key);
  dc.onopen = () => {
    for (const p of ch.pending.splice(0)) pushToDc(ch, p);
  };
  dc.onmessage = (e) => {
    const data = new Uint8Array(e.data as ArrayBuffer);
    if (ch.inbox) ch.inbox.push(data);
    else api().write(key, data);
  };
  dc.onbufferedamountlow = () => api().resume(key);
  dc.onclose = () => {
    chans.delete(key);
    link.keys.delete(key);
    api().end(key);
  };
  return ch;
}

function wirePc(link: Link, pc: RTCPeerConnection) {
  pc.onicecandidate = (e) => {
    if (!e.candidate) return;
    const c = e.candidate.toJSON();
    if (link.descSent) void emit(link, "ice", c);
    else link.outIce.push(c);
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed" || pc.connectionState === "closed") closeLink(link);
  };
  if (link.role === "host") {
    pc.ondatachannel = (ev) => {
      const dc = ev.channel;
      if (dc.label === "ctl") {
        link.ctlOpen = true;
        if (link.timer) clearTimeout(link.timer);
        return;
      }
      const key = `${link.peer}/${dc.label}`;
      const ch = attachChan(link, key, dc);
      // Minecraft гостя шлёт первый пакет сразу, а сокет к миру на хосте открывается не мгновенно:
      // держим данные в очереди и отдаём их, когда сокет готов (иначе рукопожатие терялось бы)
      ch.inbox = [];
      void api()
        .connect(key)
        .then((r) => {
          if (!r.ok || chans.get(key) !== ch) {
            if (r.ok) api().end(key); // канал уже закрыт, а сокет открылся: закрываем и его
            dc.close();
            return;
          }
          const queued = ch.inbox ?? [];
          ch.inbox = null;
          for (const m of queued) api().write(key, m);
        })
        .catch(() => dc.close());
    };
  }
}

// ---------- События от electron/tunnel.ts ----------
function onData(key: string, data: Uint8Array) {
  const ch = chans.get(key);
  if (!ch) return;
  if (ch.dc.readyState === "open") pushToDc(ch, data);
  else if (ch.dc.readyState === "connecting") ch.pending.push(data);
}

function onSocketClosed(key: string) {
  chans.get(key)?.dc.close();
}

// Minecraft гостя подключился к локальному порту: открываем под него канал к хосту
function onAccept(key: string) {
  const link = [...links.values()].find((l) => l.role === "guest" && l.ctlOpen && !l.closed);
  if (!link?.pc) {
    api().end(key);
    return;
  }
  attachChan(link, key, link.pc.createDataChannel(key));
}

// ---------- Входящие сигналы ----------
function onSignal(sig: Signal) {
  const id = `${sig.session_id}:${sig.from_user}`;

  if (sig.kind === "offer") {
    // принимаем предложения только пока мой мир открыт и только на моей сессии
    const s = gameInvites.mine.value;
    if (!s || s.id !== sig.session_id || !s.lan_ready) return;
    const old = links.get(id);
    if (old) closeLink(old);
    const active = [...links.values()].filter((l) => l.role === "host").length;
    if (active >= s.max_players - 1) {
      void sendSignal(sig.session_id, sig.from_user, "bye", {});
      return;
    }
    const link = makeLink("host", sig.session_id, sig.from_user);
    link.chain = link.chain
      .then(async () => {
        const pc = await newPc();
        if (link.closed) {
          pc.close(); // связь закрыли, пока мы получали ICE-серверы
          return;
        }
        link.pc = pc;
        wirePc(link, pc);
      })
      .catch((e) => console.warn("COOP HOST SETUP FAILED:", e));
    enqueue(link, sig);
    link.timer = setTimeout(() => {
      if (!link.ctlOpen) closeLink(link);
    }, 60_000);
    return;
  }

  const link = links.get(id);
  if (!link) return;
  if (sig.kind === "bye") {
    closeLink(link);
    return;
  }
  enqueue(link, sig);
}

// ---------- Подписка ----------
let channel: ReturnType<typeof supabase.channel> | null = null;
let offs: (() => void)[] = [];

function start(me: string) {
  stop();
  if (!(window as unknown as { tunnelApi?: TunnelApi }).tunnelApi) return;
  offs = [api().onData(onData), api().onClose(onSocketClosed), api().onAccept(onAccept)];
  channel = supabase
    .channel("nexus-signal-" + me)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "game_signals", filter: `to_user=eq.${me}` }, (p) => {
      if (p.new && "id" in p.new) onSignal(p.new as Signal);
    })
    .subscribe();
}

function stop() {
  for (const l of [...links.values()]) closeLink(l);
  offs.forEach((o) => o());
  offs = [];
  if (channel) void supabase.removeChannel(channel);
  channel = null;
}

watch(
  () => friends.userId.value,
  (me) => (me ? start(me) : stop()),
  { immediate: true },
);

// ---------- Для остального лаунчера ----------
function failText(why: string): string {
  if (why === "timeout") return t("Не удалось соединиться с другом. Возможно, помогает другая сеть или TURN-сервер");
  return t("Соединение с другом разорвано");
}

export const coopTunnel = {
  /** Гость: поднимает локальный порт и соединяется с хостом. Когда вернулся ok, в игре можно подключаться к 127.0.0.1:port. */
  async connect(s: { session_id: string; host: string }): Promise<{ ok: true; port: number } | { ok: false; error: string }> {
    if (!(window as unknown as { tunnelApi?: TunnelApi }).tunnelApi) {
      return { ok: false, error: t("Не удалось подготовить подключение") };
    }
    coopTunnel.disconnect();
    const listening = await api().listen();
    if (!listening.ok || !listening.port) return { ok: false, error: listening.error || t("Не удалось подготовить подключение") };

    const link = makeLink("guest", s.session_id, s.host);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const ready = new Promise<string | null>((resolve) => {
      link.onReady = () => resolve(null);
      link.onFail = (why) => resolve(why);
      timeout = setTimeout(() => resolve("timeout"), CONNECT_TIMEOUT);
    });
    link.chain = link.chain
      .then(async () => {
        const pc = await newPc();
        if (link.closed) {
          pc.close();
          return;
        }
        link.pc = pc;
        wirePc(link, pc);
        const ctl = pc.createDataChannel("ctl");
        ctl.onopen = () => {
          link.ctlOpen = true;
          link.onReady?.();
        };
        await pc.setLocalDescription(await pc.createOffer());
        await sendDesc(link, "offer", pc.localDescription!);
      })
      .catch((e) => {
        console.error("COOP OFFER FAILED:", e);
        link.onFail?.("offer");
      });

    const why = await ready;
    clearTimeout(timeout);
    if (why) {
      closeLink(link, true);
      return { ok: false, error: failText(why) };
    }
    return { ok: true, port: listening.port };
  },

  /** Гость: закрыть соединение с хостом. */
  disconnect() {
    for (const l of [...links.values()]) if (l.role === "guest") closeLink(l, true);
  },

  /** Закрыть всё: игра закрылась. */
  closeAll() {
    for (const l of [...links.values()]) closeLink(l, true);
    (window as unknown as { tunnelApi?: TunnelApi }).tunnelApi?.closeAll();
  },
};