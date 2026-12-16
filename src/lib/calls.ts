// src/lib/calls.ts
// Голосовые звонки: звук идёт напрямую между игроками (WebRTC, mesh),
// а Supabase Realtime работает как сигнальный сервер (broadcast + presence).
import { computed, reactive, ref, shallowReactive, shallowRef } from "vue";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { friends } from "./friends";
import { groupChats } from "./groupChats";
import { status as userStatus } from "./status";
import { encodeCallLog } from "./callLog";
import type { CallLog } from "./callLog";
import { questEvent } from "./questEvents";
import { net, networkMessage } from "./network";
import { t } from "./i18n";

/** Максимум человек в звонке. Группы тоже ограничены этим числом (см. call-limit.sql). */
export const MAX_CALL_PARTICIPANTS = 8;
/** Сколько звонок остаётся жить, если в нём остался один человек. */
export const ALONE_TIMEOUT_MS = 60_000;
const INVITE_TTL_MS = 60_000;

// Если у кого-то не соединяется (строгий NAT), сюда добавьте свой TURN-сервер.
const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

export type CallKind = "dm" | "group";

export type CallInvite = {
  roomId: string;
  kind: CallKind;
  groupId: number | null;
  title: string; // название группы (для личных звонков пусто)
  fromId: string;
  fromName: string;
  at: number;
};

export type CallInfo = {
  roomId: string;
  kind: CallKind;
  groupId: number | null;
  title: string;
  startedAt: number; // когда звонок начался (общее время для всех участников)
  startedBy: string; // кто начал
};

export type Participant = {
  id: string;
  nickname: string;
  muted: boolean;
  deafened: boolean;
  serverMuted: boolean; // замутил админ группы
  speaking: boolean;
  connected: boolean;
  volume: number; // 0..2, мой личный ползунок громкости для этого человека
  sharing: boolean; // показывает экран
};

export type ScreenSource = { id: string; name: string; kind: "screen" | "window"; thumb: string };

type PresenceMeta = {
  nickname: string;
  muted: boolean;
  deafened: boolean;
  serverMuted: boolean;
  sharing?: boolean;
  startedAt: number;
  startedBy: string;
};
type SignalPayload = {
  from: string;
  to: string;
  kind: "offer" | "answer" | "ice";
  data: RTCSessionDescriptionInit | RTCIceCandidateInit;
};
type MemberRow = { user_id: string; nickname: string; role: string };

type Conn = {
  id: string;
  pc: RTCPeerConnection;
  pendingIce: RTCIceCandidateInit[];
  audioEl: HTMLAudioElement | null;
  src: MediaStreamAudioSourceNode | null;
  gain: GainNode | null;
  analyser: AnalyserNode | null;
  // «идеальное согласование» WebRTC: оба конца могут менять соединение (добавить экран)
  polite: boolean;
  making: boolean;
  ignoreOffer: boolean;
  screenSender: RTCRtpSender | null;
};

type Room = {
  info: CallInfo;
  channel: RealtimeChannel;
  local: MediaStream;
  localAnalyser: AnalyserNode | null;
  allowed: Set<string>;
  names: Record<string, string>;
  admins: Set<string>;
  ringTargets: string[];
  outgoing: boolean;
  everConnected: boolean;
  lastActiveAt: number | null; // когда в звонке остался только я
  joinedAt: number; // когда я вошёл в звонок
  ready: boolean;
};

// ---------- Реактивное состояние для интерфейса ----------
const incoming = ref<CallInvite[]>([]);
const current = ref<CallInfo | null>(null);
const peers = reactive<Record<string, Participant>>({});
const selfMuted = ref(false);
const selfDeafened = ref(false);
const serverMutedSelf = ref(false);
const selfSpeaking = ref(false);
const isAdmin = ref(false);
const aloneLeft = ref<number | null>(null); // секунд до закрытия, если мы одни
const notice = ref<{ text: string; n: number } | null>(null);

// демонстрация экрана
const selfSharing = ref(false);
const localScreen = shallowRef<MediaStream | null>(null); // мой экран (для превью)
const screenStreams = shallowReactive<Record<string, MediaStream>>({}); // чужие экраны по id
const pickerOpen = ref(false);
const pickerSources = ref<ScreenSource[]>([]);

const participants = computed(() =>
  Object.values(peers).sort((a, b) => a.nickname.localeCompare(b.nickname, "ru")),
);
const canAdminMute = computed(() => current.value?.kind === "group" && isAdmin.value);

