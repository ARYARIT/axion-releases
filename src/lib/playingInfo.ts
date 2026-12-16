import { ref, watch } from "vue";

const KEY = "nexus.showPlaying";
const SEP = " · ";
const NAMES: Record<string, string> = {
  forge: "Forge",
  fabric: "Fabric",
  neoforge: "NeoForge",
  quilt: "Quilt",
  rust: "Horizon",
};
const TINTS: Record<string, string> = {
  Forge: "#6f93c9",
  Fabric: "#dbb69b",
  NeoForge: "#e8913a",
  Quilt: "#b27be0",
  Horizon: "#df6055",
};
const LABELS = new Set(Object.values(NAMES));

function readFlag() {
  try {
    return localStorage.getItem(KEY) !== "0";
  } catch {
    return true;
  }
}

export const showPlaying = ref(readFlag());

watch(showPlaying, (v) => {
  try {
    localStorage.setItem(KEY, v ? "1" : "0");
  } catch {}
});

export type PlayingInfo = { name: string; mc: string; loader: string };
type PackInfo = { name: string; mc_version: string; loader: string };

export const loaderLabel = (loader: string) => NAMES[loader] ?? loader;
export const loaderTint = (label: string) => TINTS[label] ?? "var(--accent)";

export function formatPlaying(p: PackInfo): string {
  return [p.name, p.mc_version, loaderLabel(p.loader)].join(SEP);
}

export function parsePlaying(raw: string | null | undefined): PlayingInfo | null {
  if (!raw) return null;
  const parts = raw.split(SEP);
  if (parts.length >= 3) {
    const loader = parts[parts.length - 1];
    const mc = parts[parts.length - 2];
    if (LABELS.has(loader) && /^\d+\.\d+(\.\d+)?$/.test(mc)) {
      return { name: parts.slice(0, -2).join(SEP), mc, loader };
    }
  }
  return { name: raw, mc: "", loader: "" };
}