<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { friends, presenceOf } from "../lib/friends";
import { openProfile } from "../lib/publicProfile";
import UserAvatar from "./UserAvatar.vue";
import StyledName from "./StyledName.vue";
import SkinViewer3D from "./SkinViewer3D.vue";
import FeaturedWidget from "./FeaturedWidget.vue";
import StatusBubble from "./StatusBubble.vue";
import PlayingBadge from "./PlayingBadge.vue";
import ProfileBadges from "./ProfileBadges.vue";
import SoundtrackBadge from "./SoundtrackBadge.vue";
import { avatar3dOf, styleOf } from "../lib/profileStyle";
import { liveAvatarOn } from "../lib/liveAvatar";
import { formatPlaying, showPlaying } from "../lib/playingInfo";
import { themeOf, themeVars } from "../lib/profileTheme";
import { nextTier, tierFor } from "../lib/levels";
import { ago, duration, loaderColor, loaderName, parseDate } from "../lib/format";
import { t, tp, intlLocale } from "../lib/i18n";
import { tErr } from "../lib/tErr";

const friendPalette = ["#c9a227", "#6fa3d8", "#a77de0", "#68bb5d", "#df6055", "var(--accent)"];
function friendTint(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return friendPalette[h % friendPalette.length];
}
const myFriends = computed(() =>
  [...friends.accepted.value].sort((a, b) => a.nickname.localeCompare(b.nickname)),
);

type PackLite = {
  id: number;
  name: string;
  icon: string | null;
  loader: string;
  mc_version: string;
  last_played: string | null;
  playtime_sec: number;
  favorite: number;
};
type ProfileLite = {
  nickname: string;
  level: number;
  xp: number;
  playtime_sec: number;
  created_at?: string;
};
type QuestLite = {
  id: number;
  title: string;
  description: string | null;
  xp_reward: number;
  completed: number; // 1 = награда уже получена
  ready?: boolean; // выполнено, можно забрать
  progress?: number;
  target?: number;
  unit?: "sec" | "count";
  difficulty?: "easy" | "medium" | "hard";
};
type StreakInfo = {
  streak: number;
  best: number;
  activeToday: boolean;
  atRisk: boolean; // серия идёт, но сегодня ещё не заходил: сгорит в полночь
  msLeft: number; // сколько осталось до полуночи
  activeDays: number;
  bonusTaken: boolean;
  todayBonus: number;
  nextMilestone: { days: number; left: number; xp: number } | null;
  days: { date: string; on: boolean; sec: number }[]; // последние 13 недель
};

const props = defineProps<{
  profile: ProfileLite | null;
  xpNext: number;
  modpacks: PackLite[];
  quests: QuestLite[];
  status?: string;
  playing?: string | null; // сборка, запущенная прямо сейчас
  busy?: boolean;
  profileId?: number | null; // нужен для живого прогресса заданий и серии
}>();

const emit = defineEmits<{
  (e: "complete-quest", id: number): void;
  (e: "play", pack: PackLite): void;
  (e: "open-packs"): void;
}>();

// ---------- Уровень и рамка ----------
const level = computed(() => props.profile?.level ?? 1);
const tier = computed(() => tierFor(level.value));
const upcoming = computed(() => nextTier(level.value));
const frameVars = computed(() => ({
  "--frame": tier.value.color,
  "--frame-dark": tier.value.dark,
  "--glow": tier.value.glow,
}));
const decor = computed(() => styleOf(friends.userId.value));
// 3D-аватар: свой скин берём локально, без сети
const three = computed(() => avatar3dOf(friends.userId.value, true));
// виджет «Любимый модпак / Основной сервер»: время в игре берём из своей библиотеки
const featured = computed(() => decor.value.featured);
const ownPlaying = computed(() => {
  if (!showPlaying.value || !props.playing) return null;
  const pack = props.modpacks.find((m) => m.name === props.playing);
  return pack ? formatPlaying(pack) : props.playing;
});
const featuredStats = computed(() =>
  featured.value?.kind === "pack" ? (props.modpacks.find((m) => m.name === featured.value!.name) ?? null) : null,
);
const cssUrl = (u: string | null) => (u ? `url("${u}")` : "");
const headStyle = computed(() =>
  decor.value.banner_url ? { backgroundImage: `linear-gradient(180deg, rgba(8, 11, 10, 0.1), rgba(8, 11, 10, 0.8)), ${cssUrl(decor.value.banner_url)}` } : {},
);
const pageStyle = computed(() =>
  decor.value.bg_url ? { backgroundImage: `linear-gradient(rgba(8, 11, 10, 0.62), rgba(8, 11, 10, 0.62)), ${cssUrl(decor.value.bg_url)}` } : {},
);

// тема, которую игрок выбрал для своего профиля
const profileVars = computed(() => themeVars(themeOf(decor.value)));

