import { reactive, watch } from "vue";
import "../styles/appearance.css";
import { detectLang, isLang } from "../locales/build";

export type SidebarStyle = "normal" | "hover";
export type SidebarPos = "left" | "right";
export type BgType = "particles" | "image" | "video" | "none";

export type Theme = {
  id: string;
  name: string;
  accent: string;
  bg: string;
  panel?: string;
  line?: string;
  deep?: string;
};

export const THEMES: Theme[] = [
  { id: "nexus", name: "Axion", accent: "#ef762d", bg: "#10090b" },
  { id: "ocean", name: "Океан", accent: "#3fa7ff", bg: "#08111a", panel: "#0f1b28", line: "#1f3550", deep: "#04080d" },
  { id: "forest", name: "Лес", accent: "#5fbf5a", bg: "#0b130c", panel: "#121e13", line: "#25402a", deep: "#050a05" },
  { id: "violet", name: "Фиолет", accent: "#a566ff", bg: "#120b1a", panel: "#1b1226", line: "#3a2556", deep: "#08040d" },
  { id: "crimson", name: "Алый", accent: "#e5484d", bg: "#140a0b", panel: "#1f1112", line: "#4a2123", deep: "#080404" },
  { id: "graphite", name: "Графит", accent: "#8fa3b8", bg: "#0e1012", panel: "#171a1d", line: "#2c3238", deep: "#060708" },
];

export const FONTS = [
  { id: "default", name: "Как сейчас", css: "" },
  { id: "segoe", name: "Segoe UI", css: '"Segoe UI", system-ui, sans-serif' },
  { id: "arial", name: "Arial", css: "Arial, Helvetica, sans-serif" },
  { id: "verdana", name: "Verdana", css: "Verdana, Geneva, sans-serif" },
  { id: "tahoma", name: "Tahoma", css: "Tahoma, Geneva, sans-serif" },
  { id: "georgia", name: "Georgia", css: "Georgia, serif" },
  { id: "consolas", name: "Consolas (моноширинный)", css: 'Consolas, "Courier New", monospace' },
];

const KEY = "nexus.ui.v1";

const DEFAULTS = {
  lang: detectLang() as string,
  theme: "nexus",
  customAccent: "",
  sidebarStyle: "normal" as SidebarStyle,
  sidebarPos: "left" as SidebarPos,
  bgType: "particles" as BgType,
  bgFile: "",
  bgDim: 45,
  radius: 0,
  font: "default",
  fontFile: "",
  streamer: false,
};
export type UiSettings = typeof DEFAULTS;

function load(): UiSettings {
  try {
    const v = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
    if (!isLang(v.lang)) v.lang = DEFAULTS.lang;
    return v;
  } catch {
    return { ...DEFAULTS };
  }
}

export const ui = reactive<UiSettings>(load());

export function resetAppearance() {
  const keep = { lang: ui.lang, streamer: ui.streamer };
  Object.assign(ui, DEFAULTS, keep);
}

export const bgUrl = (name: string) => `nexus-asset://file/${encodeURIComponent(name)}`;

function setVar(name: string, value?: string) {
  const s = document.documentElement.style;
  if (value) s.setProperty(name, value);
  else s.removeProperty(name);
}

export function hexToHsl(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return [h, s, l];
}

