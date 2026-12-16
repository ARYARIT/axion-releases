import { app, BrowserWindow, dialog, ipcMain, protocol, shell } from "electron";
import type { OpenDialogOptions } from "electron";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { Readable } from "node:stream";
import { discord } from "./discord";
import { scheduleMove } from "./dataDir";

export type MainSettings = {
  discordRpc: boolean;
  javaPath: string;
  ramOverride: boolean;
  ramMin: number;
  ramMax: number;
  jvmArgs: string;
};

const DEFAULTS: MainSettings = {
  discordRpc: true,
  javaPath: "",
  ramOverride: false,
  ramMin: 1024,
  ramMax: 4096,
  jvmArgs: "",
};

const settingsFile = () => path.join(app.getPath("userData"), "launcher-settings.json");
const assetsDir = () => path.join(app.getPath("userData"), "assets");
export const MAIN_DEFAULTS: MainSettings = DEFAULTS;

export function getMainSettings(): MainSettings {
  try {
    return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), "utf8")) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function resolveMemory(packMin: number, packMax: number) {
  const s = getMainSettings();
  return s.ramOverride ? { min: s.ramMin, max: s.ramMax } : { min: packMin, max: packMax };
}

export function extraJvmArgs(): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  const text = getMainSettings().jvmArgs;
  while ((m = re.exec(text))) out.push(m[1] ?? m[2]);
  return out.filter((a) => !/^-Xm[sx]/.test(a));
}

export function customJavaPath() {
  return getMainSettings().javaPath.trim();
}

export function probeTarget(p: string) {
  if (process.platform === "win32" && /javaw\.exe$/i.test(p)) {
    const alt = p.replace(/javaw\.exe$/i, "java.exe");
    if (fs.existsSync(alt)) return alt;
  }
  return p;
}

function save(patch: Partial<MainSettings>) {
  const next = { ...getMainSettings(), ...patch };
  fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2));
  return next;
}
const MIME: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".mp4": "video/mp4", ".webm": "video/webm",
  ".ttf": "font/ttf", ".otf": "font/otf", ".woff": "font/woff", ".woff2": "font/woff2",
};
export function registerSettingsScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: "nexus-asset",
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true, corsEnabled: true },
    },
  ]);
}

function serveAsset(req: Request): Response {
  const name = path.basename(decodeURIComponent(new URL(req.url).pathname));
  const full = path.join(assetsDir(), name);
  if (!fs.existsSync(full)) return new Response("", { status: 404 });
  const size = fs.statSync(full).size;
  const type = MIME[path.extname(name).toLowerCase()] ?? "application/octet-stream";
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get("range") ?? "");
  if (m) {
    const start = m[1] ? parseInt(m[1]) : 0;
    const end = m[2] ? Math.min(parseInt(m[2]), size - 1) : size - 1;
    const body = Readable.toWeb(fs.createReadStream(full, { start, end })) as ReadableStream;
    return new Response(body, {
      status: 206,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Content-Type": type,
        "Content-Range": `bytes ${start}-${end}/${size}`,
        "Content-Length": String(end - start + 1),
        "Accept-Ranges": "bytes",
      },
    });
  }
  const body = Readable.toWeb(fs.createReadStream(full)) as ReadableStream;
  return new Response(body, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Content-Type": type,
      "Content-Length": String(size),
      "Accept-Ranges": "bytes",
    },
  });
}

