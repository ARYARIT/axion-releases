/// <reference types="vite/client" />

export {}

declare global {
  interface Profile {
    id: number
    nickname: string
    avatar: string | null
    level: number
    xp: number
    playtime_sec: number
  }

  interface Quest {
    id: number
    title: string
    description: string
    xp_reward: number
    progress: number
    completed: number
  }

  interface XpResult {
    level: number
    xp: number
    next: number
  }

  interface ModpackInput {
    name: string
    description: string
    loader: 'forge' | 'fabric' | 'neoforge'
    mc_version: string
    java_version: number
    ram_min: number
    ram_max: number
    icon: string | null
  }

  interface Modpack extends ModpackInput {
    favorite: number
    id: number
    profile_id: number
    loader_version: string | null
    created_at: string
    last_played: string | null
    playtime_sec: number
    share_code: string | null
  }

  type ModpackResult = { ok: true; modpack: Modpack } | { ok: false; error: string }

  type GameStatus = {
  packId: number
  state: 'installing' | 'launching' | 'running' | 'stopped' | 'error'
  message: string
  progress: number
}

  interface Window {
    electronAPI: {
      minimize: () => Promise<void>
      maximize: () => Promise<void>
      close: () => Promise<void>
    }
    api: {
      listProfiles(): Promise<Profile[]>
      createProfile(nick: string): Promise<Profile>
      ensureProfile(remoteId: string, nick: string): Promise<Profile>
      todayQuests(pid: number): Promise<Quest[]>
      completeQuest(pid: number, qid: number): Promise<XpResult | null>
      addXp(pid: number, amount: number): Promise<XpResult | null>
      addPlaytime(pid: number, sec: number): Promise<XpResult | null>

      listModpacks(pid: number): Promise<Modpack[]>
      createModpack(pid: number, input: ModpackInput): Promise<ModpackResult>
      updateModpack(id: number, input: ModpackInput): Promise<ModpackResult>
      deleteModpack(id: number): Promise<boolean>
      setModpackFavorite(id: number, value: boolean): Promise<boolean>

      systemRam(): Promise<number>
      mcVersions(): Promise<string[]>

      playModpack: (id: number) => Promise<{ ok: true } | { ok: false; error: string }>
      stopGame: () => Promise<boolean>
      onGameStatus: (cb: (s: GameStatus) => void) => () => void
    }
  }
}