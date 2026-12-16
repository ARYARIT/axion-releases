// Саундтрек профиля: каталог 8-bit мелодий, синтезатор на Web Audio, фрагменты треков SoundCloud и обмен с сервером.
// Мелодии играются «вживую» из нот, без аудиофайлов: ничего не нужно скачивать, весит пару килобайт.
import { reactive, ref, watch } from "vue";
// Если у вас клиент Supabase лежит в другом месте, поправьте только эту строку.
import { supabase } from "./supabase";
import { networkMessage } from "./network";
import { t as tr } from "./i18n";

// ---------------------------------------------------------------------------
// Каталог
// ---------------------------------------------------------------------------
export type Track = {
  id: string;
  title: string;
  sub: string;
  bpm: number;
  spb: number; // шагов на долю (2 = восьмые, 4 = шестнадцатые)
  len: number; // длина цикла в шагах
  lead: string; // "нота:длина", "-" = пауза
  leadWave: OscillatorType;
  bass: string;
  drums?: { k?: string; s?: string; h?: string }; // 'x' = удар, '.' = тишина
};

const rep = (s: string, n: number) => Array(n).fill(s).join(" ");

export const TRACKS: Track[] = [
  {
    id: "quarry",
    title: "Тихая каменоломня",
    sub: "Спокойная, в духе C418",
    bpm: 84,
    spb: 2,
    len: 32,
    leadWave: "triangle",
    lead: "A4:2 C5:2 E5:3 D5:1 C5:2 A4:2 G4:2 A4:2 C5:4 -:4 E5:2 D5:2 C5:2 A4:2",
    bass: "A2:4 A2:4 E2:4 E2:4 F2:4 F2:4 G2:4 G2:4",
  },
  {
    id: "nether",
    title: "Незер-фанк",
    sub: "Тяжёлый бас и барабаны",
    bpm: 112,
    spb: 4,
    len: 32,
    leadWave: "square",
    lead: "B4:2 -:2 E5:2 -:2 G5:2 F#5:2 E5:4 D5:2 -:2 B4:2 -:2 A4:2 B4:2 E4:4",
    bass: "E2:2 -:1 E2:1 G2:2 E2:2 -:2 D2:2 E2:2 -:2 E2:2 -:1 E2:1 B2:2 A2:2 G2:2 E2:2 D2:2 E2:2",
    drums: { k: "x.....x...x.....", s: "....x.......x...", h: "..x...x...x...x." },
  },
  {
    id: "ender",
    title: "Эхо Края",
    sub: "Загадочная и пустая",
    bpm: 66,
    spb: 2,
    len: 32,
    leadWave: "square",
    lead: "E5:6 -:2 B4:4 -:4 F#5:6 -:2 D5:4 -:4",
    bass: "E2:16 C2:16",
  },
  {
    id: "village",
    title: "Деревенский рассвет",
    sub: "Светлая и тёплая",
    bpm: 96,
    spb: 2,
    len: 32,
    leadWave: "triangle",
    lead: "E5:2 G5:2 C6:4 B5:2 G5:2 A5:4 G5:2 E5:2 C5:4 D5:2 E5:2 G5:4",
    bass: "C3:4 G2:4 A2:4 E2:4 F2:4 C3:4 G2:4 G2:4",
  },
  {
    id: "redstone",
    title: "Редстоун-ритм",
    sub: "Быстрое арпеджио",
    bpm: 128,
    spb: 4,
    len: 32,
    leadWave: "square",
    lead: `${rep("A4:1 C5:1 E5:1 A5:1", 4)} ${rep("G4:1 B4:1 D5:1 G5:1", 4)}`,
    bass: "A2:4 A2:4 A2:4 A2:4 G2:4 G2:4 G2:4 G2:4",
    drums: { k: "x...x...x...x...", s: "....x.......x...", h: "x.x.x.x.x.x.x.x." },
  },
];
export const TRACKS_BY_ID: Record<string, Track> = Object.fromEntries(TRACKS.map((t) => [t.id, t]));