const levelsLeft = computed(() => (upcoming.value ? upcoming.value.from - level.value : 0));

const SEGMENTS = 20;
const xpPercent = computed(() =>
  props.profile ? Math.min(100, (props.profile.xp / props.xpNext) * 100) : 0,
);
const filledSegments = computed(() => Math.floor((xpPercent.value / 100) * SEGMENTS));

const since = computed(() => {
  const c = props.profile?.created_at;
  if (!c) return "";
  return parseDate(c).toLocaleDateString(intlLocale(), { month: "long", year: "numeric" });
});

// ---------- Данные ----------
const recent = computed(() =>
  props.modpacks
    .filter((m) => m.last_played)
    .sort((a, b) => parseDate(b.last_played!).getTime() - parseDate(a.last_played!).getTime())
    .slice(0, 5),
);
const byTime = computed(() =>
  props.modpacks.filter((m) => m.playtime_sec > 0).sort((a, b) => b.playtime_sec - a.playtime_sec),
);
const totalPackTime = computed(() => byTime.value.reduce((s, m) => s + m.playtime_sec, 0));

const palette = ["var(--accent)", "#68bb5d", "#f1c66e", "#6fa3d8", "#df6055"];
const rest = "#4a5750";
const colorOf = (i: number) => palette[i] ?? rest;

const timeBar = computed(() => {
  const top = byTime.value.slice(0, palette.length);
  const topSum = top.reduce((s, m) => s + m.playtime_sec, 0);
  const segs = top.map((m, i) => ({
    key: m.id,
    color: colorOf(i),
    width: (m.playtime_sec / totalPackTime.value) * 100,
  }));
  const other = totalPackTime.value - topSum;
  if (other > 0) segs.push({ key: -1, color: rest, width: (other / totalPackTime.value) * 100 });
  return segs;
});
const otherTime = computed(() =>
  byTime.value.slice(palette.length).reduce((s, m) => s + m.playtime_sec, 0),
);

const launchedCount = computed(() => props.modpacks.filter((m) => m.last_played).length);
// ---------- Задания и серия ----------
const api = (window as any).api;
const live = ref<QuestLite[] | null>(null);
const streakData = ref<StreakInfo | null>(null);
// серия показывается всегда: пока данных нет (или серия 0), рисуем пустой календарь и нули
function emptyStreak(): StreakInfo {
  const p = (n: number) => String(n).padStart(2, "0");
  const days = Array.from({ length: 91 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (90 - i));
    return { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, on: false, sec: 0 };
  });
  return {
    streak: 0,
    best: 0,
    activeToday: false,
    atRisk: false,
    msLeft: 0,
    activeDays: 0,
    bonusTaken: false,
    todayBonus: 15,
    nextMilestone: { days: 3, left: 3, xp: 50 },
    days,
  };
}
const streak = computed<StreakInfo>(() => streakData.value ?? emptyStreak());
const questList = computed<QuestLite[]>(() => live.value ?? props.quests);
const doneQuests = computed(() => questList.value.filter((q) => q.completed).length);

// ответ с ошибкой не должен затирать то, что уже показано
const settle = (p: any) =>
  Promise.resolve(p).then(
    (v: any) => ({ ok: true, v }),
    () => ({ ok: false, v: null }),
  );

let reloadSeq = 0;
async function reloadQuests() {
  if (!api) return;
  const seq = ++reloadSeq;
  // оба запроса стартуют сразу (раньше шли друг за другом), а задания показываем, не дожидаясь серии
  const questsReq =
    props.profileId != null && api.todayQuests ? settle(api.todayQuests(props.profileId)) : null;
  // серию можно получить и без id локального профиля: по id аккаунта
  const streakReq = settle(
    props.profileId != null
      ? api.questStreak?.(props.profileId)
      : friends.userId.value
        ? api.questStreakRemote?.(friends.userId.value)
        : null,
  );
  if (questsReq) {
    const r = await questsReq;
    // если за это время начался более новый запрос, старый ответ выбрасываем
    if (r.ok && seq === reloadSeq) live.value = r.v as QuestLite[];
  }
  const s = await streakReq;
  if (s.ok && seq === reloadSeq) streakData.value = (s.v as StreakInfo | null) ?? null;
}

// «Забрать»: карточка выполняется сразу, не дожидаясь ответа базы; реальное состояние подтягивается следом
const claimingIds = new Set<number>();
function claimQuest(q: QuestLite) {
  if (q.completed || claimingIds.has(q.id)) return;
  claimingIds.add(q.id);
  const base = live.value ?? props.quests;
  live.value = base.map((x) => (x.id === q.id ? { ...x, completed: true } : x));
  emit("complete-quest", q.id);
  // страховка: если награду забрать не удалось, вернём настоящее состояние
  setTimeout(() => {
    claimingIds.delete(q.id);
    void reloadQuests();
  }, 900);
}