// ---------- Внутреннее состояние ----------
let me: string | null = null;
let myName = "Player";
let room: Room | null = null;
let joining = false;
let ringIn: RealtimeChannel | null = null;
const conns = new Map<string, Conn>();
const adminMuted = new Set<string>();
const outChannels = new Map<string, Promise<RealtimeChannel>>();
let aloneTimer: ReturnType<typeof setInterval> | null = null;
let aloneDeadline = 0;
let speakTimer: ReturnType<typeof setInterval> | null = null;
let noticeN = 0;

function notify(text: string) {
  notice.value = { text, n: ++noticeN };
}

// ---------- Личная громкость каждого человека (запоминается) ----------
const VOL_KEY = "nexusmc-call-volumes";
function loadVolumes(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(VOL_KEY) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
}
function saveVolume(id: string, v: number) {
  try {
    const all = loadVolumes();
    all[id] = v;
    localStorage.setItem(VOL_KEY, JSON.stringify(all));
  } catch {
    /* хранилище недоступно, не страшно */
  }
}

// ---------- Звуки (без файлов, через Web Audio) ----------
let ctx: AudioContext | null = null;
function audioCtx(): AudioContext {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

function tone(freq: number, start: number, dur: number, vol = 0.12) {
  const c = audioCtx();
  const t0 = c.currentTime + start;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = "sine";
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(vol, t0 + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g);
  g.connect(c.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

// Свой рингтон можно заменить на mp3 в public/ и играть через new Audio("/ring.mp3")
const ringIncoming = () => {
  tone(659, 0, 0.18, 0.16);
  tone(784, 0.2, 0.18, 0.16);
  tone(659, 0.6, 0.18, 0.16);
  tone(784, 0.8, 0.28, 0.16);
};
const ringOutgoing = () => {
  tone(440, 0, 0.5, 0.07);
  tone(440, 0.7, 0.5, 0.07);
};
const playJoin = () => {
  tone(523, 0, 0.1);
  tone(784, 0.1, 0.16);
};
const playLeave = () => {
  tone(784, 0, 0.1);
  tone(523, 0.1, 0.16);
};

let ringMode: "in" | "out" | null = null;
let ringTimerId: ReturnType<typeof setInterval> | null = null;

function setRing(mode: "in" | "out" | null) {
  if (mode === ringMode) return;
  if (ringTimerId) clearInterval(ringTimerId);
  ringTimerId = null;
  ringMode = mode;
  if (!mode) return;
  const play = () => {
    if (mode === "in" && userStatus.isDnd.value) return;
    (mode === "in" ? ringIncoming : ringOutgoing)();
  };
  play();
  ringTimerId = setInterval(play, mode === "in" ? 2600 : 3400);
}

function updateRing() {
  if (current.value) {
    const waiting = !!room && room.outgoing && !room.everConnected && conns.size === 0;
    setRing(waiting ? "out" : null);
  } else {
    setRing(incoming.value.length ? "in" : null);
  }
}

// ---------- Realtime-помощники ----------
function subscribeChannel(ch: RealtimeChannel, timeoutMs = 8000): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("realtime timeout")), timeoutMs);
    ch.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        clearTimeout(t);
        resolve();
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        clearTimeout(t);
        reject(new Error(status));
      }
    });
  });
}

// отправить личное сообщение игроку (звонок, отмена, отказ) на его канал ring:<id>
function sendTo(uid: string, event: string, payload: Record<string, unknown>) {
  let p = outChannels.get(uid);
  if (!p) {
    const ch = supabase.channel(`ring:${uid}`);
    p = subscribeChannel(ch).then(() => ch);
    p.catch(() => outChannels.delete(uid));
    outChannels.set(uid, p);
  }
  return p
    .then((ch) => ch.send({ type: "broadcast", event, payload }))
    .catch((e) => console.error("call sendTo:", e));
}

// ---------- Входящие приглашения ----------
function onInvite(inv: CallInvite) {
  if (!me || !inv?.roomId || inv.fromId === me) return;
  if (current.value?.roomId === inv.roomId) return;
  // защита от посторонних: звонить можно только друзьям и участникам своих групп
  if (inv.kind === "group") {
    if (!groupChats.list.value.some((g) => g.id === inv.groupId)) return;
  } else if (!friends.accepted.value.some((r) => r.friend_id === inv.fromId)) {
    return;
  }
  if (incoming.value.some((i) => i.roomId === inv.roomId)) return;
  incoming.value.push(inv);
  updateRing();
  setTimeout(() => removeIncoming(inv.roomId, inv.at), INVITE_TTL_MS);
}

