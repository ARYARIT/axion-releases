import { friends, lastSeen, presenceOf } from "./friends";
import { groupChats } from "./groupChats";
import { gameInvites } from "./gameInvites";
import { gameCardPreview, parseGameCard } from "./gameInviteMsg";
import type { GroupMessage } from "./groupChats";
import { calls } from "./calls";
import { openProfile } from "./publicProfile";
import { NAME_FONTS, activeStatus, styleOf } from "./profileStyle";
import { avatarUrl, myHead } from "./avatar";
import { badges } from "./badges";
import { glyphSvg } from "./badgeCatalog";
import { callLogPreview, parseCallLog, formatCallDuration } from "./callLog";
import { supabase } from "./supabase";
import { gameShare } from "./gameShare";
import { t } from "./i18n";

type Req = { id: string; kind: string; payload: any };
type Api = {
  onBridgeRequest?: (cb: (r: Req) => void) => () => void;
  bridgeReply?: (id: string, result: unknown) => void;
  listProfiles?: () => Promise<{ nickname: string; remote_id: string | null }[]>;
};

const win = window as unknown as { electronAPI?: Api; api?: Api };
const api = win.electronAPI;

function nameStyleOf(id: string) {
  const ns = styleOf(id).name_style;
  if (!ns) return null;
  const font = NAME_FONTS.find((f) => f.id === ns.font);
  return { font: font?.css ?? "inherit", scale: font?.scale ?? 1, fill: ns.fill, effect: ns.effect, c1: ns.c1, c2: ns.c2 };
}

function avatarOf(id: string): string {
  const custom = styleOf(id).avatar_url;
  if (custom) return custom;
  return id === friends.userId.value ? myHead.value : avatarUrl(id);
}

function badgesOf(id: string) {
  return badges.shownOf(id).map((b) => ({ code: b.code, name: t(b.name), tier: b.tier, svg: glyphSvg(b.icon) }));
}

// Открытая игра друга: нужна для кнопки «Присоединиться» в оверлее
function sessionOf(id: string) {
  const s = gameInvites.openSessionOf(id);
  return s ? { players: s.player_count, max: s.max_players, version: s.mc_version, loader: s.loader, pack: s.pack_name } : null;
}

function statusOf(id: string) {
  const st = activeStatus(styleOf(id).status);
  if (!st) return { text: "", icon: "" };
  return { text: st.text, icon: st.icon && st.icon.startsWith("e:") ? st.icon.slice(2) : "" };
}

async function snapshot() {
  const me = friends.userId.value;
  if (!me) return { ok: false, error: t("Войди в аккаунт в лаунчере") };
  const ids = [me, ...friends.rows.value.map((r) => r.friend_id)];
  ids.forEach((id) => styleOf(id));
  void badges.loadBadgesOf(ids);
  let selfName = "";
  try {
    const list = (await win.api?.listProfiles?.()) ?? [];
    selfName = list.find((p) => p.remote_id === me)?.nickname ?? "";
  } catch {}
  const person = (id: string, name: string) => ({
    id,
    name,
    avatar: avatarOf(id),
    style: nameStyleOf(id),
    badges: badgesOf(id),
    status: statusOf(id),
  });
  return {
    ok: true,
    self: person(me, selfName),
    unread: friends.unreadTotal.value + groupChats.unreadTotal.value,
    coop: { canInvite: gameInvites.canInvite.value, hint: gameInvites.inviteHint.value },
    friends: friends.accepted.value.map((r) => ({
      ...person(r.friend_id, r.nickname),
      fid: r.friendship_id,
      presence: presenceOf(r),
      playing: r.playing,
      seen: lastSeen(r),
      unread: Number(r.unread),
      session: sessionOf(r.friend_id),
    })),
    incoming: friends.incoming.value.map((r) => ({ ...person(r.friend_id, r.nickname), fid: r.friendship_id })),
    groups: groupChats.list.value.map((g) => ({
      id: g.id,
      name: g.name,
      members: g.member_count,
      icon: g.icon_url ?? "",
      unread: Number(g.unread),
    })),
  };
}

