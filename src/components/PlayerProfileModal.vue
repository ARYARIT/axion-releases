<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { MessageCircle, Phone, UserMinus, UserPlus, UsersRound, X, Check } from "@lucide/vue";
import { friends, lastSeen, presenceOf } from "../lib/friends";
import UserAvatar from "./UserAvatar.vue";
import StyledName from "./StyledName.vue";
import SkinViewer3D from "./SkinViewer3D.vue";
import FeaturedWidget from "./FeaturedWidget.vue";
import StatusBubble from "./StatusBubble.vue";
import PlayingBadge from "./PlayingBadge.vue";
import ProfileBadges from "./ProfileBadges.vue";
import { parsePlaying } from "../lib/playingInfo";
import SoundtrackBadge from "./SoundtrackBadge.vue";
import { avatar3dOf, refreshStyle, styleOf } from "../lib/profileStyle";
import { themeOf, themeVars } from "../lib/profileTheme";

import StreakBadge from "./StreakBadge.vue";
import { groupChats } from "../lib/groupChats";
import { calls } from "../lib/calls";
import type { FriendRow } from "../lib/friends";
import { closeProfile, fetchPublicProfile, fetchUserFriends, openProfile, viewedProfileId } from "../lib/publicProfile";
import type { PublicFriend, PublicProfile } from "../lib/publicProfile";
import { nextTier, tierFor } from "../lib/levels";
import { ago, duration, loaderName } from "../lib/format";
import NetworkNotice from "./NetworkNotice.vue";
import { onBackOnline } from "../lib/network";
import { intlLocale, t } from "../lib/i18n";

const emit = defineEmits<{
  (e: "message", friendId: string): void;
  (e: "toast", text: string): void;
}>();

const profile = ref<PublicProfile | null>(null);
const loading = ref(false);
const failed = ref(false);
const busy = ref(false);
const friendList = ref<PublicFriend[]>([]);

async function load(id: string | null) {
  profile.value = null;
  friendList.value = [];
  failed.value = false;
  if (!id) return;
  loading.value = true;
  let p: PublicProfile | null = null;
  let fl: PublicFriend[] = [];
  try {
    [p, fl] = await Promise.all([fetchPublicProfile(id), fetchUserFriends(id)]);
  } catch (e) {
    console.error(e);
  }
  // пока грузили, могли открыть другого игрока
  if (viewedProfileId.value !== id) return;
  loading.value = false;
  profile.value = p;
  friendList.value = fl;
  failed.value = !p;
}
watch(viewedProfileId, load, { immediate: true });
watch(viewedProfileId, (id) => id && refreshStyle(id)); // свежее оформление при каждом открытии
onBackOnline(() => {
  if (failed.value && viewedProfileId.value) load(viewedProfileId.value);
});

const decor = computed(() => styleOf(viewedProfileId.value));
// время в игре для любимого модпака берём из недавних сборок игрока (если она там есть)
const featuredStats = computed(() =>
  decor.value.featured?.kind === "pack"
    ? (profile.value?.recent_packs?.find((m) => m.name === decor.value.featured!.name) ?? null)
    : null,
);
const three = computed(() => {
  const id = profile.value?.id ?? viewedProfileId.value;
  return avatar3dOf(id, !!id && id === friends.userId.value);
});
const cssUrl = (u: string | null) => (u ? `url("${u}")` : "");
const bannerStyle = computed(() =>
  decor.value.banner_url ? { backgroundImage: `linear-gradient(180deg, rgba(8, 11, 10, 0.1), rgba(8, 11, 10, 0.8)), ${cssUrl(decor.value.banner_url)}` } : {},
);
const panelStyle = computed(() =>
  decor.value.bg_url ? { backgroundImage: `linear-gradient(rgba(8, 11, 10, 0.68), rgba(8, 11, 10, 0.68)), ${cssUrl(decor.value.bg_url)}` } : {},
);

// тема, которую игрок выбрал для своего профиля: видна всем, кто его открывает
const profileVars = computed(() => themeVars(themeOf(decor.value)));