function removeIncoming(roomId: string, at?: number) {
  const before = incoming.value.length;
  incoming.value = incoming.value.filter((i) => !(i.roomId === roomId && (at === undefined || i.at === at)));
  if (incoming.value.length !== before) updateRing();
}

function onCancel(p: { roomId: string }) {
  removeIncoming(p.roomId);
}

function onDecline(p: { roomId: string }) {
  if (room && room.info.roomId === p.roomId && room.info.kind === "dm" && conns.size === 0) {
    void leave(t("Звонок отклонён"));
  }
}

async function acceptInvite(inv: CallInvite) {
  removeIncoming(inv.roomId);
  await join({
    roomId: inv.roomId,
    kind: inv.kind,
    groupId: inv.groupId,
    title: inv.kind === "dm" ? inv.fromName : inv.title,
    ring: false,
  });
}

function declineInvite(inv: CallInvite) {
  removeIncoming(inv.roomId);
  if (inv.kind === "dm") void sendTo(inv.fromId, "decline", { roomId: inv.roomId });
}

// ---------- Вход в звонок ----------
type JoinOpts = { roomId: string; kind: CallKind; groupId: number | null; title: string; ring: boolean };

async function fetchMembers(gid: number): Promise<MemberRow[]> {
  const { data, error } = await supabase.rpc("get_group_members", { p_group: gid });
  if (error) throw new Error(error.message);
  return (data ?? []) as MemberRow[];
}

async function join(o: JoinOpts): Promise<boolean> {
  if (!me) return false;
  if (current.value?.roomId === o.roomId) return true;
  if (joining) return false;
  if (!net.online) {
    notify(networkMessage());
    return false;
  }
  joining = true;
  try {
    if (room) await leave();

    // 1. кто имеет право быть в этой комнате
    const allowed = new Set<string>([me]);
    const names: Record<string, string> = {};
    const admins = new Set<string>();
    if (o.kind === "group" && o.groupId != null) {
      const members = await fetchMembers(o.groupId);
      if (!members.some((m) => m.user_id === me)) {
        notify(t("Вы не участник этой группы"));
        return false;
      }
      for (const m of members) {
        allowed.add(m.user_id);
        names[m.user_id] = m.nickname;
        if (m.role === "admin") admins.add(m.user_id);
      }
    } else {
      const other = o.roomId.slice(2).split("_").find((x) => x !== me);
      if (!other) return false;
      allowed.add(other);
      names[other] = friends.accepted.value.find((r) => r.friend_id === other)?.nickname ?? o.title;
    }

    // 2. микрофон
    let local: MediaStream;
    try {
      local = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
    } catch (e) {
      console.error("getUserMedia:", e);
      notify(t("Нет доступа к микрофону. Проверьте разрешения системы и выбранный микрофон"));
      return false;
    }

    // 3. канал комнаты
    const channel = supabase.channel(`call:${o.roomId}`, {
      config: { presence: { key: me }, broadcast: { self: false } },
    });
    const r: Room = {
      info: {
        roomId: o.roomId,
        kind: o.kind,
        groupId: o.groupId,
        title: o.title,
        startedAt: Date.now(),
        startedBy: me,
      },
      channel,
      local,
      localAnalyser: null,
      allowed,
      names,
      admins,
      ringTargets: [],
      outgoing: false,
      everConnected: false,
      lastActiveAt: null,
      joinedAt: Date.now(),
      ready: false,
    };
    room = r;
    channel
      .on("presence", { event: "sync" }, () => onSync())
      .on("broadcast", { event: "signal" }, ({ payload }) => void onSignal(payload as SignalPayload))
      .on("broadcast", { event: "admin-mute" }, ({ payload }) =>
        onAdminMute(payload as { by: string; target: string; muted: boolean }),
      )
      .on("broadcast", { event: "admin-state" }, ({ payload }) =>
        onAdminState(payload as { by: string; muted: string[] }),
      );

    try {
      await subscribeChannel(channel);
    } catch (e) {
      console.error("call channel:", e);
      await teardown(r);
      notify(net.online ? t("Не удалось подключиться к звонку") : networkMessage());
      return false;
    }

    // даём присутствию синхронизироваться и смотрим, сколько уже в комнате
    await new Promise((res) => setTimeout(res, 700));
    const others = Object.keys(channel.presenceState()).filter((k) => k !== me).length;
    if (others >= MAX_CALL_PARTICIPANTS) {
      await teardown(r);
      notify(t("В звонке уже {n} человек: это максимум", { n: MAX_CALL_PARTICIPANTS }));
      return false;
    }

    // звонок уже идёт: берём время старта и «кто начал» у тех, кто пришёл первым
    const first = Object.entries(channel.presenceState<PresenceMeta>())
      .filter(([k]) => k !== me)
      .flatMap(([, metas]) => metas)
      .filter((m) => typeof m.startedAt === "number")
      .sort((a, b) => a.startedAt - b.startedAt)[0];
    if (first) {
      r.info.startedAt = first.startedAt;
      r.info.startedBy = first.startedBy;
    }

    await channel.track(presenceMeta());
    current.value = r.info;
    isAdmin.value = admins.has(me);
    selfMuted.value = false;
    selfDeafened.value = false;
    serverMutedSelf.value = false;

    const c = audioCtx();
    r.localAnalyser = c.createAnalyser();
    r.localAnalyser.fftSize = 512;
    c.createMediaStreamSource(local).connect(r.localAnalyser);
    speakTimer = setInterval(speakingTick, 140);

    // звоним остальным, только если комната была пуста (иначе звонок уже идёт)
    if (o.ring && others === 0) {
      r.outgoing = true;
      r.ringTargets = [...allowed].filter((id) => id !== me);
      const inv: CallInvite = {
        roomId: o.roomId,
        kind: o.kind,
        groupId: o.groupId,
        title: o.title,
        fromId: me,
        fromName: myName,
        at: Date.now(),
      };
      for (const id of r.ringTargets) void sendTo(id, "invite", inv);
    }

    r.ready = true;
    playJoin();
    onSync();
    evaluateAlone();
    updateRing();
    return true;
  } finally {
    joining = false;
  }
}