let offQuests: (() => void) | undefined;
let pollTimer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  void reloadQuests();
  offQuests = api?.onQuestsChanged?.(() => void reloadQuests());
  // на случай, если лаунчер открыт в полночь: подтянем задания нового дня
  pollTimer = setInterval(() => void reloadQuests(), 60_000);
});
onBeforeUnmount(() => {
  offQuests?.();
  clearInterval(pollTimer);
});
watch(() => [props.profileId, props.quests, friends.userId.value], () => void reloadQuests());

const isReady = (q: QuestLite) => !q.completed && (q.ready ?? true);
const pct = (q: QuestLite) => (q.target ? Math.min(100, Math.round(((q.progress ?? 0) / q.target) * 100)) : 0);
function fmtSec(s: number) {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return m ? t("{h} ч {m} мин", { h, m }) : t("{h} ч", { h });
  return t("{m} мин", { m });
}
function progressText(q: QuestLite) {
  const p = q.progress ?? 0;
  const tg = q.target ?? 0;
  return q.unit === "sec" ? t("{a} из {b}", { a: fmtSec(p), b: fmtSec(tg) }) : t("{a} из {b}", { a: p, b: tg });
}
const DIFF: Record<string, string> = { easy: "Легко", medium: "Средне", hard: "Сложно" };
const dayN = (n: number) => tp("{n} день|{n} дня|{n} дней", n);
const streakWord = (n: number) => tp("день подряд|дня подряд|дней подряд", n);
// ---- календарь активности (13 недель, колонки = недели, строки = дни Пн…Вс) ----
const week = computed(() => (streak.value?.days ?? []).slice(-7));
const heat = computed(() => {
  const days = streak.value?.days ?? [];
  if (!days.length) return [];
  const lead = (new Date(`${days[0].date}T00:00:00`).getDay() + 6) % 7; // сколько пустых клеток до понедельника
  return [...Array<null>(lead).fill(null), ...days];
});
const heatLevel = (d: { on: boolean; sec: number }) =>
  !d.on ? 0 : d.sec < 1800 ? 1 : d.sec < 3600 ? 2 : d.sec < 7200 ? 3 : 4;
const heatTitle = (d: { date: string; on: boolean; sec: number }) => {
  const label = new Date(`${d.date}T00:00:00`).toLocaleDateString(intlLocale(), { day: "numeric", month: "long" });
  return `${label}: ${d.on ? (d.sec >= 60 ? fmtSec(d.sec) : t("заходил в игру")) : t("не заходил")}`;
};
const hoursLeft = computed(() => {
  const ms = streak.value?.msLeft ?? 0;
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return h ? t("{h} ч {m} мин", { h, m }) : t("{m} мин", { m });
});
const weekday = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(intlLocale(), { weekday: "short" });
</script>

