let uid: string | null = null;

const key = (id: string) => `nexus.stats.${id}`;

export function setStatsUser(id: string | null) {
  uid = id;
}

export function readStats(id: string): Record<string, number> {
  try {
    const raw = localStorage.getItem(key(id));
    const data = raw ? JSON.parse(raw) : {};
    return data && typeof data === "object" ? (data as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function write(id: string, data: Record<string, number>) {
  try {
    localStorage.setItem(key(id), JSON.stringify(data));
  } catch {}
}

export function bumpStat(name: string, by = 1) {
  if (!uid) return;
  const data = readStats(uid);
  data[name] = (data[name] ?? 0) + by;
  write(uid, data);
}

export function maxStat(name: string, value: number) {
  if (!uid) return;
  const data = readStats(uid);
  if ((data[name] ?? 0) >= value) return;
  data[name] = value;
  write(uid, data);
}