function callFriend(friendId: string, nickname: string) {
  if (!me) return Promise.resolve(false);
  const roomId = `d:${[me, friendId].sort().join("_")}`;
  return join({ roomId, kind: "dm", groupId: null, title: nickname, ring: true });
}

function callGroup(groupId: number) {
  const g = groupChats.list.value.find((x) => x.id === groupId);
  if (!g) return Promise.resolve(false);
  return join({ roomId: `g:${groupId}`, kind: "group", groupId, title: g.name, ring: true });
}

// ---------- Присутствие и пиры ----------
function presenceMeta(): PresenceMeta {
  return {
    nickname: myName,
    muted: selfMuted.value,
    deafened: selfDeafened.value,
    serverMuted: serverMutedSelf.value,
    sharing: selfSharing.value,
    startedAt: room?.info.startedAt ?? Date.now(),
    startedBy: room?.info.startedBy ?? me ?? "",
  };
}

function pushPresence() {
  if (room) void room.channel.track(presenceMeta());
}

function onSync() {
  const r = room;
  if (!r || !r.ready || !me) return;
  const state = r.channel.presenceState<PresenceMeta>();
  const present = new Set<string>();
  const saved = loadVolumes();

  for (const [key, metas] of Object.entries(state)) {
    if (key === me || !r.allowed.has(key)) continue;
    const meta = metas[metas.length - 1];
    present.add(key);
    const isNew = !conns.has(key);
    if (isNew) {
      r.everConnected = true;
      peers[key] = {
        id: key,
        nickname: r.names[key] ?? meta?.nickname ?? t("Игрок"),
        muted: false,
        deafened: false,
        serverMuted: false,
        speaking: false,
        connected: false,
        volume: saved[key] ?? 1,
        sharing: false,
      };
      ensurePeer(key);
      playJoin();
      if (isAdmin.value && adminMuted.size) sendAdminState();
    }
    const p = peers[key];
    if (p && meta) {
      p.muted = !!meta.muted;
      p.deafened = !!meta.deafened;
      p.serverMuted = adminMuted.has(key) || !!meta.serverMuted;
      p.sharing = !!meta.sharing;
      applyGain(key);
    }
  }
  for (const id of [...conns.keys()]) if (!present.has(id)) dropPeer(id);
  evaluateAlone();
  updateRing();
}