// ---------------------------------------------------------------------------
// Настройки воспроизведения (хранятся на этом компьютере)
// ---------------------------------------------------------------------------
const PREFS_KEY = "nexus.soundtrack.prefs";
function loadPrefs(): { volume: number; muted: boolean } {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}");
    return {
      volume: typeof p.volume === "number" ? Math.min(1, Math.max(0, p.volume)) : 0.5,
      muted: !!p.muted,
    };
  } catch {
    return { volume: 0.5, muted: false };
  }
}
const prefs = loadPrefs();
export const volume = ref(prefs.volume);
export const muted = ref(prefs.muted);
export const currentId = ref<string | null>(null);
export const playing = ref(false);

// ---------------------------------------------------------------------------
// Синтезатор
// ---------------------------------------------------------------------------
type Ev = { step: number; dur: number; f: number };
type Session = { ctx: AudioContext; master: GainNode; timer: ReturnType<typeof setInterval> };

let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;
let session: Session | null = null;
let token = 0; // каждый play/stop делает прошлые асинхронные вызовы устаревшими

const SEMI: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function freq(n: string) {
  const m = /^([A-G])([#b]?)(\d)$/.exec(n);
  if (!m) return 0;
  const midi = 12 * (Number(m[3]) + 1) + SEMI[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
  return 440 * 2 ** ((midi - 69) / 12);
}
function parse(src: string, len: number): Ev[] {
  const out: Ev[] = [];
  let step = 0;
  for (const tok of src.split(/\s+/).filter(Boolean)) {
    if (step >= len) break;
    const [n, d] = tok.split(":");
    const dur = Number(d) || 1;
    if (n !== "-") out.push({ step, dur: Math.min(dur, len - step), f: freq(n) });
    step += dur;
  }
  return out;
}

const masterLevel = () => (muted.value ? 0 : volume.value * 0.5);

function getCtx() {
  if (!ctx) {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    ctx = new AC();
  }
  return ctx;
}
function noiseBuf(c: AudioContext) {
  if (!noise) {
    noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noise;
}

function tone(c: AudioContext, dest: AudioNode, type: OscillatorType, f: number, t: number, dur: number, gain: number) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = f;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.008);
  g.gain.setValueAtTime(gain * 0.7, t + dur * 0.6);
  g.gain.linearRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(dest);
  o.start(t);
  o.stop(t + dur + 0.02);
}
function kick(c: AudioContext, dest: AudioNode, t: number) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = "sine";
  o.frequency.setValueAtTime(150, t);
  o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
  g.gain.setValueAtTime(0.55, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
  o.connect(g).connect(dest);
  o.start(t);
  o.stop(t + 0.18);
}
function hit(c: AudioContext, dest: AudioNode, t: number, kind: "s" | "h") {
  const src = c.createBufferSource();
  src.buffer = noiseBuf(c);
  const filter = c.createBiquadFilter();
  const g = c.createGain();
  const dur = kind === "s" ? 0.12 : 0.04;
  filter.type = kind === "s" ? "bandpass" : "highpass";
  filter.frequency.value = kind === "s" ? 1800 : 7000;
  g.gain.setValueAtTime(kind === "s" ? 0.2 : 0.08, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(filter).connect(g).connect(dest);
  src.start(t);
  src.stop(t + dur + 0.02);
}

function startSession(track: Track, c: AudioContext): Session {
  const master = c.createGain();
  master.gain.value = masterLevel();
  master.connect(c.destination);

  const lead = parse(track.lead, track.len);
  const bass = parse(track.bass, track.len);
  const stepDur = 60 / track.bpm / track.spb;
  let next = c.currentTime + 0.08;
  let step = 0;

  const at = (pat: string | undefined, i: number) => !!pat && pat[i % pat.length] === "x";

  const schedule = (i: number, t: number) => {
    for (const e of lead) if (e.step === i) tone(c, master, track.leadWave, e.f, t, e.dur * stepDur * 0.95, 0.11);
    for (const e of bass) if (e.step === i) tone(c, master, "triangle", e.f, t, e.dur * stepDur * 0.95, 0.22);
    const d = track.drums;
    if (d) {
      if (at(d.k, i)) kick(c, master, t);
      if (at(d.s, i)) hit(c, master, t, "s");
      if (at(d.h, i)) hit(c, master, t, "h");
    }
  };
  const tick = () => {
    while (next < c.currentTime + 0.25) {
      schedule(step % track.len, next);
      next += stepDur;
      step++;
    }
  };
  const timer = setInterval(tick, 60);
  tick();
  return { ctx: c, master, timer };
}

export function stop() {
  token++;
  const s = session;
  session = null;
  playing.value = false;
  currentId.value = null;
  stopSc();
  if (!s) return;
  clearInterval(s.timer);
  const t = s.ctx.currentTime;
  s.master.gain.cancelScheduledValues(t);
  s.master.gain.setTargetAtTime(0, t, 0.03);
  setTimeout(() => {
    try {
      s.master.disconnect();
    } catch {
      /* уже отключён */
    }
  }, 400);
}

/** Запускает мелодию или фрагмент SoundCloud. false, если звук не включился (нужен клик пользователя). */
export async function play(id: string): Promise<boolean> {
  const track = TRACKS_BY_ID[id];
  const clip = track ? null : parseClipId(id);
  if (!track && !clip) return false;
  if (currentId.value === id && playing.value) return true;
  stop();
  const my = token;
  if (clip) return playSc(id, clip, my);
  try {
    const c = getCtx();
    if (c.state !== "running") await c.resume();
    if (my !== token) return false; // пока ждали, нажали что-то другое
    if (c.state !== "running") return false;
    session = startSession(track!, c);
    currentId.value = id;
    playing.value = true;
    return true;
  } catch {
    return false;
  }
}

export async function toggle(id: string) {
  if (currentId.value === id && playing.value) stop();
  else await play(id);
}

// ---------------------------------------------------------------------------
// Свой трек из SoundCloud: фрагмент ограниченной длины
// ---------------------------------------------------------------------------
// В профиле хранится одна строка, как и у встроенных мелодий:
//   sc|<начало, с>|<конец, с>|<путь на soundcloud.com>|<название, закодированное>
// Звук играет через официальный виджет SoundCloud (скрытый iframe), а мы зацикливаем нужный отрезок.
export const CLIP_MAX_SEC = 30; // максимальная длина фрагмента, меняйте здесь
export const CLIP_MIN_SEC = 5;

export type ScClip = { path: string; start: number; end: number; title: string };
export type ScInfo = { path: string; title: string; artist: string; duration: number; artwork: string | null; permalink: string };

const SLUG = /^[A-Za-z0-9_-]{1,200}$/;
const SC_HOSTS = new Set(["soundcloud.com", "www.soundcloud.com", "m.soundcloud.com"]);
const SC_RESERVED = new Set(["sets", "likes", "albums", "reposts", "tracks", "following", "followers", "popular-tracks", "comments"]);

export const clipUrl = (path: string) => `https://soundcloud.com/${path}`;
export const fmtTime = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Проверяет ссылку и возвращает путь вида "артист/трек" (или "артист/трек/s-токен" для закрытых). */
export function parseScUrl(raw: string): { path: string } | { error: string } {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return { error: tr("Это не похоже на ссылку. Пример: https://soundcloud.com/артист/трек") };
  }
  if (u.hostname === "on.soundcloud.com")
    return { error: tr("Короткие ссылки on.soundcloud.com не подходят: откройте трек в браузере и скопируйте полный адрес") };
  if ((u.protocol !== "https:" && u.protocol !== "http:") || !SC_HOSTS.has(u.hostname))
    return { error: tr("Нужна ссылка на soundcloud.com") };
  const segs = u.pathname.split("/").filter(Boolean);
  if (segs.length < 2) return { error: tr("Нужна ссылка на конкретный трек, а не на профиль артиста") };
  if (SC_RESERVED.has(segs[1])) return { error: tr("Это плейлист или раздел профиля. Вставьте ссылку на один трек") };
  if (segs.length > 3 || !segs.every((s) => SLUG.test(s)) || (segs.length === 3 && !segs[2].startsWith("s-")))
    return { error: tr("Не удалось разобрать ссылку на трек") };
  return { path: segs.join("/") };
}

export const isCustomId = (id: string | null | undefined) => !!id && id.startsWith("sc|");

export function makeClipId(c: ScClip): string {
  const title = encodeURIComponent(c.title.trim().slice(0, 60));
  return ["sc", Math.round(c.start), Math.round(c.end), c.path, title].join("|");
}

/** Не доверяем строке с сервера: проверяем формат и зажимаем длину в лимит. */
export function parseClipId(id: string | null | undefined): ScClip | null {
  if (!id || !id.startsWith("sc|") || id.length > 700) return null;
  const p = id.split("|");
  if (p.length !== 5) return null;
  const start = Number(p[1]);
  const end = Number(p[2]);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > 36000) return null;
  const segs = p[3].split("/");
  if (segs.length < 2 || segs.length > 3 || !segs.every((s) => SLUG.test(s))) return null;
  let title = "";
  try {
    title = decodeURIComponent(p[4]).slice(0, 60);
  } catch {
    /* оставим пустое название */
  }
  return { path: p[3], start, end: Math.min(end, start + CLIP_MAX_SEC), title };
}

export const isValidTrackId = (id: string | null | undefined) => !!id && (!!TRACKS_BY_ID[id] || !!parseClipId(id));

// Обложки треков SoundCloud: узнаём один раз на трек и запоминаем (в профиле хранится только ссылка и отрезок).
const artMap = reactive<Record<string, string | null>>({});
const artPending = new Set<string>();
export function ensureArtwork(path: string) {
  if (path in artMap || artPending.has(path)) return;
  artPending.add(path);
  probeSoundCloud(path)
    .catch(() => null)
    .then((i) => {
      artMap[path] = i?.artwork ?? null;
    })
    .finally(() => artPending.delete(path));
}

/** Название и подпись для любого трека (встроенного или из SoundCloud). */
export function trackInfo(id: string | null | undefined) {
  if (!id) return null;
  const t = TRACKS_BY_ID[id];
  if (t) return { title: tr(t.title), sub: tr(t.sub), custom: false, url: null as string | null, path: null as string | null, art: null as string | null };
  const c = parseClipId(id);
  if (!c) return null;
  return {
    title: c.title || tr("Трек SoundCloud"),
    sub: tr("Фрагмент {a}–{b} · SoundCloud", { a: fmtTime(c.start), b: fmtTime(c.end) }),
    custom: true,
    url: clipUrl(c.path),
    path: c.path,
    art: artMap[c.path] ?? null,
  };
}

export const loading = ref(false); // ждём, пока SoundCloud подготовит трек

type SCWidget = {
  bind: (ev: string, fn: (e?: any) => void) => void;
  unbind: (ev: string) => void;
  load: (url: string, opts: Record<string, unknown>) => void;
  play: () => void;
  pause: () => void;
  seekTo: (ms: number) => void;
  setVolume: (v: number) => void;
  getCurrentSound: (cb: (s: any) => void) => void;
};
type Host = {
  frame: HTMLIFrameElement;
  widget: SCWidget;
  path: string;
  clip: ScClip | null; // какой отрезок сейчас зациклен
  silent: boolean; // пока позиция не дошла до начала фрагмента, звук выключен
  lastSeek: number;
  onPlay: (() => void) | null;
};
let host: Host | null = null;
let apiPromise: Promise<any> | null = null;

function loadApi(): Promise<any> {
  const w = window as any;
  if (w.SC?.Widget) return Promise.resolve(w.SC);
  if (!apiPromise) {
    apiPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://w.soundcloud.com/player/api.js";
      s.async = true;
      s.onload = () => (w.SC?.Widget ? resolve(w.SC) : reject(new Error(tr("SoundCloud API не загрузился"))));
      s.onerror = () => {
        apiPromise = null;
        reject(new Error(tr("Не удалось подключиться к SoundCloud. Проверьте интернет")));
      };
      document.head.appendChild(s);
    });
  }
  return apiPromise;
}