<template>
  <div class="pf" :class="{ 'has-bg': !!decor.bg_url }" :style="[pageStyle, profileVars]">
    <!-- Шапка -->
    <header class="pf-head" :class="{ 'has-banner': !!decor.banner_url }" :style="headStyle">
      <div v-if="three" class="pf-avatar-wrap three" :style="frameVars" :title="t('Рамка: {name}', { name: tier.name })">
        <SkinViewer3D :src="three.src" :slim="three.slim" :height="150" :live="liveAvatarOn" />
        <span class="pf-badge">{{ level }}</span>
      </div>
      <div v-else class="pf-avatar-wrap" :style="frameVars" :title="t('Рамка: {name}', { name: tier.name })">
        <div class="pf-avatar" aria-hidden="true">
          <UserAvatar :user-id="friends.userId.value" :name="profile?.nickname" />
        </div>
        <span class="pf-badge">{{ level }}</span>
      </div>
      <div class="pf-id">
        <StatusBubble :user-id="friends.userId.value" />
        <h1><StyledName :user-id="friends.userId.value" :name="profile?.nickname ?? ''" /></h1>
        <div class="pf-statusrow">
          <p class="pf-status"><i></i>{{ status ?? t("В сети") }}</p>
          <PlayingBadge v-if="ownPlaying" :raw="ownPlaying" />
        </div>
        <ProfileBadges :user-id="friends.userId.value" />
        <p v-if="since" class="pf-since">{{ t("В Axion с {since}", { since }) }}</p>
      </div>
    </header>

    <div class="pf-body">
      <!-- Основная колонка -->
      <main class="pf-main">
        <SoundtrackBadge v-if="friends.userId.value" :user-id="friends.userId.value" />
        <FeaturedWidget v-if="featured" :item="featured" :stats="featuredStats" :playing="playing" />
        <section class="pf-block">
          <div class="pf-block-head">
            <h2>{{ t("Недавняя активность") }}</h2>
            <span>{{ t("{v} в игре всего", { v: duration(profile?.playtime_sec ?? 0) }) }}</span>
          </div>

          <ul v-if="recent.length" class="pf-recent">
            <li v-for="m in recent" :key="m.id">
              <div class="pf-thumb" :style="{ background: m.icon ? 'var(--bg-deep, #0b0f0e)' : loaderColor[m.loader] }">
                <img v-if="m.icon" :src="m.icon" alt="" />
                <span v-else>{{ m.name[0]?.toUpperCase() }}</span>
              </div>
              <div class="pf-row-main">
                <strong>{{ m.name }}</strong>
                <small>{{ t("{loader}, Minecraft {mc}", { loader: loaderName[m.loader] ?? m.loader, mc: m.mc_version }) }}</small>
                <small>
                  {{ t("{time} всего. Последний запуск: {ago}", { time: duration(m.playtime_sec), ago: ago(m.last_played) }) }}
                </small>
              </div>
              <button
                class="pf-btn"
                type="button"
                :disabled="busy"
                :aria-label="t('Запустить {name}', { name: m.name })"
                @click="emit('play', m)"
              >
                {{ t("Играть") }}
              </button>
            </li>
          </ul>
          <div v-else class="pf-empty">
            <p>{{ t("История игр пока пуста. Запусти любую сборку, и она появится здесь.") }}</p>
            <button class="pf-btn" type="button" @click="emit('open-packs')">{{ t("Перейти к сборкам") }}</button>
          </div>
        </section>

        <section v-if="byTime.length" class="pf-block">
          <div class="pf-block-head">
            <h2>{{ t("Где проведено время") }}</h2>
          </div>
          <div class="pf-timebar" role="img" :aria-label="t('Доли времени по сборкам')">
            <i v-for="s in timeBar" :key="s.key" :style="{ width: s.width + '%', background: s.color }"></i>
          </div>
          <ul class="pf-legend">
            <li v-for="(m, i) in byTime.slice(0, palette.length)" :key="m.id">
              <span class="dot" :style="{ background: colorOf(i) }"></span>
              <span class="name">{{ m.name }}</span>
              <span class="val">{{ duration(m.playtime_sec) }}</span>
            </li>
            <li v-if="byTime.length > palette.length">
              <span class="dot" :style="{ background: rest }"></span>
              <span class="name">{{ t("Остальные сборки") }}</span>
              <span class="val">{{ duration(otherTime) }}</span>
            </li>
          </ul>
        </section>

        <section v-if="streak" class="pf-block">
          <div class="pf-block-head">
            <h2>{{ t("Серия захода в игру") }}</h2>
            <span>{{ t("Рекорд: {d}", { d: dayN(streak.best) }) }}</span>
          </div>
          <div class="pf-streak">
            <div class="pf-streak-num" :class="{ hot: streak.activeToday, risk: streak.atRisk }">
              <strong>{{ streak.streak }}</strong>
              <small>{{ streakWord(streak.streak) }}</small>
            </div>
            <div class="pf-streak-info">
              <ol class="pf-week" :aria-label="t('Последние 7 дней')">
                <li v-for="d in week" :key="d.date" :class="{ on: d.on }" :title="heatTitle(d)">
                  <i></i><span>{{ weekday(d.date) }}</span>
                </li>
              </ol>
              <p v-if="streak.atRisk" class="pf-hint pf-warn">
                {{ t("Серия из {days} сгорит в полночь (через {left}). Зайди в игру сегодня, чтобы сохранить её.", { days: dayN(streak.streak), left: hoursLeft }) }}
              </p>
              <p v-else-if="streak.activeToday" class="pf-hint">
                {{ t("На сегодня серия засчитана.") }}
                <template v-if="!streak.bonusTaken">{{ t("Бонус +{xp} опыта придёт после игры.", { xp: streak.todayBonus }) }}</template>
                <template v-else>{{ t("Бонус за серию получен: +{xp} опыта.", { xp: streak.todayBonus }) }}</template>
              </p>
              <p v-else class="pf-hint">
                {{ t("Серия не идёт. Зайди в игру сегодня, чтобы начать новую: +{xp} опыта.", { xp: streak.todayBonus }) }}
              </p>
              <p v-if="streak.nextMilestone" class="pf-hint">
                {{ t("До награды за {days}: ещё {left} (+{xp} опыта).", { days: dayN(streak.nextMilestone.days), left: streak.nextMilestone.left, xp: streak.nextMilestone.xp }) }}
              </p>
            </div>
          </div>
        </section>

        <section class="pf-block">
          <div class="pf-block-head">
            <h2>{{ t("Задания на сегодня") }}</h2>
            <span>{{ t("{a} из {b}", { a: doneQuests, b: questList.length }) }}</span>
          </div>
          <ul class="pf-quests">
            <li v-for="q in questList" :key="q.id" :class="{ done: q.completed, ready: isReady(q) && !!q.target }">
              <div class="pf-row-main">
                <strong>
                  {{ tErr(q.title) }}
                  <em v-if="q.difficulty" class="pf-diff" :class="q.difficulty">{{ t(DIFF[q.difficulty]) }}</em>
                </strong>
                <small>{{ tErr(q.description) }}</small>
                <div v-if="q.target" class="pf-qprog">
                  <div class="pf-qbar"><i :style="{ width: (q.completed ? 100 : pct(q)) + '%' }"></i></div>
                  <span>{{ q.completed ? t("Выполнено") : progressText(q) }}</span>
                </div>
              </div>
              <span class="pf-xp">{{ t("+{xp} опыта", { xp: q.xp_reward }) }}</span>
              <button
                class="pf-btn"
                :class="{ ghost: q.completed }"
                type="button"
                :disabled="!!q.completed || !isReady(q)"
                @click="claimQuest(q)"
              >
                {{ q.completed ? t("Получено") : isReady(q) ? t("Забрать") : q.target ? pct(q) + "%" : t("Забрать") }}
              </button>
            </li>
          </ul>
        </section>
      </main>

      <!-- Боковая колонка -->
      <aside class="pf-aside">
        <section class="pf-block" :style="frameVars">
          <div class="pf-block-head">
            <h2>{{ t("Уровень") }}</h2>
          </div>
          <div class="pf-lvl">
            <span class="pf-lvl-num">{{ level }}</span>
            <div>
              <strong>{{ t("Рамка «{name}»", { name: tier.name }) }}</strong>
              <small>{{ t("{a} из {b} опыта", { a: profile?.xp ?? 0, b: xpNext }) }}</small>
            </div>
          </div>
          <div class="pf-xpbar" role="img" :aria-label="t('Опыт: {p}%', { p: Math.round(xpPercent) })">
            <i v-for="n in SEGMENTS" :key="n" :class="{ on: n <= filledSegments }" :style="{ '--n': n }"></i>
          </div>
          <p class="pf-hint">
            <template v-if="upcoming">
              {{ t("До рамки «{name}»: ещё {levels}", { name: upcoming.name, levels: tp("{n} уровень|{n} уровня|{n} уровней", levelsLeft) }) }}
            </template>
            <template v-else>{{ t("Максимальная рамка получена") }}</template>
          </p>
        </section>

        <section class="pf-block">
          <div class="pf-block-head">
            <h2>{{ t("Статистика") }}</h2>
          </div>
          <dl class="pf-facts">
            <div><dt>{{ t("Сборок") }}</dt><dd>{{ modpacks.length }}</dd></div>
            <div><dt>{{ t("Запускалось") }}</dt><dd>{{ launchedCount }}</dd></div>
            <div><dt>{{ t("Время в игре") }}</dt><dd>{{ duration(profile?.playtime_sec ?? 0) }}</dd></div>
            <div><dt>{{ t("Заданий сегодня") }}</dt><dd>{{ t("{a} из {b}", { a: doneQuests, b: questList.length }) }}</dd></div>
            <div v-if="streak"><dt>{{ t("Дней в игре") }}</dt><dd>{{ streak.activeDays }}</dd></div>
          </dl>
          <div v-if="streak" class="pf-heat">
            <div class="pf-heat-head">
              <strong>{{ t("Активность за 13 недель") }}</strong>
              <span :class="{ hot: streak.streak > 0 }">{{ streak.streak }} {{ streakWord(streak.streak) }}</span>
            </div>
            <div class="pf-heat-grid" role="img" :aria-label="t('Календарь заходов в игру')">
              <i
                v-for="(d, n) in heat"
                :key="n"
                :class="[d ? 'l' + heatLevel(d) : 'blank', { today: n === heat.length - 1 }]"
                :title="d ? heatTitle(d) : ''"
              ></i>
            </div>
            <div class="pf-heat-legend">
              <span>{{ t("Меньше") }}</span>
              <i class="l0"></i><i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i>
              <span>{{ t("Больше") }}</span>
            </div>
          </div>
        </section>

        <section class="pf-block">
          <div class="pf-block-head">
            <h2>{{ t("Друзья") }}</h2>
            <span>{{ myFriends.length }}</span>
          </div>
          <ul v-if="myFriends.length" class="pf-friends">
            <li v-for="f in myFriends" :key="f.friend_id">
              <button type="button" class="pf-friend" :title="t('Открыть профиль: {name}', { name: f.nickname })" @click="openProfile(f.friend_id)">
                <span class="pf-fava" :style="{ background: friendTint(f.nickname) }">
                  <UserAvatar :user-id="f.friend_id" :name="f.nickname" />
                  <i :class="['pf-fdot', presenceOf(f)]"></i>
                </span>
                <span class="pf-fname">{{ f.nickname }}</span>
              </button>
            </li>
          </ul>
          <p v-else class="pf-muted">{{ t("Друзей пока нет. Поиск по нику и заявки появятся на странице «Друзья».") }}</p>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.pf {
  --text: #edf2e7;
  --muted: #8a968c;
  --amber: var(--accent);
  --xp: #68bb5d;
  --pixel: "Press Start 2P", monospace;
  color: var(--text);
  max-width: 1120px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 22px;
}