// ---------- Уровень и рамка ----------
const tier = computed(() => tierFor(profile.value?.level ?? 1));
const upcoming = computed(() => nextTier(profile.value?.level ?? 1));
const frameVars = computed(() => ({
  "--frame": tier.value.color,
  "--glow": tier.value.glow,
}));
const xpNext = computed(() => Math.floor(100 * Math.pow(profile.value?.level ?? 1, 1.5)));
const xpPercent = computed(() =>
  profile.value ? Math.min(100, (profile.value.xp / xpNext.value) * 100) : 0,
);

// ---------- Статус ----------
const presence = computed(() => {
  const p = profile.value;
  if (!p) return "offline";
  return presenceOf({ state: p.state, playing: p.playing, seen_at: p.seen_at } as FriendRow);
});
const statusText = computed(() => {
  const p = profile.value;
  if (!p) return "";
  switch (presence.value) {
    case "playing":
      return t("В сети");
    case "online":
      return t("В сети");
    case "away":
      return t("Неактивен");
    case "busy":
      return t("Не беспокоить");
    default:
      return lastSeen({ seen_at: p.seen_at } as FriendRow);
  }
});

const since = computed(() => {
  const c = profile.value?.created_at;
  if (!c) return "";
  // с сервера приходит ISO-дата, parseDate нужен только для дат из локальной SQLite
  const d = new Date(c);
  return isNaN(d.getTime()) ? "" : d.toLocaleDateString(intlLocale(), { month: "long", year: "numeric" });
});

const palette = ["#c9a227", "#6fa3d8", "#a77de0", "#68bb5d", "#df6055", "var(--accent)"];
function tint(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}

function friendPresence(f: PublicFriend) {
  return presenceOf({ state: f.state, playing: f.playing, seen_at: f.seen_at } as FriendRow);
}

// ---------- Действия ----------
async function addFriend() {
  const p = profile.value;
  if (!p) return;
  busy.value = true;
  const res = await friends.sendRequest(p.id);
  busy.value = false;
  emit("toast", res.ok ? t("Заявка отправлена: {name}", { name: p.nickname }) : res.error);
  if (res.ok) await load(p.id);
}

async function accept() {
  const p = profile.value;
  if (!p?.friendship_id) return;
  busy.value = true;
  const res = await friends.respond(p.friendship_id, true);
  busy.value = false;
  emit("toast", res.ok ? t("{name} теперь у вас в друзьях", { name: p.nickname }) : res.error);
  if (res.ok) await load(p.id);
}

async function removeFriend() {
  const p = profile.value;
  if (!p?.friendship_id) return;
  if (!window.confirm(t("Удалить {name} из друзей?", { name: p.nickname }))) return;
  busy.value = true;
  const res = await friends.removeFriend(p.friendship_id);
  busy.value = false;
  if (!res.ok) emit("toast", res.error);
  else await load(p.id);
}

function makeGroup() {
  const p = profile.value;
  if (!p) return;
  groupChats.openCreate(p.id);
  closeProfile();
}

function callPlayer() {
  const p = profile.value;
  if (!p) return;
  void calls.callFriend(p.id, p.nickname);
  closeProfile();
}

function writeMessage() {
  const p = profile.value;
  if (!p) return;
  emit("message", p.id);
  closeProfile();
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape" && viewedProfileId.value) closeProfile();
}
onMounted(() => document.addEventListener("keydown", onKey));
onBeforeUnmount(() => document.removeEventListener("keydown", onKey));
</script>

