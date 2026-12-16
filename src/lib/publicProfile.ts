// src/lib/publicProfile.ts
import { ref } from "vue";
import { supabase } from "./supabase";

export type PackSummary = {
  name: string;
  loader: string;
  mc_version: string;
  playtime_sec: number;
  last_played: string | null;
};

export type PublicProfile = {
  id: string;
  nickname: string;
  level: number;
  xp: number;
  playtime_sec: number;
  recent_packs: PackSummary[];
  created_at: string | null;
  state: "online" | "away" | "busy" | "invisible" | null;
  playing: string | null;
  seen_at: string | null;
  relation: "self" | "friend" | "sent" | "incoming" | "none";
  friendship_id: number | null;
  streak: number; // серия дней захода в игру (0, если она сгорела)
  best_streak: number;
};

export type PublicFriend = {
  friend_id: string;
  nickname: string;
  state: "online" | "away" | "busy" | "invisible" | null;
  playing: string | null;
  seen_at: string | null;
};

// id игрока, чей профиль сейчас открыт (null = модалка закрыта)
export const viewedProfileId = ref<string | null>(null);

export function openProfile(id: string) {
  viewedProfileId.value = id;
}

export function closeProfile() {
  viewedProfileId.value = null;
}

export async function fetchPublicProfile(id: string): Promise<PublicProfile | null> {
  const { data, error } = await supabase.rpc("get_public_profile", { uid: id });
  if (error) {
    console.error("get_public_profile:", error.message);
    return null;
  }
  return ((data ?? [])[0] as PublicProfile | undefined) ?? null;
}

// список друзей любого игрока (RPC get_user_friends, см. supabase/get_user_friends.sql)
export async function fetchUserFriends(id: string): Promise<PublicFriend[]> {
  const { data, error } = await supabase.rpc("get_user_friends", { uid: id });
  if (error) {
    console.error("get_user_friends:", error.message);
    return [];
  }
  return (data ?? []) as PublicFriend[];
}

// ---------- Отправка своей статистики на сервер ----------
type LocalProfile = { level: number; xp: number; playtime_sec: number };
type LocalPack = {
  name: string;
  loader: string;
  mc_version: string;
  playtime_sec: number;
  last_played: string | null;
};

let syncTimer: ReturnType<typeof setTimeout> | null = null;
let lastSent = "";

export function syncMyStats(profile: LocalProfile, packs: LocalPack[]) {
  const recent: PackSummary[] = packs
    .filter((m) => m.last_played)
    .sort((a, b) => (b.last_played ?? "").localeCompare(a.last_played ?? ""))
    .slice(0, 5)
    .map((m) => ({
      name: m.name,
      loader: m.loader,
      mc_version: m.mc_version,
      playtime_sec: m.playtime_sec,
      last_played: m.last_played,
    }));

  const payload = {
    p_level: profile.level,
    p_xp: profile.xp,
    p_playtime: Math.floor(profile.playtime_sec),
    p_recent: recent,
  };
  const key = JSON.stringify(payload);
  if (key === lastSent) return;

  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    const { error } = await supabase.rpc("sync_my_stats", payload);
    if (error) console.error("sync_my_stats:", error.message);
    else lastSent = key;
  }, 1500);
}

export function resetSync() {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = null;
  lastSent = "";
}