// Переписка группы. Читаем сообщения напрямую из Supabase и не вызываем groupChats.open:
// иначе у лаунчера сменилась бы открытая группа. Группы приходят из оверлея с id вида "g:12".
const isGroupId = (id: string) => id.startsWith("g:");
const groupIdOf = (id: string) => Number(id.slice(2));

async function groupChatOf(gid: number) {
  const me = friends.userId.value;
  if (!me) return { ok: false, error: t("Нет входа в аккаунт") };
  const row = groupChats.list.value.find((g) => g.id === gid);
  if (!row) return { ok: false, error: t("Группа не найдена") };
  const [msgs, mem] = await Promise.all([
    supabase
      .from("group_messages")
      .select("*")
      .eq("group_id", gid)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase.rpc("get_group_members", { p_group: gid }),
  ]);
  if (msgs.error) return { ok: false, error: msgs.error.message };
  const nick: Record<string, string> = {};
  for (const m of (mem.data ?? []) as { user_id: string; nickname: string }[]) nick[m.user_id] = m.nickname;
  if (row.unread) {
    row.unread = 0;
    void supabase.rpc("mark_group_read", { p_group: gid });
  }
  const rows = ((msgs.data ?? []) as GroupMessage[]).reverse();
  await gameInvites.refreshStates(cardIds(rows.map((m) => m.body)));
  // стили и аватарки авторов подгружаются кэшем профиля при первом обращении
  new Set(rows.map((m) => m.sender)).forEach((id) => styleOf(id));
  return {
    ok: true,
    messages: rows.map((m) => {
      const log = parseCallLog(m.body);
      return {
        id: m.id,
        sender: m.sender,
        avatar: m.sender === me ? "" : avatarOf(m.sender),
        mine: m.sender === me,
        author: m.sender === me ? "" : nick[m.sender] ?? groupChats.nameOf(m.sender),
        text: callLogPreview(m.body) || gameCardPreview(m.body) || m.body,
        at: m.created_at,
        img: m.attachment_url,
        game: gameOf(m.body, m.sender === me),
        call: log
          ? { answered: !!log.a, dur: log.a ? formatCallDuration(log.e - log.s) : "", outgoing: log.by === me }
          : null,
      };
    }),
  };
}

async function chatOf(id: string) {
  const me = friends.userId.value;
  if (!me) return { ok: false, error: t("Нет входа в аккаунт") };
  if (!friends.messages.value[id]) {
    const prev = friends.activeFriendId.value;
    await friends.open(id);
    if (prev && prev !== id) await friends.open(prev);
    else if (!prev) friends.close();
  }
  const row = friends.rows.value.find((r) => r.friend_id === id);
  if (row && row.unread) {
    row.unread = 0;
    void supabase.rpc("mark_messages_read", { friend: id });
  }
  const list = friends.messages.value[id] ?? [];
  await gameInvites.refreshStates(cardIds(list.map((m) => m.body)));
  return {
    ok: true,
    messages: list.map((m) => {
      const log = parseCallLog(m.body);
      return {
        id: m.id,
        mine: m.sender === me,
        text: callLogPreview(m.body) || gameCardPreview(m.body) || m.body,
        at: m.created_at,
        img: m.attachment_url,
        game: gameOf(m.body, m.sender === me),
        // для карточки звонка: ответили ли, сколько длился, кто звонил
        call: log
          ? {
              answered: !!log.a,
              dur: log.a ? formatCallDuration(log.e - log.s) : "",
              outgoing: log.by === me,
            }
          : null,
      };
    }),
  };
}

// Карточка-приглашение в сообщении: название, иконка и состояние игры
function gameOf(body: string, mine: boolean) {
  const c = parseGameCard(body);
  if (!c) return null;
  const st = gameInvites.states.value[c.s];
  return {
    session: c.s,
    name: c.n,
    mc: c.mc,
    loader: c.l,
    icon: c.i ?? "",
    state: st?.state ?? (mine ? "mine" : "live"),
    players: st?.players ?? 0,
    max: st?.max ?? 0,
  };
}
const cardIds = (bodies: string[]) => bodies.map((b) => parseGameCard(b)?.s).filter((x): x is string => !!x);