function makeFrame(path: string): HTMLIFrameElement {
  const f = document.createElement("iframe");
  f.allow = "autoplay";
  f.tabIndex = -1;
  f.setAttribute("aria-hidden", "true");
  f.title = "SoundCloud";
  f.style.cssText = "position:fixed;left:-9999px;top:0;width:320px;height:120px;border:0;opacity:0;pointer-events:none";
  f.src =
    `https://w.soundcloud.com/player/?url=${encodeURIComponent(clipUrl(path))}` +
    "&auto_play=false&visual=false&show_comments=false&hide_related=true&show_user=false&show_teaser=false";
  document.body.appendChild(f);
  return f;
}

const scLevel = () => (muted.value ? 0 : Math.round(volume.value * 100));

function waitReady(SC: any, w: SCWidget, ms = 9000): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(navigator.onLine ? tr("Трек не найден или недоступен") : networkMessage())), ms);
    w.bind(SC.Widget.Events.READY, () => {
      clearTimeout(t);
      resolve();
    });
    w.bind(SC.Widget.Events.ERROR, () => {
      clearTimeout(t);
      reject(new Error(tr("SoundCloud не смог открыть трек")));
    });
  });
}

/** Проверяет, что трек существует и его можно встроить. Возвращает название, автора и длительность. */
export async function probeSoundCloud(path: string): Promise<ScInfo> {
  const SC = await loadApi();
  const frame = makeFrame(path);
  const w: SCWidget = SC.Widget(frame);
  try {
    await waitReady(SC, w);
    const s = await new Promise<any>((resolve) => {
      const t = setTimeout(() => resolve(null), 4000);
      w.getCurrentSound((x) => {
        clearTimeout(t);
        resolve(x);
      });
    });
    if (!s || !s.duration) throw new Error(tr("Трек недоступен для встраивания"));
    const duration = Math.floor(Number(s.duration) / 1000);
    if (duration < CLIP_MIN_SEC) throw new Error(tr("Трек слишком короткий"));
    const art = typeof s.artwork_url === "string" ? s.artwork_url.replace("-large", "-t200x200") : null;
    artMap[path] = art && art.startsWith("https://") ? art : null;
    return {
      path,
      title: String(s.title ?? tr("Без названия")),
      artist: String(s.user?.username ?? ""),
      duration,
      artwork: art && art.startsWith("https://") ? art : null,
      permalink: clipUrl(path),
    };
  } finally {
    frame.remove();
  }
}