function sendSignal(to: string, kind: SignalPayload["kind"], data: SignalPayload["data"]) {
  if (!room || !me) return;
  void room.channel.send({ type: "broadcast", event: "signal", payload: { from: me, to, kind, data } });
}

function ensurePeer(id: string): Conn | null {
  const r = room;
  if (!r || !me) return null;
  const existing = conns.get(id);
  if (existing) return existing;

  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  const conn: Conn = {
    id,
    pc,
    pendingIce: [],
    audioEl: null,
    src: null,
    gain: null,
    analyser: null,
    // вежливый тот, у кого id больше: при встречных предложениях он уступает
    polite: me > id,
    making: false,
    ignoreOffer: false,
    screenSender: null,
  };
  conns.set(id, conn);
  for (const t of r.local.getTracks()) pc.addTrack(t, r.local);
  // если я уже показываю экран, новый участник сразу его получит
  const scr = localScreen.value;
  if (scr) addScreenTo(conn, scr);

  pc.onicecandidate = (e) => {
    if (e.candidate) sendSignal(id, "ice", e.candidate.toJSON());
  };
  pc.ontrack = (e) => {
    const stream = e.streams[0] ?? new MediaStream([e.track]);
    if (e.track.kind === "audio") {
      attachRemote(conn, stream);
      return;
    }
    screenStreams[id] = stream;
    const gone = () => {
      if (screenStreams[id] === stream) delete screenStreams[id];
    };
    e.track.addEventListener("ended", gone);
    stream.addEventListener("removetrack", gone);
  };
  pc.onconnectionstatechange = () => {
    const p = peers[id];
    if (p) p.connected = pc.connectionState === "connected";
    if (pc.connectionState === "failed") pc.restartIce();
  };
  // любое изменение (первый звук, экран вкл/выкл, перезапуск ICE) идёт через это событие
  pc.onnegotiationneeded = async () => {
    try {
      conn.making = true;
      await pc.setLocalDescription();
      if (pc.localDescription) sendSignal(id, "offer", pc.localDescription.toJSON());
    } catch (e) {
      console.error("negotiation:", e);
    } finally {
      conn.making = false;
    }
  };
  return conn;
}

async function onSignal(s: SignalPayload) {
  const r = room;
  if (!r || !me || s.to !== me || !r.allowed.has(s.from)) return;
  const conn = ensurePeer(s.from);
  if (!conn) return;
  const pc = conn.pc;
  try {
    if (s.kind === "offer") {
      const collision = conn.making || pc.signalingState !== "stable";
      conn.ignoreOffer = !conn.polite && collision;
      if (conn.ignoreOffer) return;
      // вежливый при столкновении сам откатывает своё предложение (rollback делается неявно)
      await pc.setRemoteDescription(s.data as RTCSessionDescriptionInit);
      await flushIce(conn);
      await pc.setLocalDescription();
      if (pc.localDescription) sendSignal(s.from, "answer", pc.localDescription.toJSON());
    } else if (s.kind === "answer") {
      await pc.setRemoteDescription(s.data as RTCSessionDescriptionInit);
      await flushIce(conn);
    } else if (pc.remoteDescription) {
      try {
        await pc.addIceCandidate(s.data as RTCIceCandidateInit);
      } catch (e) {
        if (!conn.ignoreOffer) throw e;
      }
    } else {
      conn.pendingIce.push(s.data as RTCIceCandidateInit);
    }
  } catch (e) {
    console.error("signal:", e);
  }
}

async function flushIce(conn: Conn) {
  const list = conn.pendingIce.splice(0);
  for (const c of list) {
    try {
      await conn.pc.addIceCandidate(c);
    } catch (e) {
      console.error("addIceCandidate:", e);
    }
  }
}

function attachRemote(conn: Conn, stream: MediaStream) {
  const c = audioCtx();
  // Chromium отдаёт звук из WebRTC в Web Audio только если поток привязан к элементу
  const el = new Audio();
  el.srcObject = stream;
  el.muted = true;
  void el.play().catch(() => undefined);
  conn.audioEl = el;
  conn.src = c.createMediaStreamSource(stream);
  conn.gain = c.createGain();
  conn.analyser = c.createAnalyser();
  conn.analyser.fftSize = 512;
  conn.src.connect(conn.gain);
  conn.gain.connect(c.destination);
  conn.src.connect(conn.analyser);
  applyGain(conn.id);
}