/* Оформление игрока: фон и баннер */
.pf.has-bg {
  padding: 18px;
  background-size: cover;
  background-position: center;
}
.pf.has-bg .pf-block {
  background: color-mix(in srgb, var(--panel, #111614) 82%, transparent);
  backdrop-filter: blur(6px);
}
.pf-head.has-banner {
  min-height: 168px;
  align-items: flex-end;
  background-size: cover;
  background-position: center;
}
.pf-head.has-banner .pf-id {
  text-shadow: 0 1px 6px rgba(0, 0, 0, 0.7);
}

/* Шапка */
.pf-head {
  display: flex;
  align-items: center;
  gap: 24px;
  padding: 22px;
  background:
    linear-gradient(90deg, color-mix(in srgb, var(--panel, #111614) 20%, transparent), color-mix(in srgb, var(--panel, #111614) 95%, transparent)),
    linear-gradient(135deg, color-mix(in srgb, var(--accent) 10%, var(--panel, #111614)), color-mix(in srgb, var(--accent) 22%, var(--bg-deep, #0b0f0e)));
  border: 1px solid var(--line, #343f38);
}
.pf-avatar-wrap {
  position: relative;
  flex: none;
  width: 96px;
  height: 96px;
  --frame: #9d684a;
  --frame-dark: #5b3b2b;
  --glow: transparent;
}
.pf-avatar-wrap.three {
  width: 112px;
  height: 150px;
  filter: drop-shadow(0 6px 10px rgba(0, 0, 0, 0.5));
}
.pf-avatar-wrap.three::after {
  content: "";
  position: absolute;
  left: 50%;
  bottom: 2px;
  width: 84px;
  height: 14px;
  transform: translateX(-50%);
  background: radial-gradient(ellipse, var(--glow, rgba(255, 255, 255, 0.25)), transparent 70%);
  pointer-events: none;
}
.pf-avatar {
  width: 96px;
  height: 96px;
  display: grid;
  place-items: center;
  font-family: var(--pixel);
  font-size: 32px;
  color: #f8d0a0;
  background: #9d684a;
  /* рамка уровня: цвет и свечение задаются через --frame, --frame-dark, --glow */
  border: 5px solid var(--frame);
  box-shadow:
    inset 0 -10px #71442f,
    inset 0 0 0 2px var(--frame-dark),
    0 0 0 2px var(--bg-deep),
    0 0 16px 2px var(--glow),
    4px 4px 0 var(--bg-deep);
  image-rendering: pixelated;
}
.pf-badge {
  position: absolute;
  right: -8px;
  bottom: -8px;
  min-width: 30px;
  padding: 5px 6px;
  text-align: center;
  font-family: var(--pixel);
  font-size: 10px;
  line-height: 1;
  color: #101314;
  background: var(--frame);
  border: 2px solid var(--frame-dark);
  box-shadow: 0 0 0 2px var(--bg-deep);
}
.pf-id {
  min-width: 0;
}
.pf-id h1 {
  margin: 0 0 8px;
  font-size: 30px;
  font-weight: 700;
  line-height: 1.15;
  overflow-wrap: anywhere;
}
.pf-id p {
  margin: 0;
  font-size: 14px;
}
.pf-statusrow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}
.pf-status {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #8fd49a;
}
.pf-status i {
  width: 8px;
  height: 8px;
  background: #62d17e;
  box-shadow: 0 0 7px #62d17e;
}
.pf-since {
  margin-top: 4px !important;
  color: var(--muted);
}

/* Две колонки */
.pf-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 22px;
  align-items: start;
}
.pf-main,
.pf-aside {
  display: flex;
  flex-direction: column;
  gap: 22px;
  min-width: 0;
}

.pf-block {
  --frame: #9d684a;
  padding: 18px;
  background: var(--panel, #111614);
  border: 1px solid var(--line, #343f38);
}
.pf-block-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line, #343f38);
}
.pf-block-head h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 650;
}
.pf-block-head span {
  font-size: 13px;
  color: var(--muted);
}
.pf-muted {
  margin: 0;
  font-size: 14px;
  line-height: 1.5;
  color: var(--muted);
}

/* Списки */
.pf-recent,
.pf-quests {
  list-style: none;
  margin: 0;
  padding: 0;
}
.pf-recent li,
.pf-quests li {
  display: grid;
  align-items: center;
  gap: 14px;
  padding: 12px 0;
  border-bottom: 1px solid var(--line, #343f38);
}
.pf-recent li {
  grid-template-columns: 96px 1fr auto;
}
.pf-quests li {
  grid-template-columns: 1fr auto auto;
}
.pf-recent li:first-child,
.pf-quests li:first-child {
  padding-top: 0;
}
.pf-recent li:last-child,
.pf-quests li:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}
.pf-thumb {
  width: 96px;
  height: 54px;
  display: grid;
  place-items: center;
  overflow: hidden;
  font-size: 22px;
  font-weight: 700;
  color: var(--accent-ink, #1b130e);
  border: 1px solid var(--bg-deep);
}
.pf-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.pf-row-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.pf-row-main strong {
  font-size: 16px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pf-row-main small {
  font-size: 13px;
  color: var(--muted);
}
.pf-empty p {
  margin: 0 0 14px;
  font-size: 14px;
  line-height: 1.5;
  color: var(--muted);
  max-width: 56ch;
}

/* Разбивка времени */
.pf-timebar {
  display: flex;
  height: 14px;
  gap: 2px;
  margin-bottom: 16px;
}
.pf-timebar i {
  display: block;
  min-width: 3px;
}
.pf-legend {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.pf-legend li {
  display: grid;
  grid-template-columns: 12px 1fr auto;
  align-items: center;
  gap: 10px;
  font-size: 14px;
}
.pf-legend .dot {
  width: 12px;
  height: 12px;
}
.pf-legend .name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pf-legend .val {
  color: var(--muted);
}

/* Задания */
.pf-quests li.done .pf-row-main strong {
  color: var(--muted);
  text-decoration: line-through;
}
.pf-xp {
  color: var(--xp);
  font-size: 14px;
  font-weight: 600;
}

/* Прогресс заданий */
.pf-diff {
  margin-left: 8px;
  padding: 1px 6px;
  font-size: 11px;
  font-style: normal;
  font-weight: 700;
  color: #b8e3c4;
  background: #1b2c22;
  border: 1px solid #3d6a4c;
}
.pf-diff.medium {
  color: var(--ac-up4, #ffd099);
  background: var(--ac-dn6, #5f3519);
  border-color: var(--ac-dn3, #a85a28);
}
.pf-diff.hard {
  color: #ffb3ab;
  background: #4a1f1b;
  border-color: #a8433a;
}
.pf-qprog {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 6px;
}
.pf-qprog span {
  flex: none;
  font-size: 12.5px;
  color: var(--muted);
}
.pf-qbar {
  flex: 1;
  min-width: 60px;
  height: 8px;
  background: color-mix(in srgb, var(--bg-deep, #0b0f0e) 75%, transparent);
  border: 1px solid var(--line, #343f38);
}
.pf-qbar i {
  display: block;
  height: 100%;
  background: var(--orange);
  transition: width 0.4s;
}
.pf-quests li.done .pf-qbar i {
  background: #68bb5d;
}
.pf-quests li.ready .pf-qbar i {
  background: #f1c66e;
}
.pf-quests .pf-btn:disabled:not(.ghost) {
  opacity: 0.55;
  cursor: default;
}

/* Серия */
.pf-streak {
  display: flex;
  align-items: center;
  gap: 20px;
}
.pf-streak-num {
  flex: none;
  min-width: 96px;
  padding: 10px 12px;
  text-align: center;
  background: color-mix(in srgb, var(--bg-deep, #0b0f0e) 75%, transparent);
  border: 1px solid var(--line, #343f38);
}
.pf-streak-num strong {
  display: block;
  font-family: var(--pixel);
  font-size: 28px;
  color: var(--muted);
}
.pf-streak-num.hot strong {
  color: var(--accent);
}
.pf-streak-num small {
  font-size: 12px;
  color: var(--muted);
}
.pf-streak-info {
  flex: 1;
  min-width: 0;
}
.pf-week {
  list-style: none;
  margin: 0 0 10px;
  padding: 0;
  display: flex;
  gap: 8px;
}
.pf-week li {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--muted);
}
.pf-week li i {
  display: block;
  width: 100%;
  height: 14px;
  background: color-mix(in srgb, var(--bg-deep, #0b0f0e) 75%, transparent);
  border: 1px solid var(--line, #343f38);
}
.pf-week li.on i {
  background: var(--accent);
  border-color: var(--ac-up2, #ff9a4b);
}

/* Календарь активности */
.pf-warn {
  color: var(--ac-up3, #ffc46b);
}
.pf-streak-num.risk strong {
  color: var(--ac-up3, #ffc46b);
}
.pf-heat {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--line, #343f38);
}
.pf-heat-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
  font-size: 13px;
}
.pf-heat-head span {
  color: var(--muted);
}
.pf-heat-head span.hot {
  color: var(--accent);
  font-weight: 700;
}
.pf-heat-grid {
  display: grid;
  grid-template-rows: repeat(7, 1fr);
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  gap: 3px;
}
.pf-heat-grid i,
.pf-heat-legend i {
  display: block;
  aspect-ratio: 1;
  min-width: 8px;
  background: color-mix(in srgb, var(--bg-deep, #0b0f0e) 75%, transparent);
  border: 1px solid var(--line, #2b3630);
}
.pf-heat-grid i.blank {
  visibility: hidden;
}
.pf-heat-grid i.today {
  outline: 1px solid #f2f0e3;
  outline-offset: 1px;
}
.l1 {
  background: var(--ac-dn6, #5f3519) !important;
  border-color: var(--ac-dn5, #7a4521) !important;
}
.l2 {
  background: var(--ac-dn3, #a85a28) !important;
  border-color: var(--ac-dn1, #c26d32) !important;
}
.l3 {
  background: var(--accent) !important;
  border-color: var(--ac-up2, #ff9a4b) !important;
}
.l4 {
  background: var(--ac-up3, #ffc46b) !important;
  border-color: var(--ac-up5, #ffe0b4) !important;
}
.pf-heat-legend {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  margin-top: 8px;
  font-size: 11px;
  color: var(--muted);
}
.pf-heat-legend i {
  width: 12px;
  height: 12px;
  aspect-ratio: auto;
}
.pf-heat-legend span:first-child {
  margin-right: 4px;
}
.pf-heat-legend span:last-child {
  margin-left: 4px;
}

/* Уровень */
.pf-lvl {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 12px;
}
.pf-lvl-num {
  flex: none;
  min-width: 52px;
  padding: 10px 8px;
  text-align: center;
  font-family: var(--pixel);
  font-size: 18px;
  color: #101314;
  background: var(--frame);
  border: 3px solid var(--bg-deep);
  box-shadow: 3px 3px 0 var(--bg-deep);
}
.pf-lvl strong {
  display: block;
  font-size: 15px;
}
.pf-lvl small {
  font-size: 13px;
  color: var(--muted);
}
/* полоса опыта из делений, как в Minecraft */
.pf-xpbar {
  display: grid;
  grid-template-columns: repeat(20, 1fr);
  gap: 2px;
  height: 10px;
}
.pf-xpbar i {
  background: rgba(255, 255, 255, 0.1);
}
.pf-xpbar i.on {
  background: var(--xp);
}
.pf-hint {
  margin: 10px 0 0;
  font-size: 13px;
  color: var(--muted);
}

/* Статистика */
.pf-facts {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
}
.pf-facts > div {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 14px;
}
.pf-facts dt {
  color: var(--muted);
}
.pf-facts dd {
  margin: 0;
  font-weight: 600;
}

/* Кнопки */
.pf-btn {
  padding: 8px 16px;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  color: var(--accent-ink, #1b130e);
  background: var(--amber);
  border: 1px solid var(--bg-deep);
  box-shadow: 3px 3px 0 var(--ac-dn4, #8d431e);
  cursor: pointer;
  transition: filter 0.15s;
}
.pf-btn:hover:not(:disabled) {
  filter: brightness(1.1);
}
.pf-btn.ghost {
  color: var(--text);
  background: transparent;
  border-color: var(--line, #4a5550);
  box-shadow: 3px 3px 0 var(--bg-deep, #1f2824);
}
.pf-btn:disabled {
  opacity: 0.5;
  cursor: default;
  box-shadow: none;
}
.pf-btn:focus-visible {
  outline: 2px solid var(--text);
  outline-offset: 2px;
}

@media (max-width: 1000px) {
  .pf-body {
    grid-template-columns: 1fr;
  }
}
.pf-friends { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 6px; max-height: 220px; overflow-y: auto; margin: 0; padding: 0; list-style: none; }
.pf-friend { display: flex; align-items: center; gap: 8px; width: 100%; padding: 5px 6px; font: inherit; color: inherit; text-align: left; background: transparent; border: 1px solid transparent; cursor: pointer; }
.pf-friend:hover { border-color: var(--line, #343f38); background: rgba(255, 255, 255, 0.04); }
.pf-fava { position: relative; display: grid; place-items: center; flex: none; width: 28px; height: 28px; font-size: 14px; font-weight: 800; color: var(--accent-ink, #1b130e); }
.pf-fdot { position: absolute; right: -3px; bottom: -3px; width: 9px; height: 9px; border-radius: 50%; background: #5a645d; border: 2px solid var(--bg-deep, #0b0f0e); }
.pf-fdot.online, .pf-fdot.playing { background: #68bb5d; }
.pf-fdot.away { background: #f1c66e; }
.pf-fdot.busy { background: #df6055; }
.pf-fname { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
</style>