async function ensureHost(SC: any, path: string): Promise<Host> {
  if (!host) {
    const frame = makeFrame(path);
    const widget: SCWidget = SC.Widget(frame);
    const h: Host = { frame, widget, path, clip: null, silent: false, lastSeek: 0, onPlay: null };
    try {
      await waitReady(SC, widget);
    } catch (e) {
      frame.remove();
      throw e;
    }
    const E = SC.Widget.Events;
    widget.bind(E.PLAY, () => h.onPlay?.());
    widget.bind(E.PLAY_PROGRESS, (e) => {
      const c = h.clip;
      if (!c) return;
      const pos = Number(e?.currentPosition ?? 0);
      const inside = pos >= c.start * 1000 - 300 && pos < c.end * 1000;
      if (inside) {
        if (h.silent) {
          h.silent = false;
          widget.setVolume(scLevel());
        }
      } else if (Date.now() - h.lastSeek > 500) {
        h.lastSeek = Date.now();
        widget.seekTo(c.start * 1000); // начало или круг: возвращаемся к началу фрагмента
      }
    });
    widget.bind(E.FINISH, () => {
      if (!h.clip) return;
      widget.seekTo(h.clip.start * 1000);
      widget.play();
    });
    host = h;
    return h;
  }
  if (host.path !== path) {
    const h = host;
    const reloaded = new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(navigator.onLine ? tr("Трек не найден или недоступен") : networkMessage())), 9000);
      h.widget.load(clipUrl(path), {
        auto_play: false,
        visual: false,
        show_comments: false,
        hide_related: true,
        show_user: false,
        show_teaser: false,
        callback: () => {
          clearTimeout(t);
          resolve();
        },
      });
    });
    await reloaded;
    h.path = path;
  }
  return host;
}