function dropPeer(id: string, silent = false) {
  const conn = conns.get(id);
  if (conn) {
    conn.pc.onicecandidate = null;
    conn.pc.ontrack = null;
    conn.pc.onconnectionstatechange = null;
    conn.pc.onnegotiationneeded = null;
    conn.pc.close();
    conn.src?.disconnect();
    conn.gain?.disconnect();
    if (conn.audioEl) conn.audioEl.srcObject = null;
    conns.delete(id);
  }
  delete screenStreams[id];
  if (peers[id]) {
    delete peers[id];
    if (!silent) playLeave();
  }
  if (!silent && room && conns.size === 0) room.lastActiveAt = Date.now();
}

// ---------- Громкость, мут, deafen ----------
function applyGain(id: string) {
  const conn = conns.get(id);
  const p = peers[id];
  if (!conn?.gain || !p) return;
  conn.gain.gain.value = selfDeafened.value || p.serverMuted ? 0 : p.volume;
}

function applyAllGains() {
  for (const id of conns.keys()) applyGain(id);
}

function applyMic() {
  const track = room?.local.getAudioTracks()[0];
  if (track) track.enabled = !(selfMuted.value || serverMutedSelf.value);
}

function setVolume(id: string, v: number) {
  const vol = Math.min(2, Math.max(0, v));
  const p = peers[id];
  if (p) p.volume = vol;
  saveVolume(id, vol);
  applyGain(id);
}

function toggleMute() {
  if (!room) return;
  if (serverMutedSelf.value) {
    notify(t("Админ группы отключил вам микрофон"));
    return;
  }
  if (selfDeafened.value) {
    // включить микрофон при выключенном звуке = вернуть и звук (как в Discord)
    selfDeafened.value = false;
    selfMuted.value = false;
    applyAllGains();
  } else {
    selfMuted.value = !selfMuted.value;
  }
  applyMic();
  pushPresence();
}

let mutedBeforeDeafen = false;
function toggleDeafen() {
  if (!room) return;
  if (!selfDeafened.value) {
    mutedBeforeDeafen = selfMuted.value;
    selfDeafened.value = true;
    selfMuted.value = true;
  } else {
    selfDeafened.value = false;
    selfMuted.value = mutedBeforeDeafen;
  }
  applyAllGains();
  applyMic();
  pushPresence();
}

// ---------- Мут от админа группы ----------
function adminMute(targetId: string, muted: boolean) {
  const r = room;
  if (!r || !me || !isAdmin.value || r.info.kind !== "group") return;
  if (muted) adminMuted.add(targetId);
  else adminMuted.delete(targetId);
  const p = peers[targetId];
  if (p) {
    p.serverMuted = muted;
    applyGain(targetId);
  }
  void r.channel.send({ type: "broadcast", event: "admin-mute", payload: { by: me, target: targetId, muted } });
}

function sendAdminState() {
  if (!room || !me) return;
  void room.channel.send({
    type: "broadcast",
    event: "admin-state",
    payload: { by: me, muted: [...adminMuted] },
  });
}

// принимаем команды только от тех, кто админ группы
function onAdminMute(p: { by: string; target: string; muted: boolean }) {
  if (!room || !me || !room.admins.has(p.by)) return;
  if (p.muted) adminMuted.add(p.target);
  else adminMuted.delete(p.target);
  if (p.target === me) {
    serverMutedSelf.value = p.muted;
    applyMic();
    pushPresence();
    notify(p.muted ? t("Админ группы отключил вам микрофон") : t("Админ группы вернул вам микрофон"));
  } else if (peers[p.target]) {
    peers[p.target].serverMuted = p.muted;
    applyGain(p.target);
  }
}

function onAdminState(p: { by: string; muted: string[] }) {
  if (!room || !me || !room.admins.has(p.by)) return;
  adminMuted.clear();
  for (const id of p.muted) adminMuted.add(id);
  const mineNow = adminMuted.has(me);
  if (mineNow !== serverMutedSelf.value) {
    serverMutedSelf.value = mineNow;
    applyMic();
    pushPresence();
  }
  for (const id of Object.keys(peers)) {
    peers[id].serverMuted = adminMuted.has(id);
    applyGain(id);
  }
}

// ---------- «Остался один» → ещё минута, потом звонок закрывается ----------
function clearAlone() {
  if (aloneTimer) clearInterval(aloneTimer);
  aloneTimer = null;
  aloneLeft.value = null;
}