const FILTERS = {
  image: [{ name: "Изображения", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
  video: [{ name: "Видео", extensions: ["mp4", "webm"] }],
  font: [{ name: "Шрифты", extensions: ["ttf", "otf", "woff", "woff2"] }],
};

function openDialog(opts: OpenDialogOptions) {
  const win = BrowserWindow.getFocusedWindow();
  return win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts);
}
export function registerSettingsIpc() {
  protocol.handle("nexus-asset", serveAsset);
  discord.setEnabled(getMainSettings().discordRpc);

  ipcMain.handle("settings:get", () => ({ ...getMainSettings(), dataDir: app.getPath("userData") }));

  ipcMain.handle("settings:set", (_e, p: Partial<MainSettings>) => {
    const clean: Partial<MainSettings> = {};
    if (typeof p.discordRpc === "boolean") clean.discordRpc = p.discordRpc;
    if (typeof p.javaPath === "string") clean.javaPath = p.javaPath;
    if (typeof p.ramOverride === "boolean") clean.ramOverride = p.ramOverride;
    if (Number.isFinite(p.ramMin)) clean.ramMin = Math.max(256, Math.round(p.ramMin!));
    if (Number.isFinite(p.ramMax)) clean.ramMax = Math.max(512, Math.round(p.ramMax!));
    if (typeof p.jvmArgs === "string") clean.jvmArgs = p.jvmArgs.trim();
    const merged = { ...getMainSettings(), ...clean };
    if (merged.ramMax < merged.ramMin) clean.ramMax = merged.ramMin;
    const next = save(clean);
    if ("discordRpc" in clean) discord.setEnabled(next.discordRpc);
    return next;
  });

  ipcMain.handle("discord:presence", (_e, p) => discord.update(p ?? null));

  ipcMain.handle("settings:pick-asset", async (_e, kind: keyof typeof FILTERS) => {
    if (!FILTERS[kind]) return null;
    const r = await openDialog({ properties: ["openFile"], filters: FILTERS[kind] });
    if (r.canceled || !r.filePaths[0]) return null;
    fs.mkdirSync(assetsDir(), { recursive: true });
    const prefix = kind === "font" ? "font-" : "bg-";
    for (const f of fs.readdirSync(assetsDir())) {
      if (f.startsWith(prefix)) {
        try {
          fs.rmSync(path.join(assetsDir(), f), { force: true });
        } catch {}
      }
    }
    const name = `${prefix}${Date.now()}${path.extname(r.filePaths[0]).toLowerCase()}`;
    fs.copyFileSync(r.filePaths[0], path.join(assetsDir(), name));
    return { name };
  });

  ipcMain.handle("settings:pick-dir", async () => {
    const r = await openDialog({ properties: ["openDirectory", "createDirectory"] });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });

  ipcMain.handle("settings:pick-java", async () => {
    const r = await openDialog({
      properties: ["openFile"],
      filters: process.platform === "win32" ? [{ name: "java / javaw", extensions: ["exe"] }] : [],
    });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });

  ipcMain.handle("settings:check-java", (_e, p: string) =>
    new Promise((resolve) => {
      const target = p ? probeTarget(p) : "java";
      execFile(target, ["-version"], { timeout: 8000, windowsHide: true }, (err, _out, stderr) => {
        const text = String(stderr ?? "");
        if (err || !/version/i.test(text)) {
          resolve({ ok: false, text: p ? "Не удалось запустить этот файл" : "Системная Java не найдена" });
          return;
        }
        const line = text.split(/\r?\n/)[0].trim();
        const bit = /64-Bit/i.test(text) ? "64-бит" : "32-бит";
        resolve({ ok: true, text: `${line} (${bit})` });
      });
    }),
  );

  ipcMain.handle("settings:open-data", () => shell.openPath(app.getPath("userData")));

  ipcMain.handle("settings:move-data", (_e, dir: string) => {
    try {
      const from = path.resolve(app.getPath("userData"));
      const to = path.resolve(dir);
      if (to === from) return { ok: false, error: "Это текущая папка" };
      const rel = path.relative(from, to);
      if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
        return { ok: false, error: "Нельзя переносить внутрь текущей папки данных" };
      }
      if (fs.existsSync(to) && fs.readdirSync(to).length > 0) {
        return { ok: false, error: "Выбери пустую папку" };
      }
      fs.mkdirSync(to, { recursive: true });
      fs.accessSync(to, fs.constants.W_OK);
      scheduleMove(to);
      app.relaunch();
      app.exit(0);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  });
}