<template>
  <Transition name="modal">
  <div v-if="viewedProfileId" class="pp-backdrop" @mousedown.self="closeProfile">
    <section class="pp" :class="{ 'has-bg': !!decor.bg_url }" :style="[panelStyle, profileVars]" role="dialog" aria-modal="true" :aria-label="t('Профиль игрока')">
      <button type="button" class="pp-x" :title="t('Закрыть')" :aria-label="t('Закрыть')" @click="closeProfile">
        <X :size="18" />
      </button>

      <p v-if="loading" class="pp-note">{{ t("Загружаем профиль…") }}</p>
      <NetworkNotice
        v-else-if="failed"
        :message="t('Не удалось загрузить профиль. Проверьте интернет и попробуйте ещё раз.')"
        @retry="load(viewedProfileId)"
      />

      <template v-else-if="profile">
        <header class="pp-head" :class="{ 'has-banner': !!decor.banner_url }" :style="bannerStyle">
          <div v-if="three" class="pp-ava-wrap three" :style="frameVars" :title="t('Рамка: {name}', { name: tier.name })">
            <SkinViewer3D :src="three.src" :slim="three.slim" :height="130" />
            <b class="pp-lvl">{{ profile.level }}</b>
          </div>
          <div v-else class="pp-ava-wrap" :style="frameVars" :title="t('Рамка: {name}', { name: tier.name })">
            <span class="pp-ava" :style="{ background: tint(profile.nickname) }">
              <UserAvatar :user-id="profile.id" :name="profile.nickname" />
            </span>
            <b class="pp-lvl">{{ profile.level }}</b>
          </div>
          <div class="pp-id">
            <StatusBubble :user-id="profile.id" />
            <h2><StyledName :user-id="profile.id" :name="profile.nickname" /></h2>
            <div class="pp-statusrow">
              <p class="pp-status" :class="presence"><i></i>{{ profile.relation === "self" ? t("Это вы") : statusText }}</p>
              <PlayingBadge v-if="presence === 'playing'" :raw="profile.playing" compact />
            </div>
            <ProfileBadges :user-id="profile.id" />
            <p v-if="since" class="pp-since">{{ t("В Axion с {date}", { date: since }) }}</p>
          </div>
        </header>

        <!-- музыка профиля: играет, пока профиль открыт (key: при смене игрока мелодия переключается) -->
        <SoundtrackBadge :key="profile.id" :user-id="profile.id" />

        <div class="pp-block" :style="frameVars">
          <div class="pp-row">
            <strong>{{ t("Рамка «{name}»", { name: tier.name }) }}</strong>
            <small>{{ t("{xp} из {max} опыта", { xp: profile.xp, max: xpNext }) }}</small>
          </div>
          <div class="pp-bar" role="img" :aria-label="t('Опыт: {n}%', { n: Math.round(xpPercent) })">
            <i :style="{ width: xpPercent + '%' }"></i>
          </div>
          <small v-if="upcoming" class="pp-muted">{{ t("До рамки «{name}» ещё {n} ур.", { name: upcoming.name, n: upcoming.from - profile.level }) }}</small>
        </div>

        <dl class="pp-facts">
          <div><dt>{{ t("Уровень") }}</dt><dd>{{ profile.level }}</dd></div>
          <div><dt>{{ t("Время в игре") }}</dt><dd>{{ duration(profile.playtime_sec) }}</dd></div>
        </dl>

        <!-- серия захода в игру (приходит с сервера; после полуночи без захода уже 0) -->
        <StreakBadge :streak="profile.streak ?? 0" :best="profile.best_streak ?? 0" />

        <FeaturedWidget v-if="decor.featured" :item="decor.featured" :stats="featuredStats" :playing="parsePlaying(profile.playing)?.name ?? null" compact />

        <div class="pp-block">
          <h3>{{ t("Недавно играл") }}</h3>
          <ul v-if="profile.recent_packs?.length" class="pp-packs">
            <li v-for="m in profile.recent_packs" :key="m.name">
              <strong>{{ m.name }}</strong>
              <small>{{ t("{loader}, Minecraft {version}", { loader: loaderName[m.loader] ?? m.loader, version: m.mc_version }) }}</small>
              <small>{{ t("{time} всего. Последний запуск: {ago}", { time: duration(m.playtime_sec), ago: ago(m.last_played) }) }}</small>
            </li>
          </ul>
          <p v-else class="pp-muted">{{ t("Пока не запускал сборки.") }}</p>
        </div>

        <div class="pp-block">
          <h3>{{ t("Друзья") }} <span class="pp-muted">{{ friendList.length }}</span></h3>
          <ul v-if="friendList.length" class="pp-friends">
            <li v-for="f in friendList" :key="f.friend_id">
              <button type="button" class="pp-friend" :title="t('Открыть профиль: {name}', { name: f.nickname })" @click="openProfile(f.friend_id)">
                <span class="pp-fava" :style="{ background: tint(f.nickname) }">
                  <UserAvatar :user-id="f.friend_id" :name="f.nickname" />
                  <i :class="['pp-fdot', friendPresence(f)]"></i>
                </span>
                <span class="pp-fname"><StyledName :user-id="f.friend_id" :name="f.nickname" still /><small v-if="f.friend_id === friends.userId.value"> ({{ t("вы") }})</small></span>
              </button>
            </li>
          </ul>
          <p v-else class="pp-muted">{{ t("Друзей пока нет.") }}</p>
        </div>

        <footer v-if="profile.relation !== 'self'" class="pp-actions">
          <template v-if="profile.relation === 'friend'">
            <button type="button" class="pp-btn" @click="writeMessage"><MessageCircle :size="16" /> {{ t("Написать") }}</button>
            <button type="button" class="pp-btn" @click="callPlayer"><Phone :size="16" /> {{ t("Позвонить") }}</button>
            <button type="button" class="pp-btn ghost" @click="makeGroup"><UsersRound :size="16" /> {{ t("Создать группу") }}</button>
            <button type="button" class="pp-btn ghost" :disabled="busy" @click="removeFriend"><UserMinus :size="16" /> {{ t("Удалить из друзей") }}</button>
          </template>
          <button v-else-if="profile.relation === 'incoming'" type="button" class="pp-btn" :disabled="busy" @click="accept">
            <Check :size="16" /> {{ t("Принять заявку") }}
          </button>
          <span v-else-if="profile.relation === 'sent'" class="pp-muted">{{ t("Заявка в друзья отправлена") }}</span>
          <button v-else type="button" class="pp-btn" :disabled="busy" @click="addFriend">
            <UserPlus :size="16" /> {{ t("Добавить в друзья") }}
          </button>
        </footer>
      </template>
    </section>
  </div>
  </Transition>