export function hslToHex(h: number, s: number, l: number) {
  const hue = (p: number, q: number, t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  let r = l, g = l, b = l;
  if (s !== 0) {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue(p, q, h + 1 / 3);
    g = hue(p, q, h);
    b = hue(p, q, h - 1 / 3);
  }
  const x = (v: number) => Math.round(v * 255).toString(16).padStart(2, "0");
  return `#${x(r)}${x(g)}${x(b)}`;
}

export function ink(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#1b130e" : "#ffffff";
}

// светлые (--ac-up1..5) и тёмные (--ac-dn1..10) оттенки акцента
export function accentScale(accent: string): Record<string, string> {
  const [h, s, l] = hexToHsl(accent);
  const out: Record<string, string> = {};
  for (let k = 1; k <= 5; k++) {
    out[`--ac-up${k}`] = hslToHex(h, s, Math.min(0.97, l + 0.05 * k));
  }
  for (let k = 1; k <= 10; k++) {
    const L = Math.max(0.02, l - 0.05 * k);
    out[`--ac-dn${k}`] = hslToHex(h, L < 0.35 ? s * 0.85 : s, L);
  }
  return out;
}

function applyAccentScale(accent: string) {
  for (const [name, value] of Object.entries(accentScale(accent))) setVar(name, value);
}

// ---------- Режим стримера: автоматически скрываем почты и пути везде ----------
// Элементы с классом .sensitive скрываются всегда; всё, что похоже на почту или путь к папке,
// помечается атрибутом data-sens автоматически (в любом компоненте).
const EMAIL_RE = /[^\s@<>()]+@[^\s@<>()]+\.[A-Za-z]{2,}/;
const PATH_RE = /(^|[\s"'(])([A-Za-z]:[\\/]|\/(Users|home)\/|~\/)/;
let sensObserver: MutationObserver | null = null;
let sensRaf = 0;

function clearSens() {
  document.querySelectorAll("[data-sens]").forEach((el) => el.removeAttribute("data-sens"));
}

function scanSensitive() {
  if (!document.body) return;
  clearSens();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const t = node.nodeValue ?? "";
    if (t.length < 4 || !(EMAIL_RE.test(t) || PATH_RE.test(t))) continue;
    const el = node.parentElement;
    if (el && !el.closest("script,style,textarea")) el.setAttribute("data-sens", "1");
  }
}

function syncStreamerScan() {
  if (!document.body) {
    document.addEventListener("DOMContentLoaded", syncStreamerScan, { once: true });
    return;
  }
  if (ui.streamer) {
    if (!sensObserver) {
      sensObserver = new MutationObserver(() => {
        cancelAnimationFrame(sensRaf);
        sensRaf = requestAnimationFrame(scanSensitive);
      });
      sensObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
    }
    scanSensitive();
  } else if (sensObserver) {
    sensObserver.disconnect();
    sensObserver = null;
    clearSens();
  }
}

export function applyUi() {
  const root = document.documentElement;
  const th = THEMES.find((t) => t.id === ui.theme) ?? THEMES[0];
  const accent = /^#[0-9a-fA-F]{6}$/.test(ui.customAccent) ? ui.customAccent : th.accent;
  setVar("--accent", accent);
  setVar("--accent-ink", ink(accent));
  setVar("--bg", th.bg);
  setVar("--panel", th.panel);
  setVar("--line", th.line);
  setVar("--bg-deep", th.deep);
  applyAccentScale(accent);
  setVar("--deco", th.id === "nexus" && !ui.customAccent ? undefined : accent);

  setVar("--radius", `${ui.radius}px`);
  root.dataset.rounded = ui.radius > 0 ? "1" : "0";
  root.classList.toggle("streamer", ui.streamer);
  root.dataset.sidebar = ui.sidebarStyle;
  root.dataset.sidebarPos = ui.sidebarPos;
  root.dataset.bg = ui.bgType;
  syncStreamerScan();

  let css = FONTS.find((f) => f.id === ui.font)?.css ?? "";
  let el = document.getElementById("nexus-font") as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = "nexus-font";
    document.head.appendChild(el);
  }
  if (ui.font === "custom" && ui.fontFile) {
    el.textContent = `@font-face{font-family:"AxionCustom";src:url("${bgUrl(ui.fontFile)}");font-display:block}`;
    css = '"AxionCustom", sans-serif';
  } else {
    el.textContent = "";
  }
  setVar("--app-font", css || undefined);
  root.dataset.font = css ? "custom" : "default";
}

applyUi();
watch(
  ui,
  () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(ui));
    } catch {}
    applyUi();
  },
  { deep: true },
);

export const mainApi = () => (window as any).settingsApi as any | undefined;

export type GameStartAction = "keep" | "tray" | "close";

export const MAIN_DEFAULTS = {
  discordRpc: true,
  rpcYield: true,
  javaPath: "",
  ramOverride: false,
  ramMin: 1024,
  ramMax: 4096,
  jvmArgs: "",
  onGameStart: "keep" as GameStartAction,
  autoStart: false,
  autoConnect: false,
  serverAddress: "",
};

export const mainSettings = reactive({ ...MAIN_DEFAULTS, dataDir: "", autoStartAvailable: true });

// host или host:port (то же правило, что и в electron/settings.ts)
export const isValidServerAddress = (v: string) => {
  const m = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::(\d{1,5}))?$/i.exec(v.trim());
  return !!m && (!m[1] || (Number(m[1]) >= 1 && Number(m[1]) <= 65535));
};

// Быстрые наборы аргументов JVM. -Xms/-Xmx сюда не входят: память задаётся ползунками.
export const JVM_PRESETS = [
  {
    id: "default",
    name: "Авто",
    hint: "Лаунчер сам подставляет оптимизированные аргументы G1 (как «Оптимизация фризов»)",
    args: "",
  },
  {
    id: "none",
    name: "Без аргументов",
    hint: "Настройки Java по умолчанию, без оптимизации сборщика мусора",
    args: "-Dnexus.jvmdefault=1",
  },
  {
    id: "smooth",
    name: "Оптимизация фризов",
    hint: "G1GC с короткими паузами сборщика мусора, меньше микрофризов на больших сборках",
    args:
      "-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:+UnlockExperimentalVMOptions -XX:+DisableExplicitGC -XX:G1NewSizePercent=30 -XX:G1MaxNewSizePercent=40 -XX:G1HeapRegionSize=8M -XX:G1ReservePercent=20 -XX:G1HeapWastePercent=5 -XX:G1MixedGCCountTarget=4 -XX:InitiatingHeapOccupancyPercent=15 -XX:G1MixedGCLiveThresholdPercent=90 -XX:G1RSetUpdatingPauseTimePercent=5 -XX:SurvivorRatio=32 -XX:+PerfDisableSharedMem -XX:MaxTenuringThreshold=1",
  },
  {
    id: "lowram",
    name: "Для слабых ПК",
    hint: "Low RAM: компактнее по памяти и потокам, но возможны короткие подвисания",
    args: "-XX:+UseSerialGC -XX:MinHeapFreeRatio=10 -XX:MaxHeapFreeRatio=30 -XX:ReservedCodeCacheSize=128M -XX:+PerfDisableSharedMem",
  },
];

export async function loadMain() {
  const s = await mainApi()?.get();
  if (s) Object.assign(mainSettings, s);
}

export async function setMain(patch: Partial<typeof mainSettings>) {
  Object.assign(mainSettings, patch);
  await mainApi()?.set(patch);
}

export async function resetAll() {
  const keep = { lang: ui.lang };
  Object.assign(ui, DEFAULTS, keep);
  await setMain({ ...MAIN_DEFAULTS });
}