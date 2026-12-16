import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "./supabase";

type Dim = "overworld" | "nether" | "end" | "other";
type Pos = { x: number; y: number; z: number; dim: Dim; key: string; at: number };

export type SharedFriend = { id: string; name: string; x: number; y: number; z: number; dim: Dim };
export type SharedBeacon = { name: string; x: number; y: number; z: number; dim: Dim };
export type SyncRequest = { share?: boolean; beacon?: SharedBeacon };
export type SyncResult = { ok: true; friends: SharedFriend[]; beacons: SharedBeacon[]; shared: boolean; sent: boolean };

const DIMS: Dim[] = ["overworld", "nether", "end", "other"];
const STALE_MS = 40 * 1000;
const PUSH_MS = 3000;
const KEEPALIVE_MS = 15 * 1000;
const RELOAD_EVERY = 10;

let uid: string | null = null;
let nameOf: ((id: string) => string | null) | null = null;
let hidden = false;
let share = true;
let channel: RealtimeChannel | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let ticks = 0;
let mine: { key: string; dim: Dim } | null = null;
let lastSent: { x: number; y: number; z: number; dim: Dim; key: string; at: number } | null = null;
let remoteOn = false;
let inbox: SharedBeacon[] = [];
const positions = new Map<string, Pos>();

const dimOf = (v: unknown): Dim => (DIMS.includes(v as Dim) ? (v as Dim) : "other");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

function keyOf(world: unknown): string {
  const w = typeof world === "string" ? world.trim().toLowerCase() : "";
  if (!w.includes(".")) return "";
  if (/^(127\.0\.0\.1|localhost|0\.0\.0\.0)(_|$)/.test(w)) return "";
  return w;
}

function readRow(n: any): Pos | null {
  const x = num(n?.x);
  const y = num(n?.y);
  const z = num(n?.z);
  if (x == null || y == null || z == null || typeof n?.user_id !== "string") return null;
  return { x, y, z, dim: dimOf(n.dim), key: String(n.world_key ?? ""), at: new Date(n.updated_at ?? Date.now()).getTime() };
}

async function loadAll() {
  if (!uid) return;
  const { data, error } = await supabase.from("game_positions").select("*");
  if (error) return;
  positions.clear();
  for (const row of data ?? []) {
    const p = readRow(row);
    if (p && row.user_id !== uid) positions.set(row.user_id, p);
  }
}

async function clearRemote() {
  if (!uid || !remoteOn) return;
  remoteOn = false;
  lastSent = null;
  await supabase.from("game_positions").delete().eq("user_id", uid);
}

async function tick() {
  if (!uid) return;
  ticks++;
  if (ticks % RELOAD_EVERY === 0) void loadAll();
  let snap: any = null;
  try {
    snap = await (window as any).perfApi?.get();
  } catch {
    snap = null;
  }
  const g = snap && snap.running && snap.game ? snap.game : null;
  if (!g) {
    mine = null;
    await clearRemote();
    return;
  }
  const key = keyOf(g.world);
  const dim = dimOf(g.dim);
  mine = { key, dim };
  if (hidden || !share || !key) {
    await clearRemote();
    return;
  }
  const now = Date.now();
  const moved =
    !lastSent ||
    lastSent.key !== key ||
    lastSent.dim !== dim ||
    Math.hypot(g.x - lastSent.x, g.z - lastSent.z) >= 2 ||
    Math.abs(g.y - lastSent.y) >= 2;
  if (!moved && lastSent && now - lastSent.at < KEEPALIVE_MS) return;
  lastSent = { x: g.x, y: g.y, z: g.z, dim, key, at: now };
  remoteOn = true;
  await supabase.from("game_positions").upsert({
    user_id: uid,
    world_key: key,
    dim,
    x: g.x,
    y: g.y,
    z: g.z,
    updated_at: new Date(now).toISOString(),
  });
}

function start(id: string, lookup: (id: string) => string | null) {
  if (uid === id) return;
  stop();
  uid = id;
  nameOf = lookup;
  void loadAll();
  timer = setInterval(() => void tick(), PUSH_MS);
  channel = supabase
    .channel(`nexus-gameshare-${id}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "game_positions" }, (p) => {
      if (p.eventType === "DELETE") {
        const old = (p.old as { user_id?: string }) ?? {};
        if (old.user_id) positions.delete(old.user_id);
        return;
      }
      const row = p.new as { user_id?: string };
      if (!row?.user_id || row.user_id === uid) return;
      const pos = readRow(row);
      if (pos) positions.set(row.user_id, pos);
    })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "game_beacons" }, (p) => {
      const n = p.new as { sender?: string; world_key?: string; name?: string; dim?: string; x?: number; y?: number; z?: number };
      if (!n || n.sender === uid || !n.sender) return;
      const who = nameOf?.(n.sender);
      if (!who || !mine || !mine.key || mine.key !== n.world_key) return;
      const x = num(n.x);
      const y = num(n.y);
      const z = num(n.z);
      if (x == null || y == null || z == null) return;
      inbox.push({ name: `${who}: ${String(n.name || "Маяк")}`.slice(0, 32), x, y, z, dim: dimOf(n.dim) });
      if (inbox.length > 10) inbox.shift();
    })
    .subscribe();
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  const ch = channel;
  channel = null;
  const old = uid;
  if (old && remoteOn) void supabase.from("game_positions").delete().eq("user_id", old);
  uid = null;
  nameOf = null;
  mine = null;
  lastSent = null;
  remoteOn = false;
  inbox = [];
  positions.clear();
  if (ch) void supabase.removeChannel(ch);
}

function setHidden(v: boolean) {
  if (hidden === v) return;
  hidden = v;
  if (v) void clearRemote();
}

async function sync(req: SyncRequest | undefined): Promise<SyncResult> {
  if (typeof req?.share === "boolean" && req.share !== share) {
    share = req.share;
    if (!share) void clearRemote();
  }
  let sent = false;
  const b = req?.beacon;
  if (uid && b && mine && mine.key && !hidden) {
    const x = num(b.x);
    const y = num(b.y);
    const z = num(b.z);
    if (x != null && y != null && z != null) {
      const { error } = await supabase.from("game_beacons").insert({
        sender: uid,
        world_key: mine.key,
        name: String(b.name || "Маяк").slice(0, 32),
        dim: dimOf(b.dim),
        x: Math.floor(x),
        y: Math.floor(y),
        z: Math.floor(z),
      });
      sent = !error;
    }
  }
  const friends: SharedFriend[] = [];
  const now = Date.now();
  if (mine && mine.key && !hidden) {
    for (const [id, p] of positions) {
      if (p.key !== mine.key || now - p.at > STALE_MS) continue;
      const name = nameOf?.(id);
      if (!name) continue;
      friends.push({ id, name, x: p.x, y: p.y, z: p.z, dim: p.dim });
    }
  }
  const beacons = inbox;
  inbox = [];
  return { ok: true, friends, beacons, shared: share && !hidden && !!mine && !!mine.key, sent };
}

export const gameShare = { start, stop, setHidden, sync };