function evaluateAlone() {
  if (!room || !room.ready) return;
  if (conns.size > 0) {
    clearAlone();
    return;
  }
  if (aloneTimer) return;
  aloneDeadline = Date.now() + ALONE_TIMEOUT_MS;
  aloneLeft.value = Math.ceil(ALONE_TIMEOUT_MS / 1000);
  aloneTimer = setInterval(() => {
    const left = Math.ceil((aloneDeadline - Date.now()) / 1000);
    aloneLeft.value = Math.max(0, left);
    if (left <= 0) {
      const unanswered = room && !room.everConnected;
      void leave(unanswered ? t("Никто не ответил") : t("Звонок завершён: вы остались одни"));
    }
  }, 1000);
}

// ---------- Кто говорит ----------
const levelBuf = new Uint8Array(512);
function level(an: AnalyserNode): number {
  an.getByteTimeDomainData(levelBuf);
  let sum = 0;
  for (let i = 0; i < levelBuf.length; i++) {
    const v = (levelBuf[i] - 128) / 128;
    sum += v * v;
  }
  return Math.sqrt(sum / levelBuf.length);
}

function speakingTick() {
  if (!room) return;
  const micOn = !selfMuted.value && !serverMutedSelf.value;
  selfSpeaking.value = micOn && !!room.localAnalyser && level(room.localAnalyser) > 0.04;
  for (const [id, conn] of conns) {
    const p = peers[id];
    if (!p || !conn.analyser) continue;
    p.speaking = !selfDeafened.value && !p.serverMuted && !p.muted && level(conn.analyser) > 0.03;
  }
}

// ---------- Демонстрация экрана ----------
const SCREEN_MAX_BITRATE = 2_500_000; // в mesh экран уходит каждому участнику отдельно, поэтому лимит

function addScreenTo(conn: Conn, stream: MediaStream) {
  const track = stream.getVideoTracks()[0];
  if (!track || conn.screenSender) return;
  conn.screenSender = conn.pc.addTrack(track, stream);
  // битрейт можно задать только когда у отправителя уже есть параметры кодирования
  setTimeout(async () => {
    const sender = conn.screenSender;
    if (!sender) return;
    try {
      const params = sender.getParameters();
      if (!params.encodings?.length) params.encodings = [{}];
      params.encodings[0].maxBitrate = SCREEN_MAX_BITRATE;
      await sender.setParameters(params);
    } catch {
      /* не критично */
    }
  }, 800);
}

function removeScreenFrom(conn: Conn) {
  if (!conn.screenSender) return;
  try {
    conn.pc.removeTrack(conn.screenSender);
  } catch {
    /* соединение уже закрыто */
  }
  conn.screenSender = null;
}

const hasElectronScreen = () => !!(window as any).electronAPI?.getScreenSources;

// кнопка «Показать экран»: в лаунчере сначала выбор экрана/окна, в браузере сразу системное окно
async function toggleScreen() {
  if (!room) return;
  if (selfSharing.value) {
    stopScreen();
    return;
  }
  if (hasElectronScreen()) {
    const list = (await (window as any).electronAPI.getScreenSources()) as ScreenSource[];
    if (!list?.length) {
      notify(t("Не удалось получить список экранов. На macOS разрешите «Запись экрана» в настройках системы"));
      return;
    }
    pickerSources.value = list;
    pickerOpen.value = true;
  } else {
    await startScreen(null);
  }
}

function closePicker() {
  pickerOpen.value = false;
  pickerSources.value = [];
}

async function startScreen(sourceId: string | null) {
  closePicker();
  const r = room;
  if (!r || selfSharing.value) return;
  try {
    if (hasElectronScreen()) await (window as any).electronAPI.selectScreenSource(sourceId);
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30, max: 30 } },
      audio: false,
    });
    if (room !== r) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    const track = stream.getVideoTracks()[0];
    if (track && "contentHint" in track) track.contentHint = "detail";
    // экран закрыли системной кнопкой или закрылось окно, которое показывали
    track?.addEventListener("ended", () => stopScreen());
    localScreen.value = stream;
    selfSharing.value = true;
    for (const conn of conns.values()) addScreenTo(conn, stream);
    pushPresence();
  } catch (e) {
    console.error("getDisplayMedia:", e);
    notify(t("Не удалось начать показ экрана"));
  }
}

function stopScreen() {
  const stream = localScreen.value;
  if (stream) stream.getTracks().forEach((t) => t.stop());
  for (const conn of conns.values()) removeScreenFrom(conn);
  localScreen.value = null;
  if (selfSharing.value) {
    selfSharing.value = false;
    pushPresence();
  }
}