async function playSc(id: string, c: ScClip, my: number): Promise<boolean> {
  loading.value = true;
  try {
    const SC = await loadApi();
    if (my !== token) return false;
    const h = await ensureHost(SC, c.path);
    if (my !== token) return false;
    h.clip = c;
    h.silent = true;
    h.lastSeek = Date.now();
    h.widget.setVolume(0);
    h.widget.seekTo(c.start * 1000);
    const started = new Promise<boolean>((resolve) => {
      const t = setTimeout(() => {
        h.onPlay = null;
        resolve(false);
      }, 5000);
      h.onPlay = () => {
        clearTimeout(t);
        h.onPlay = null;
        resolve(true);
      };
    });
    h.widget.play();
    const ok = await started;
    if (my !== token) return false;
    if (!ok) {
      stopSc(); // скорее всего, система запретила автозапуск без клика
      return false;
    }
    currentId.value = id;
    playing.value = true;
    return true;
  } catch {
    return false;
  } finally {
    if (my === token) loading.value = false;
  }
}

function stopSc() {
  loading.value = false;
  if (!host) return;
  host.clip = null;
  host.onPlay = null;
  try {
    host.widget.pause();
  } catch {
    /* виджет ещё не готов */
  }
}

watch([volume, muted], () => {
  if (session) session.master.gain.setTargetAtTime(masterLevel(), session.ctx.currentTime, 0.03);
  if (host && !host.silent) host.widget.setVolume(scLevel());
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ volume: volume.value, muted: muted.value }));
  } catch {
    /* хранилище недоступно, не страшно */
  }
});