</template>

<style scoped>
.pp-backdrop {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: grid;
  place-items: center;
  padding: 24px;
  background: color-mix(in srgb, var(--bg-deep, #050706) 72%, transparent);
}
.pp {
  --panel-2: color-mix(in srgb, #fff 3%, var(--panel, #111614));
  --text: #edf2e7;
  --muted: #8a968c;
  --orange: var(--accent);
  position: relative;
  width: min(440px, 100%);
  max-height: 100%;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 22px;
  color: var(--text);
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
}
.pp.has-bg {
  background-size: cover;
  background-position: center;
}
.pp.has-bg .pp-block,
.pp.has-bg .pp-facts div {
  background: color-mix(in srgb, var(--panel-2) 80%, transparent);
}
.pp-head.has-banner {
  margin: -22px -22px 0;
  padding: 54px 22px 16px;
  background-size: cover;
  background-position: center;
  text-shadow: 0 1px 6px rgba(0, 0, 0, 0.7);
}
.pp-x {
  position: absolute;
  top: 10px;
  right: 10px;
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  color: var(--muted);
  background: transparent;
  border: 0;
  cursor: pointer;
}
.pp-x:hover { color: var(--text); background: var(--panel-2); }
.pp-x:focus-visible, .pp-btn:focus-visible { outline: 2px solid var(--orange); outline-offset: 2px; }

.pp-note { margin: 24px 0; text-align: center; color: var(--muted); }

.pp-head { display: flex; align-items: center; gap: 16px; padding-right: 28px; }
.pp-ava-wrap {
  position: relative;
  flex: none;
  padding: 4px;
  border: 3px solid var(--frame, #4a5750);
  box-shadow: 0 0 14px var(--glow, transparent);
}
.pp-ava-wrap.three {
  padding: 0;
  width: 98px;
  height: 130px;
  border: 0;
  box-shadow: none;
  filter: drop-shadow(0 6px 10px rgba(0, 0, 0, 0.5));
}
.pp-ava-wrap.three::after {
  content: "";
  position: absolute;
  left: 50%;
  bottom: 2px;
  width: 72px;
  height: 12px;
  transform: translateX(-50%);
  background: radial-gradient(ellipse, var(--glow, rgba(255, 255, 255, 0.25)), transparent 70%);
  pointer-events: none;
}
.pp-ava {
  display: grid;
  place-items: center;
  width: 72px;
  height: 72px;
  font-size: 32px;
  font-weight: 800;
  color: var(--accent-ink, #1b130e);
}
.pp-lvl {
  position: absolute;
  right: -10px;
  bottom: -10px;
  min-width: 26px;
  padding: 2px 6px;
  font-size: 13px;
  text-align: center;
  color: var(--accent-ink, #1b130e);
  background: var(--frame, var(--orange));
  border: 1px solid var(--bg-deep);
}
.pp-id h2 { margin: 0; font-size: 22px; overflow-wrap: anywhere; }
.pp-statusrow { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin: 4px 0 0; }
.pp-statusrow .pp-status { margin: 0; }
.pp-status { display: flex; align-items: center; gap: 6px; margin: 4px 0 0; font-size: 13px; color: var(--muted); }
.pp-status i { width: 8px; height: 8px; border-radius: 50%; background: #5a645d; }
.pp-status.online i, .pp-status.playing i { background: #68bb5d; }
.pp-status.away i { background: #f1c66e; }
.pp-status.busy i { background: #df6055; }
.pp-status.playing { color: #8fd382; }
.pp-since { margin: 4px 0 0; font-size: 12px; color: var(--muted); }

.pp-block { display: flex; flex-direction: column; gap: 8px; padding: 12px; background: var(--panel-2); border: 1px solid var(--line, #343f38); }
.pp-block h3 { margin: 0; font-size: 14px; }
.pp-row { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.pp-row small, .pp-muted { color: var(--muted); font-size: 12px; }
.pp-bar { height: 8px; background: var(--bg-deep, #0b0f0e); border: 1px solid var(--line, #343f38); }
.pp-bar i { display: block; height: 100%; background: var(--frame, var(--orange)); }

.pp-facts { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 0; }
.pp-facts div { padding: 10px 12px; background: var(--panel-2); border: 1px solid var(--line, #343f38); }
.pp-facts dt { font-size: 12px; color: var(--muted); }
.pp-facts dd { margin: 2px 0 0; font-size: 16px; font-weight: 700; }

.pp-packs { display: flex; flex-direction: column; gap: 10px; margin: 0; padding: 0; list-style: none; }
.pp-packs li { display: flex; flex-direction: column; gap: 2px; }
.pp-packs small { font-size: 12px; color: var(--muted); }

.pp-friends { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 6px; max-height: 168px; overflow-y: auto; margin: 0; padding: 0; list-style: none; }
.pp-friend { display: flex; align-items: center; gap: 8px; width: 100%; padding: 5px 6px; font: inherit; color: var(--text); text-align: left; background: transparent; border: 1px solid transparent; cursor: pointer; }
.pp-friend:hover { background: var(--bg-deep, #0b0f0e); border-color: var(--line, #343f38); }
.pp-friend:focus-visible { outline: 2px solid var(--orange); outline-offset: 1px; }
.pp-fava { position: relative; display: grid; place-items: center; flex: none; width: 28px; height: 28px; font-size: 14px; font-weight: 800; color: var(--accent-ink, #1b130e); }
.pp-fdot { position: absolute; right: -3px; bottom: -3px; width: 9px; height: 9px; border-radius: 50%; background: #5a645d; border: 2px solid var(--panel-2); }
.pp-fdot.online, .pp-fdot.playing { background: #68bb5d; }
.pp-fdot.away { background: #f1c66e; }
.pp-fdot.busy { background: #df6055; }
.pp-fname { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }

.pp-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.pp-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 9px 14px;
  font: inherit;
  font-weight: 700;
  color: var(--accent-ink, #1b130e);
  background: var(--orange);
  border: 1px solid var(--orange);
  cursor: pointer;
}
.pp-btn.ghost { color: var(--text); background: transparent; border-color: var(--line, #343f38); }
.pp-btn:hover:not(:disabled) { filter: brightness(1.1); }
.pp-btn:disabled { opacity: 0.55; cursor: default; }
</style>