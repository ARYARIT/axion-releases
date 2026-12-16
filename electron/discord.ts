// pnpm add @xhayper/discord-rpc
// В .env нужен DISCORD_CLIENT_ID (приложение создаётся на discord.com/developers/applications,
// в Rich Presence → Art Assets загрузи картинки с ключами: axion_logo, icon_idle, icon_fabric, icon_forge, icon_neoforge, icon_quilt).
import { Client } from "@xhayper/discord-rpc";

export type Presence = {
  details: string;
  state?: string;
  startedAt?: number;
  largeImage?: string;
  largeText?: string;
  smallImage?: string;
  smallText?: string;
};

const CLIENT_ID = "1561484352540381235";

let client: Client | null = null;
let ready = false;
let enabled = false;
let last: Presence | null = null;

function push() {
  if (!client || !ready || !enabled || !client.user) return;
  if (!last) {
    client.user.clearActivity().catch(() => {});
    return;
  }
  client.user
    .setActivity({
      details: last.details,
      state: last.state,
      startTimestamp: last.startedAt ? new Date(last.startedAt) : undefined,
      largeImageKey: last.largeImage ?? "axion_logo",
      largeImageText: last.largeText ?? "Axion Launcher",
      smallImageKey: last.smallImage,
      smallImageText: last.smallText,
      instance: false,
    })
    .catch(() => {});
}

async function connect() {
  if (!CLIENT_ID || client) return;
  const c = new Client({ clientId: CLIENT_ID });
  client = c;
  c.on("ready", () => {
    ready = true;
    push();
  });
  try {
    await c.login();
  } catch {
    // Discord не запущен: попробуем снова при следующем обновлении статуса
    client = null;
    ready = false;
  }
}

function disconnect() {
  if (client) {
    client.user?.clearActivity().catch(() => {});
    client.destroy().catch(() => {});
  }
  client = null;
  ready = false;
}

export const discord = {
  setEnabled(on: boolean) {
    enabled = on;
    if (on) connect().then(push);
    else disconnect();
  },
  update(p: Presence | null) {
    last = p;
    if (enabled && !client) connect();
    push();
  },
};