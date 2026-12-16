import { reactive, watch } from "vue";
import "../styles/appearance.css";

export type SidebarStyle = "normal" | "hover";
export type SidebarPos = "left" | "right";
export type BgType = "particles" | "image" | "video" | "none";

export type Theme = {
  id: string;
  name: string;
  accent: string;
  bg: string;
  panel: string;
  line: string;
  deep: string;
};

export const THEMES: Theme[] = [
  { id: "nexus", name: "Axion", accent: "#ef762d", bg: "#101314", panel: "#151d1a", line: "#2e3a33", deep: "#080a0a" },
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
  lang: "ru",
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
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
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

function hexToHsl(hex: string): [number, number, number] {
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

function hslToHex(h: number, s: number, l: number) {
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

function ink(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#1b130e" : "#ffffff";
}

function applyAccentScale(accent: string) {
  const [h, s, l] = hexToHsl(accent);
  for (let k = 1; k <= 5; k++) {
    setVar(`--ac-up${k}`, hslToHex(h, s, Math.min(0.97, l + 0.05 * k)));
  }
  for (let k = 1; k <= 10; k++) {
    const L = Math.max(0.02, l - 0.05 * k);
    setVar(`--ac-dn${k}`, hslToHex(h, L < 0.35 ? s * 0.85 : s, L));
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

export const MAIN_DEFAULTS = {
  discordRpc: true,
  javaPath: "",
  ramOverride: false,
  ramMin: 1024,
  ramMax: 4096,
  jvmArgs: "",
};

export const mainSettings = reactive({ ...MAIN_DEFAULTS, dataDir: "" });

export async function loadMain() {
  const s = await mainApi()?.get();
  if (s) Object.assign(mainSettings, s);
}

export async function setMain(patch: Partial<typeof mainSettings>) {
  Object.assign(mainSettings, patch);
  await mainApi()?.set(patch);
}

export async function resetAll() {
  Object.assign(ui, DEFAULTS);
  await setMain({ ...MAIN_DEFAULTS });
}