// ---------------------------------------------------------------------------
// Данные с сервера
// ---------------------------------------------------------------------------
const map = reactive<Record<string, string | null>>({});
const fetchedAt = new Map<string, number>();
const queue = new Set<string>();
const TTL_MS = 60_000;
let flushTimer: ReturnType<typeof setTimeout> | undefined;

export const soundtrackOf = (userId?: string | null): string | null => (userId ? (map[userId] ?? null) : null);

async function fetchChunk(ids: string[]) {
  try {
    const { data, error } = await supabase.rpc("get_profile_soundtracks", { ids });
    if (error) throw error;
    const rows = (data ?? []) as { id: string; soundtrack: string | null }[];
    const got = new Set<string>();
    for (const r of rows) {
      got.add(r.id);
      map[r.id] = isValidTrackId(r.soundtrack) ? r.soundtrack : null; // неизвестное или битое не играем
    }
    for (const id of ids) if (!got.has(id)) map[id] = null;
  } catch {
    /* оставляем то, что уже известно */
    for (const id of ids) fetchedAt.delete(id);
  }
}

async function flush() {
  flushTimer = undefined;
  const ids = [...queue];
  queue.clear();
  for (let i = 0; i < ids.length; i += 200) await fetchChunk(ids.slice(i, i + 200));
}

/** Подгружает музыку профилей пачкой (для списков друзей и участников групп). Повторно не чаще раза в минуту. */
export function ensureSoundtracks(ids: (string | null | undefined)[]) {
  for (const id of ids) {
    if (!id) continue;
    const at = fetchedAt.get(id);
    if (at !== undefined && Date.now() - at < TTL_MS) continue;
    fetchedAt.set(id, Date.now());
    queue.add(id);
  }
  if (queue.size && !flushTimer) flushTimer = setTimeout(flush, 40);
}

export async function loadSoundtrack(userId: string) {
  fetchedAt.set(userId, Date.now());
  await fetchChunk([userId]);
}

export async function saveMySoundtrack(
  userId: string,
  trackId: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (trackId && !isValidTrackId(trackId)) return { ok: false, error: tr("Неизвестная мелодия") };
  const { error } = await supabase.rpc("save_my_soundtrack", { p_track: trackId });
  if (error) return { ok: false, error: error.message };
  map[userId] = trackId;
  fetchedAt.set(userId, Date.now());
  return { ok: true };
}