// ---------- Запись о звонке в чате ----------
async function writeCallLog(r: Room) {
  if (!me) return;
  const by = r.info.startedBy;
  const log: CallLog = {
    by,
    n: by === me ? myName : (r.names[by] ?? "Игрок"),
    s: r.info.startedAt,
    // минута ожидания в одиночестве в длительность не входит
    e: r.everConnected ? (r.lastActiveAt ?? Date.now()) : Date.now(),
    a: r.everConnected ? 1 : 0,
  };
  const body = encodeCallLog(log);
  const res =
    r.info.kind === "group" && r.info.groupId != null
      ? await groupChats.send(r.info.groupId, body)
      : await friends.send([...r.allowed].find((id) => id !== me) ?? "", body);
  if (!res.ok) console.error("call log:", res.error);
}

// ---------- Выход ----------
async function teardown(r: Room) {
  if (room === r) room = null;
  r.local.getTracks().forEach((t) => t.stop());
  try {
    await r.channel.untrack();
  } catch {
    /* канал уже закрыт */
  }
  void supabase.removeChannel(r.channel);
}

async function leave(text?: string) {
  const r = room;
  if (!r) return;
  room = null;
  clearAlone();
  closePicker();
  // экран выключаем до закрытия соединений (presence уже не нужен)
  if (localScreen.value) localScreen.value.getTracks().forEach((t) => t.stop());
  localScreen.value = null;
  selfSharing.value = false;
  for (const k of Object.keys(screenStreams)) delete screenStreams[k];
  // время в звонке для ежедневных заданий (минуту ожидания в одиночестве не считаем)
  if (r.everConnected) {
    const sec = Math.round(((r.lastActiveAt ?? Date.now()) - r.joinedAt) / 1000);
    if (sec >= 30) questEvent("call_sec", sec);
  }
  // последний вышедший пишет в чат запись о звонке (кто начал и сколько шёл)
  if (conns.size === 0 && (r.everConnected || r.outgoing)) void writeCallLog(r);
  if (speakTimer) clearInterval(speakTimer);
  speakTimer = null;
  // если никто так и не ответил, убираем звонок у приглашённых
  if (!r.everConnected && me) {
    for (const id of r.ringTargets) void sendTo(id, "cancel", { roomId: r.info.roomId, fromId: me });
  }
  for (const id of [...conns.keys()]) dropPeer(id, true);
  adminMuted.clear();
  current.value = null;
  isAdmin.value = false;
  selfMuted.value = false;
  selfDeafened.value = false;
  serverMutedSelf.value = false;
  selfSpeaking.value = false;
  updateRing();
  playLeave();
  if (text) notify(text);
  await teardown(r);
}

// ---------- Жизненный цикл (вызывается из App.vue после входа/выхода) ----------
function start(id: string, nickname: string) {
  myName = nickname;
  if (me === id) return;
  stop();
  me = id;
  ringIn = supabase
    .channel(`ring:${id}`)
    .on("broadcast", { event: "invite" }, ({ payload }) => onInvite(payload as CallInvite))
    .on("broadcast", { event: "cancel" }, ({ payload }) => onCancel(payload as { roomId: string }))
    .on("broadcast", { event: "decline" }, ({ payload }) => onDecline(payload as { roomId: string }))
    .subscribe();
}

function stop() {
  void leave();
  incoming.value = [];
  setRing(null);
  if (ringIn) void supabase.removeChannel(ringIn);
  ringIn = null;
  for (const p of outChannels.values()) void p.then((ch) => supabase.removeChannel(ch)).catch(() => undefined);
  outChannels.clear();
  me = null;
}

window.addEventListener("beforeunload", () => {
  if (room) void room.channel.untrack();
});

export const calls = {
  incoming,
  current,
  participants,
  selfMuted,
  selfDeafened,
  serverMutedSelf,
  selfSpeaking,
  isAdmin,
  canAdminMute,
  aloneLeft,
  notice,
  selfSharing,
  localScreen,
  screenStreams,
  pickerOpen,
  pickerSources,
  toggleScreen,
  startScreen,
  closePicker,
  start,
  stop,
  callFriend,
  callGroup,
  acceptInvite,
  declineInvite,
  leave,
  toggleMute,
  toggleDeafen,
  setVolume,
  adminMute,
};