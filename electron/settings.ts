import { app, BrowserWindow, dialog, ipcMain, protocol, shell } from "electron";
import type { OpenDialogOptions } from "electron";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { Readable } from "node:stream";
import { discord } from "./discord";
import { scheduleMove } from "./dataDir";
import { isLang, translate, type Params } from "../src/locales/build";

// что делать с окном лаунчера, когда запустилась игра
export type GameStartAction = "keep" | "tray" | "close";

export type MainSettings = {
  discordRpc: boolean;
  rpcYield: boolean; // не перебивать Discord-статус мода из сборки (GTNH и т.п.)
  javaPath: string;
  ramOverride: boolean;
  ramMin: number;
  ramMax: number;
  jvmArgs: string;
  onGameStart: GameStartAction;
  autoStart: boolean; // автозапуск вместе с системой (сразу в трей)
  autoConnect: boolean; // сразу заходить на сервер при запуске игры
  serverAddress: string; // host или host:port
  lang: string;
};

const DEFAULTS: MainSettings = {
  discordRpc: true,
  rpcYield: true,
  javaPath: "",
  ramOverride: false,
  ramMin: 1024,
  ramMax: 4096,
  jvmArgs: "",
  onGameStart: "keep",
  autoStart: false,
  autoConnect: false,
  serverAddress: "",
  lang: "ru",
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

export function tr(key: string, params?: Params): string {
  return translate(getMainSettings().lang, key, params);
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

// ---------- Авто-подключение к серверу ----------
export function parseServerAddress(raw: string): { host: string; port: number | null } | null {
  const m = /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*)(?::(\d{1,5}))?$/i.exec(raw.trim());
  if (!m) return null;
  const port = m[2] ? Number(m[2]) : null;
  if (port !== null && (port < 1 || port > 65535)) return null;
  return { host: m[1], port };
}

// Аргументы игры для прямого входа на сервер. Добавь их к аргументам игры в game:play.
// 1.20+ понимает --quickPlayMultiplayer, старые версии: --server / --port.
export function quickPlayArgs(mcVersion: string): string[] {
  const s = getMainSettings();
  if (!s.autoConnect) return [];
  const addr = parseServerAddress(s.serverAddress);
  if (!addr) return [];
  const [first = 1, minor = 0] = mcVersion.split(".").map(Number);
  const modern = first >= 26 || (first === 1 && minor >= 20);
  if (modern) return ["--quickPlayMultiplayer", `${addr.host}:${addr.port ?? 25565}`];
  return ["--server", addr.host, ...(addr.port ? ["--port", String(addr.port)] : [])];
}

// ---------- Автозапуск ----------
export const LOGIN_ARGS = ["--hidden"];
const autoStartSupported = () => app.isPackaged && (process.platform === "win32" || process.platform === "darwin");

function applyAutoStart(enabled: boolean) {
  if (!autoStartSupported()) return; // в dev запустился бы голый electron.exe
  app.setLoginItemSettings({ openAtLogin: enabled, args: LOGIN_ARGS });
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

const getFilters = () => ({
  image: [{ name: tr("Изображения"), extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
  video: [{ name: tr("Видео"), extensions: ["mp4", "webm"] }],
  font: [{ name: tr("Шрифты"), extensions: ["ttf", "otf", "woff", "woff2"] }],
});

function openDialog(opts: OpenDialogOptions) {
  const win = BrowserWindow.getFocusedWindow();
  return win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts);
}
export function registerSettingsIpc() {
  protocol.handle("nexus-asset", serveAsset);
  discord.setEnabled(getMainSettings().discordRpc);

  ipcMain.handle("settings:get", () => {
    const s = getMainSettings();
    // реальное состояние берём из системы: пользователь мог выключить автозапуск в диспетчере задач
    const autoStart = autoStartSupported() ? app.getLoginItemSettings({ args: LOGIN_ARGS }).openAtLogin : s.autoStart;
    return { ...s, autoStart, autoStartAvailable: autoStartSupported(), dataDir: app.getPath("userData") };
  });

  ipcMain.handle("settings:set", (_e, p: Partial<MainSettings>) => {
    const clean: Partial<MainSettings> = {};
    if (typeof p.discordRpc === "boolean") clean.discordRpc = p.discordRpc;
    if (typeof p.rpcYield === "boolean") clean.rpcYield = p.rpcYield;
    if (typeof p.javaPath === "string") clean.javaPath = p.javaPath;
    if (typeof p.ramOverride === "boolean") clean.ramOverride = p.ramOverride;
    if (Number.isFinite(p.ramMin)) clean.ramMin = Math.max(256, Math.round(p.ramMin!));
    if (Number.isFinite(p.ramMax)) clean.ramMax = Math.max(512, Math.round(p.ramMax!));
    if (typeof p.jvmArgs === "string") clean.jvmArgs = p.jvmArgs.trim();
    if (p.onGameStart === "keep" || p.onGameStart === "tray" || p.onGameStart === "close") clean.onGameStart = p.onGameStart;
    if (typeof p.autoStart === "boolean") clean.autoStart = p.autoStart;
    if (typeof p.autoConnect === "boolean") clean.autoConnect = p.autoConnect;
    if (isLang(p.lang)) clean.lang = p.lang;
    if (typeof p.serverAddress === "string") {
      const a = p.serverAddress.trim();
      if (!a || parseServerAddress(a)) clean.serverAddress = a;
    }
    const merged = { ...getMainSettings(), ...clean };
    if (merged.ramMax < merged.ramMin) clean.ramMax = merged.ramMin;
    const next = save(clean);
    if ("discordRpc" in clean) discord.setEnabled(next.discordRpc);
    if ("autoStart" in clean) applyAutoStart(next.autoStart);
    return next;
  });

  ipcMain.handle("discord:presence", (_e, p) => discord.update(p ?? null));

  ipcMain.handle("settings:pick-asset", async (_e, kind: "image" | "video" | "font") => {
    const filters = getFilters();
    if (!filters[kind]) return null;
    const r = await openDialog({ properties: ["openFile"], filters: filters[kind] });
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
          resolve({ ok: false, text: p ? tr("Не удалось запустить этот файл") : tr("Системная Java не найдена") });
          return;
        }
        const line = text.split(/\r?\n/)[0].trim();
        const bit = /64-Bit/i.test(text) ? tr("64-бит") : tr("32-бит");
        resolve({ ok: true, text: `${line} (${bit})` });
      });
    }),
  );

  ipcMain.handle("settings:open-data", () => shell.openPath(app.getPath("userData")));

  ipcMain.handle("settings:move-data", (_e, dir: string) => {
    try {
      const from = path.resolve(app.getPath("userData"));
      const to = path.resolve(dir);
      if (to === from) return { ok: false, error: tr("Это текущая папка") };
      const rel = path.relative(from, to);
      if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
        return { ok: false, error: tr("Нельзя переносить внутрь текущей папки данных") };
      }
      if (fs.existsSync(to) && fs.readdirSync(to).length > 0) {
        return { ok: false, error: tr("Выбери пустую папку") };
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