function collectFonts() {
  const families = new Set<string>();
  for (const f of NAME_FONTS) {
    for (const part of f.css.split(",")) families.add(part.trim().replace(/^["']|["']$/g, "").toLowerCase());
  }
  const faces: string[] = [];
  const imports: string[] = [];
  const walk = (sheet: CSSStyleSheet, base: string) => {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      return;
    }
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSImportRule) {
        try {
          imports.push(new URL(rule.href, base).href);
          if (rule.styleSheet) walk(rule.styleSheet, new URL(rule.href, base).href);
        } catch {}
      } else if (rule instanceof CSSFontFaceRule) {
        const family = rule.style.getPropertyValue("font-family").trim().replace(/^["']|["']$/g, "").toLowerCase();
        if (!families.has(family)) continue;
        faces.push(
          rule.cssText.replace(/url\((["']?)([^)"']+)\1\)/g, (m, _q, u: string) =>
            u.startsWith("data:") ? m : `url("${new URL(u, base).href}")`,
          ),
        );
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) walk(sheet, sheet.href ?? document.baseURI);
  return { ok: true, imports: [...new Set(imports)], faces };
}

async function handle(req: Req): Promise<unknown> {
  console.log("BRIDGE REQUEST:", req.kind);
  const p = req.payload;
  if (req.kind === "targets") {
    if (!friends.userId.value) return { ok: false, error: "Войди в аккаунт в лаунчере" };
    return {
      ok: true,
      friends: friends.accepted.value.map((r) => ({
        id: r.friend_id,
        name: r.nickname,
        presence: presenceOf(r),
      })),
      groups: groupChats.list.value.map((g) => ({ id: g.id, name: g.name, members: g.member_count })),
    };
  }
  if (req.kind === "send") {
    const { to, caption, name, bytes } = p;
    const file = new File([bytes], name || "screenshot.jpg", { type: "image/jpeg" });
    const up = await friends.uploadImage(file);
    if (!up.ok) return up;
    return to.type === "group"
      ? groupChats.send(Number(to.id), caption || "", up.attachment)
      : friends.send(String(to.id), caption || "", up.attachment);
  }
  if (req.kind === "fr:list") return snapshot();
  if (req.kind === "fr:fonts") return collectFonts();
  if (req.kind === "fr:messages") {
    const id = String(p.id);
    return isGroupId(id) ? groupChatOf(groupIdOf(id)) : chatOf(id);
  }
  if (req.kind === "fr:send") {
    const id = String(p.id);
    return isGroupId(id) ? groupChats.send(groupIdOf(id), String(p.text)) : friends.send(id, String(p.text));
  }
  if (req.kind === "fr:call") {
    await calls.callFriend(String(p.id), String(p.name));
    return { ok: true };
  }
  if (req.kind === "fr:profile") {
    openProfile(String(p.id));
    return { ok: true };
  }
  if (req.kind === "fr:invite") return gameInvites.invite(String(p.id));
  if (req.kind === "fr:join") return gameInvites.join(String(p.id));
  if (req.kind === "fr:join-session") return gameInvites.joinSession(String(p.session));
  if (req.kind === "fr:invite-group") return gameInvites.inviteGroup(groupIdOf(String(p.id)));
  if (req.kind === "fr:answer") return gameInvites.respond(Number(p.id), !!p.accept);
  if (req.kind === "fr:respond") return friends.respond(Number(p.fid), !!p.accept);
  if (req.kind === "fr:remove") return friends.removeFriend(Number(p.fid));
  if (req.kind === "fr:gd-sync") return gameShare.sync(p);
  return { ok: false, error: "Неизвестный запрос" };
}

if (api?.onBridgeRequest && api.bridgeReply) {
  const reply = api.bridgeReply;
  api.onBridgeRequest(async (req) => {
    let result: unknown;
    try {
      result = await handle(req);
    } catch (e) {
      result = { ok: false, error: (e as Error).message };
    }
    reply(req.id, result);
  });
}