<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { detectSlim, normalizeTo64 } from "../lib/skin";
import { t } from "../lib/i18n";
import { LiveAnimator, armorColor, armorRef, effectColor, prettyItem, type ArmorSlot } from "../lib/liveAnim";
import { armorTex, attachLiveAvatar, fxTex, itemTex, liveFresh, liveSample } from "../lib/liveAvatar";
import { atlases, buildAtlas, LEATHER_DEFAULT, pngSize, type Atlas } from "../lib/armorTex";
import { buildItemMesh, type ItemMesh, type MeshFace } from "../lib/itemMesh";
import { mcItem } from "../lib/mcItems";
import { appIdle } from "../lib/idle";

const props = withDefaults(
  defineProps<{
    src: string;
    slim?: boolean | null;
    height?: number;
    interactive?: boolean;
    live?: boolean; // повторять действия игрока в игре (нужен помощник Axion в игре)
  }>(),
  { slim: null, height: 160, interactive: true, live: false },
);

const tex = ref("");
const isSlim = ref(false);
const failed = ref(false);

function loadImg(src: string, cors: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (cors) img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("skin load failed"));
    img.src = src;
  });
}

let token = 0;
async function prepare() {
  const my = ++token;
  failed.value = false;
  try {
    let img: HTMLImageElement;
    let clean = true;
    try {
      img = await loadImg(props.src, true);
    } catch {
      img = await loadImg(props.src, false);
      clean = false;
    }
    if (my !== token) return;
    let url = props.src;
    let slim = props.slim ?? false;
    if (img.width !== 64 || (img.height !== 64 && img.height !== 32)) throw new Error("bad size");
    if (clean) {
      const c = img.height === 32 ? normalizeTo64(img) : null;
      if (c) url = c.toDataURL("image/png");
      if (props.slim === null) {
        const c64 = c ?? normalizeTo64(img);
        slim = detectSlim(c64);
      }
    } else if (img.height === 32) {
      throw new Error("legacy skin needs CORS");
    }
    tex.value = url;
    isSlim.value = slim;
  } catch {
    if (my === token) failed.value = true;
  }
}
watch(() => [props.src, props.slim], prepare, { immediate: true });

type Part = {
  id: string;
  px: number;
  py: number;
  oy: number;
  w: number;
  h: number;
  d: number;
  u: number;
  v: number;
  ou: number;
  ov: number;
  grow: number;
  swing: 0 | 1 | -1;
};

const parts = computed<Part[]>(() => {
  const aw = isSlim.value ? 3 : 4;
  return [
    { id: "legR", px: -2, py: 4, oy: 6, w: 4, h: 12, d: 4, u: 0, v: 16, ou: 0, ov: 32, grow: 0.5, swing: -1 },
    { id: "legL", px: 2, py: 4, oy: 6, w: 4, h: 12, d: 4, u: 16, v: 48, ou: 0, ov: 48, grow: 0.5, swing: 1 },
    { id: "body", px: 0, py: -2, oy: 0, w: 8, h: 12, d: 4, u: 16, v: 16, ou: 16, ov: 32, grow: 0.5, swing: 0 },
    { id: "armR", px: -(4 + aw / 2), py: -8, oy: 6, w: aw, h: 12, d: 4, u: 40, v: 16, ou: 40, ov: 32, grow: 0.5, swing: 1 },
    { id: "armL", px: 4 + aw / 2, py: -8, oy: 6, w: aw, h: 12, d: 4, u: 32, v: 48, ou: 48, ov: 48, grow: 0.5, swing: -1 },
    { id: "head", px: 0, py: -8, oy: -4, w: 8, h: 8, d: 8, u: 0, v: 0, ou: 32, ov: 0, grow: 1, swing: 0 },
  ];
});

type Face = { key: string; style: Record<string, string> };

const px = (n: number) => `calc(var(--s) * ${n})`;

function faces(p: Part, layer: 0 | 1): Face[] {
  const u = layer ? p.ou : p.u;
  const v = layer ? p.ov : p.v;
  const g = layer ? p.grow : 0;
  const W = p.w + g;
  const H = p.h + g;
  const D = p.d + g;
  const { w, h, d } = p;

  const defs: [string, number, number, string, [number, number, number, number]][] = [
    ["front", W, H, `translateZ(${px(D / 2)})`, [u + d, v + d, w, h]],
    ["back", W, H, `rotateY(180deg) translateZ(${px(D / 2)})`, [u + 2 * d + w, v + d, w, h]],
    ["right", D, H, `rotateY(-90deg) translateZ(${px(W / 2)})`, [u, v + d, d, h]],
    ["left", D, H, `rotateY(90deg) translateZ(${px(W / 2)})`, [u + d + w, v + d, d, h]],
    ["top", W, D, `rotateX(90deg) translateZ(${px(H / 2)})`, [u + d, v, w, d]],
    ["bottom", W, D, `rotateX(-90deg) translateZ(${px(H / 2)})`, [u + d + w, v, w, d]],
  ];
  return defs.map(([name, fw, fh, tf, [ru, rv, rw, rh]]) => {
    const kx = fw / rw;
    const ky = fh / rh;
    return {
      key: `${layer}-${name}`,
      style: {
        width: px(fw),
        height: px(fh),
        marginLeft: px(-fw / 2),
        marginTop: px(-fh / 2),
        transform: tf,
        backgroundSize: `${px(64 * kx)} ${px(64 * ky)}`,
        backgroundPosition: `${px(-ru * kx)} ${px(-rv * ky)}`,
      },
    };
  });
}

// ---------- Броня живого аватара: цветные оболочки по материалу ----------
type Shell = { key: string; boxStyle: Record<string, string>; faces: Face[] };
const SHADE: Record<string, number> = { front: 1, back: 0.78, right: 0.88, left: 0.88, top: 1.12, bottom: 0.6 };

function shell(key: string, color: string, w: number, h: number, d: number, g: number, dy: number, dx = 0): Shell {
  const W = w + g;
  const H = h + g;
  const D = d + g;
  const defs: [string, number, number, string][] = [
    ["front", W, H, `translateZ(${px(D / 2)})`],
    ["back", W, H, `rotateY(180deg) translateZ(${px(D / 2)})`],
    ["right", D, H, `rotateY(-90deg) translateZ(${px(W / 2)})`],
    ["left", D, H, `rotateY(90deg) translateZ(${px(W / 2)})`],
    ["top", W, D, `rotateX(90deg) translateZ(${px(H / 2)})`],
    ["bottom", W, D, `rotateX(-90deg) translateZ(${px(H / 2)})`],
  ];
  return {
    key,
    boxStyle: { top: px(dy), left: px(dx) },
    faces: defs.map(([name, fw, fh, tf]) => ({
      key: `${key}-${name}`,
      style: {
        width: px(fw),
        height: px(fh),
        marginLeft: px(-fw / 2),
        marginTop: px(-fh / 2),
        transform: tf,
        background: color,
        filter: `brightness(${SHADE[name]})`,
        boxShadow: `inset 0 0 0 calc(var(--s) * 0.3) rgba(0, 0, 0, 0.3)`,
      },
    })),
  };
}

// надето сейчас ("head|chest|legs|feet" через запятую): строка, чтобы модель не перестраивалась на каждое сообщение
const armorKey = computed(() => {
  const a = props.live ? liveSample.value?.armor : null;
  return a ? [a.head, a.chest, a.legs, a.feet].map((x) => x ?? "").join(",") : "";
});

// Настоящая броня: текстура из игры (атлас 64x32) на коробке вокруг части тела. Размеры и развёртка как в игре:
// слой 1 (шлем, нагрудник, ботинки) раздут на 1 с каждой стороны, слой 2 (поножи) на 0,5.
// Левые рука и нога в игре зеркальные, поэтому для них берём отражённый атлас и меняем боковые грани.
function texShell(key: string, a: Atlas, mirror: boolean, u: number, v: number, w: number, h: number, d: number, g: number, dx: number, dy: number): Shell {
  const W = w + g;
  const H = h + g;
  const D = d + g;
  const side = (right: boolean): [number, number, number, number] => (right !== mirror ? [u, v + d, d, h] : [u + d + w, v + d, d, h]);
  const defs: [string, number, number, string, [number, number, number, number]][] = [
    ["front", W, H, `translateZ(${px(D / 2)})`, [u + d, v + d, w, h]],
    ["back", W, H, `rotateY(180deg) translateZ(${px(D / 2)})`, [u + 2 * d + w, v + d, w, h]],
    ["right", D, H, `rotateY(-90deg) translateZ(${px(W / 2)})`, side(true)],
    ["left", D, H, `rotateY(90deg) translateZ(${px(W / 2)})`, side(false)],
    ["top", W, D, `rotateX(90deg) translateZ(${px(H / 2)})`, [u + d, v, w, d]],
    ["bottom", W, D, `rotateX(-90deg) translateZ(${px(H / 2)})`, [u + d + w, v, w, d]],
  ];
  const url = `url("${mirror ? a.f : a.n}")`;
  return {
    key,
    boxStyle: { top: px(dy), left: px(dx) },
    faces: defs.map(([name, fw, fh, tf, [ru, rv, rw, rh]]) => {
      const kx = fw / rw;
      const ky = fh / rh;
      const x0 = mirror ? 64 - ru - rw : ru;
      return {
        key: `${key}-${name}`,
        style: {
          width: px(fw),
          height: px(fh),
          marginLeft: px(-fw / 2),
          marginTop: px(-fh / 2),
          transform: tf,
          backgroundImage: url,
          backgroundSize: `${px(64 * kx)} ${px(a.h * ky)}`,
          backgroundPosition: `${px(-x0 * kx)} ${px(-rv * ky)}`,
          imageRendering: "pixelated",
        },
      };
    }),
  };
}

function shellsFor(id: string, aw: number): Shell[] {
  if (!armorKey.value) return [];
  const [head, chest, legs, feet] = armorKey.value.split(",").map((x) => x || null);
  const out: Shell[] = [];
  const atlasOf = (slot: ArmorSlot, pid: string | null): Atlas | null => {
    const r = armorRef(slot, pid);
    return r ? (atlases.get(r.key) ?? null) : null;
  };
  // texture: [u, v, w, h, d, grow, dx, dy, mirror]; flat: запасная цветная оболочка, если текстуры нет
  const add = (
    k: string,
    slot: ArmorSlot,
    pid: string | null,
    tx: [number, number, number, number, number, number, number, number, boolean],
    flat: [number, number, number, number, number, number],
  ) => {
    const a = atlasOf(slot, pid);
    if (a) {
      out.push(texShell(`${id}-${k}`, a, tx[8], tx[0], tx[1], tx[2], tx[3], tx[4], tx[5], tx[6], tx[7]));
      return;
    }
    const col = armorColor(slot, pid);
    if (col) out.push(shell(`${id}-${k}`, col, flat[0], flat[1], flat[2], flat[3], flat[4], flat[5]));
  };
  const armDx = (id === "armL" ? 1 : -1) * ((4 - aw) / 2); // броня всегда шириной 4, у тонких рук сдвигаем к внешнему краю
  if (id === "head") add("helm", "head", head, [0, 0, 8, 8, 8, 2, 0, 0, false], [8, 8, 8, 2, 0, 0]);
  if (id === "body") {
    add("legs", "legs", legs, [16, 16, 8, 12, 4, 1, 0, 0, false], [8, 4, 4, 1.2, 4, 0]);
    add("chest", "chest", chest, [16, 16, 8, 12, 4, 2, 0, 0, false], [8, 12, 4, 2, 0, 0]);
  }
  if (id === "armR" || id === "armL") {
    add("chest", "chest", chest, [40, 16, 4, 12, 4, 2, armDx, 0, id === "armL"], [4, 12, 4, 2, 0, armDx]);
  }
  if (id === "legR" || id === "legL") {
    const m = id === "legL";
    add("legs", "legs", legs, [0, 16, 4, 12, 4, 1, 0, 0, m], [4, 8, 4, 1.2, -2, 0]);
    add("boots", "feet", feet, [0, 16, 4, 12, 4, 2, 0, 0, m], [4, 4, 4, 2, 4, 0]);
  }
  return out;
}

// строим атласы брони из присланных текстур (кожаная подкрашивается, слева зеркало)
function ensureAtlases() {
  if (!armorKey.value) return;
  const ids = armorKey.value.split(",");
  (["head", "chest", "legs", "feet"] as ArmorSlot[]).forEach((slot, i) => {
    const r = armorRef(slot, ids[i] || null);
    if (!r || atlases.has(r.key)) return;
    const base = armorTex.get(r.key);
    if (!base) return;
    atlases.set(r.key, null);
    buildAtlas(base, armorTex.get(r.key + "o"), r.mat === "leather" ? LEATHER_DEFAULT : null)
      .then((a) => atlases.set(r.key, a))
      .catch(() => atlases.set(r.key, null)); // не вышло: останется цветная оболочка
  });
}
watch(() => [armorKey.value, armorTex.size], ensureAtlases, { immediate: true });

// ---------- Эффекты: огонь, невидимость, свечение, частицы зелий ----------
const fireOn = computed(() => !!(props.live && isLive.value && liveSample.value?.fire));
const invisOn = computed(() => !!(props.live && isLive.value && liveSample.value?.invis));
const glowOn = computed(() => !!(props.live && isLive.value && liveSample.value?.glow));
const fxRgb = computed(() => (props.live && isLive.value ? effectColor(liveSample.value?.fx) : ""));

// огонь: четыре вертикальные плоскости вокруг тела, на каждой два кадра друг над другом (в игре огонь так же двойной);
// текстура fire_0/fire_1 из игры — лента кадров, листаем её CSS-анимацией; без текстуры рисуем градиентом
const firePlanes = computed(() => {
  const out: { key: string; style: Record<string, string>; frames: { key: string; style: Record<string, string>; flat: boolean }[] }[] = [];
  for (let k = 0; k < 4; k++) {
    const url = fxTex.get(k % 2 ? "minecraft:fire_1" : "minecraft:fire_0") ?? fxTex.get("minecraft:fire_0");
    const sz = url ? pngSize(url) : null;
    const n = sz && sz.w > 0 ? Math.max(1, Math.round(sz.h / sz.w)) : 1;
    const frames = [0, 1].map((r) => ({
      key: `f${k}-${r}`,
      flat: !url,
      style: {
        top: px(-16 + r * 16),
        "--n": String(n),
        animationDelay: `${-(k * 137 + r * 311) % 1600}ms`,
        ...(url ? { backgroundImage: `url("${url}")` } : {}),
      },
    }));
    out.push({ key: `p${k}`, style: { transform: `rotateY(${k * 90 + 45}deg) translateZ(${px(7)})` }, frames });
  }
  return out;
});
const particles = Array.from({ length: 18 }, (_, i) => {
  const r = (n: number) => ((Math.sin(i * 12.9898 + n * 78.233) * 43758.5453) % 1 + 1) % 1;
  return {
    key: i,
    style: {
      left: `${22 + r(1) * 56}%`,
      animationDelay: `${-r(2) * 1800}ms`,
      animationDuration: `${1500 + r(3) * 900}ms`,
      "--dx": `${((r(4) - 0.5) * 9).toFixed(2)}`,
      "--sz": `${0.7 + r(5) * 0.9}`,
    } as Record<string, string>,
  };
});

const built = computed(() =>
  parts.value.map((p) => ({
    p,
    layers: [faces(p, 0), faces(p, 1)],
    shells: shellsFor(p.id, p.w),
    held: heldFor(p.id),
    style: { left: px(p.px), top: px(p.py) },
    boxStyle: { top: px(p.oy) },
  })),
);

// ---------- Предмет в руке ----------
// 1) если мод прислал текстуру предмета, строим из неё объёмную модель (lib/itemMesh.ts), как в игре;
// 2) иначе плоский спрайт из иконок лаунчера (lib/mcItems.ts); у предметов без иконки рука пустая.
const ITEM_ALIAS: Record<string, string> = { enchanted_golden_apple: "notch_apple", splash_potion: "potion", lingering_potion: "potion" };
const itemUrls = new Map<string, string | null>();
function itemUrl(id: string): string | null {
  if (itemUrls.has(id)) return itemUrls.get(id)!;
  const key = id.includes(":") ? id.split(":")[1] : id;
  const it = mcItem(ITEM_ALIAS[key] ?? key);
  let url: string | null = null;
  if (it) {
    let r = "";
    it.rows.forEach((row, y) => {
      let x = 0;
      while (x < row.length) {
        const ch = row[x];
        let w = 1;
        while (x + w < row.length && row[x + w] === ch) w++;
        if (ch !== "." && it.palette[ch]) r += `<rect x='${x}' y='${y}' width='${w}' height='1' fill='${it.palette[ch]}'/>`;
        x += w;
      }
    });
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' shape-rendering='crispEdges'>${r}</svg>`;
    url = `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
  }
  itemUrls.set(id, url);
  return url;
}
const meshes = reactive(new Map<string, ItemMesh | null>()); // null = строится или не вышло
function ensureMeshes() {
  if (!heldKey.value) return;
  const [main, off] = heldKey.value.split(",");
  for (const id of [main, off]) {
    const tex = id ? itemTex.get(id) : undefined;
    if (!id || !tex || meshes.has(id)) continue;
    meshes.set(id, null);
    void buildItemMesh(id, tex.kind, tex.url).then((m) => meshes.set(id, m));
  }
}

// что в руках: строка, чтобы модель не перестраивалась на каждое сообщение
const heldKey = computed(() => {
  const s = props.live ? liveSample.value : null;
  return s ? [s.main ?? "", s.off ?? "", s.lefty ? "1" : "0"].join(",") : "";
});
watch(() => [heldKey.value, itemTex.size], ensureMeshes, { immediate: true });
function heldFor(id: string): { style: Record<string, string>; faces?: MeshFace[] } | null {
  if (!heldKey.value || (id !== "armR" && id !== "armL")) return null;
  const [main, off, lefty] = heldKey.value.split(",");
  const mainArm = lefty === "1" ? "armL" : "armR";
  const item = (id === mainArm ? main : off) || "";
  const mesh = item ? meshes.get(item) : null;
  if (mesh) {
    // инструмент держится за рукоять (низ-лево спрайта у кисти), остальное по центру кисти
    const shift = mesh.handheld ? `translate3d(${px(mesh.size * 0.3)}, ${px(-mesh.size * 0.3)}, 0px)` : "";
    const at = mesh.cube ? `translate3d(0px, ${px(13)}, ${px(mesh.size / 2 + 1)})` : `translate3d(0px, ${px(mesh.handheld ? 12 : 12.5)}, ${px(1)})`;
    const turn = mesh.cube ? "" : ` rotateY(-90deg) rotateZ(${mesh.handheld ? -6 : 0}deg)`;
    return { style: { transform: `${at}${turn} ${shift}`.trim() }, faces: mesh.faces };
  }
  const url = itemUrl(item);
  if (!url) return null;
  return {
    style: {
      backgroundImage: url,
      width: px(9),
      height: px(9),
      marginLeft: px(-4.5),
      marginTop: px(-4.5),
      transform: `translate3d(0px, ${px(12)}, ${px(1.5)}) rotateY(-90deg) rotateZ(-6deg)`,
    },
  };
}

// торс (тело, руки, голова) наклоняется при приседании вокруг бёдер, ноги остаются на месте
const TORSO = new Set(["body", "armR", "armL", "head"]);
const groups = computed(() => [
  { id: "legs", items: built.value.filter((b) => !TORSO.has(b.p.id)) },
  { id: "torso", items: built.value.filter((b) => TORSO.has(b.p.id)) },
]);

// подсказка при наведении: что в руках и что надето
const liveTitle = computed(() => {
  const s = props.live ? liveSample.value : null;
  if (!s || !isLive.value) return "";
  const arm = [prettyItem(s.main), prettyItem(s.off)].filter(Boolean);
  const wear = [s.armor?.head, s.armor?.chest, s.armor?.legs, s.armor?.feet].map(prettyItem).filter(Boolean);
  const lines = [t("В игре")];
  if (arm.length) lines.push(`${t("В руках")}: ${arm.join(", ")}`);
  if (wear.length) lines.push(`${t("Надето")}: ${wear.join(", ")}`);
  return lines.join("\n");
});

const sceneEl = ref<HTMLElement | null>(null);
const poseEl = ref<HTMLElement | null>(null);
const rootEl = ref<HTMLElement | null>(null);
const partEls: Record<string, HTMLElement | null> = {};
const groupEls: Record<string, HTMLElement | null> = {};
const setPart = (id: string, el: unknown) => (partEls[id] = (el as HTMLElement) ?? null);
const setGroup = (id: string, el: unknown) => (groupEls[id] = (el as HTMLElement) ?? null);
const isLive = ref(false);
const anim = new LiveAnimator();
let lastNow = 0;
let detach: (() => void) | null = null;
let yaw = 28;
let pitch = -8;
let dragging = false;
let lastX = 0;
let lastY = 0;
let idleSince = 0;
let raf = 0;
const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function paint() {
  if (sceneEl.value) sceneEl.value.style.transform = `rotateX(${pitch}deg) rotateY(${yaw}deg)`;
}
function clearLive() {
  for (const el of Object.values(partEls)) if (el) el.style.transform = "";
  for (const el of Object.values(groupEls)) if (el) el.style.transform = "";
  if (poseEl.value) poseEl.value.style.transform = "";
  anim.reset();
}
function applyLive(now: number) {
  const dt = Math.min(0.1, Math.max(0.001, (now - lastNow) / 1000));
  const f = anim.update(dt, now, liveSample.value);
  if (poseEl.value) poseEl.value.style.transform = f.pose;
  if (groupEls.torso) groupEls.torso.style.transform = f.torso;
  if (partEls.head) partEls.head.style.transform = f.head;
  if (partEls.armR) partEls.armR.style.transform = f.armR;
  if (partEls.armL) partEls.armL.style.transform = f.armL;
  if (partEls.legR) partEls.legR.style.transform = f.legR;
  if (partEls.legL) partEls.legL.style.transform = f.legL;
  if (f.hurt && rootEl.value?.animate) {
    // фильтр вешаем на внешний элемент: на .sk-pose он бы сплющил 3D-модель на время вспышки
    rootEl.value.animate(
      [{ filter: "brightness(1.9) saturate(2.4) hue-rotate(-35deg)" }, { filter: "none" }],
      { duration: 380, easing: "ease-out" },
    );
  }
}
function tick(now: number) {
  // окно не в фокусе: цикл останавливается совсем (запустится снова, когда окно станет активным)
  if (appIdle.value) {
    raf = 0;
    return;
  }
  const liveNow = props.live && liveFresh(now);
  if (liveNow !== isLive.value) {
    isLive.value = liveNow;
    if (!liveNow) clearLive();
  }
  if (liveNow) {
    applyLive(now);
    // пока идёт игра, модель не вертится сама: поворачиваем её лицом к зрителю, но руками крутить можно
    if (!dragging && now - idleSince > 1800) yaw += (22 - ((((yaw % 360) + 540) % 360) - 180)) * 0.04;
  } else if (!dragging && !reduce && now - idleSince > 1800) {
    yaw += 0.45;
  }
  lastNow = now;
  paint();
  raf = requestAnimationFrame(tick);
}
watch(
  () => props.live,
  (on) => {
    if (on && !detach) detach = attachLiveAvatar();
    else if (!on && detach) {
      detach();
      detach = null;
    }
  },
  { immediate: true },
);
function down(e: PointerEvent) {
  if (!props.interactive) return;
  dragging = true;
  lastX = e.clientX;
  lastY = e.clientY;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}
function move(e: PointerEvent) {
  if (!dragging) return;
  yaw += (e.clientX - lastX) * 0.9;
  pitch = Math.max(-40, Math.min(40, pitch - (e.clientY - lastY) * 0.4));
  lastX = e.clientX;
  lastY = e.clientY;
  idleSince = performance.now();
}
function up() {
  dragging = false;
  idleSince = performance.now();
}
onMounted(() => {
  idleSince = performance.now();
  raf = requestAnimationFrame(tick);
});
watch(appIdle, (idle) => {
  if (!idle && !raf) {
    idleSince = performance.now();
    raf = requestAnimationFrame(tick);
  }
});
onBeforeUnmount(() => {
  cancelAnimationFrame(raf);
  detach?.();
  detach = null;
});

const rootStyle = computed(() => ({
  "--s": `${props.height / 32}px`,
  "--tex": tex.value ? `url("${tex.value}")` : "none",
}));
</script>

<template>
  <div
    v-if="!failed"
    ref="rootEl"
    :class="['sk3d', { grab: interactive, invis: invisOn, glow: glowOn }]"
    :style="rootStyle"
    role="img"
    :aria-label="t('3D-модель скина')"
    :title="liveTitle || undefined"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="up"
    @pointercancel="up"
  >
    <div v-if="tex" ref="sceneEl" :class="['sk-scene', { live: isLive }]">
      <div ref="poseEl" class="sk-pose">
        <div v-for="g in groups" :key="g.id" :ref="(el) => setGroup(g.id, el)" :class="['sk-group', g.id]">
          <div
            v-for="b in g.items"
            :key="b.p.id"
            :ref="(el) => setPart(b.p.id, el)"
            :class="['sk-part', { swing: b.p.swing !== 0 }, b.p.swing < 0 ? 'rev' : '']"
            :style="b.style"
          >
            <div class="sk-box" :style="b.boxStyle">
              <template v-for="(layer, li) in b.layers" :key="li">
                <i v-for="f in layer" :key="f.key" :class="['sk-face', li ? 'over' : '']" :style="f.style"></i>
              </template>
              <div v-for="sh in b.shells" :key="sh.key" class="sk-shell" :style="sh.boxStyle">
                <i v-for="f in sh.faces" :key="f.key" class="sk-face sk-armor" :style="f.style"></i>
              </div>
            </div>
            <div v-if="b.held" :class="['sk-held', { d3: !!b.held.faces }]" :style="b.held.style">
              <i v-for="f in b.held.faces" :key="f.key" class="sk-mface" :style="f.style"></i>
            </div>
          </div>
        </div>
        <div v-if="fireOn" class="sk-fire">
          <div v-for="p in firePlanes" :key="p.key" class="sk-fplane" :style="p.style">
            <i v-for="fr in p.frames" :key="fr.key" :class="['sk-fframe', { flat: fr.flat }]" :style="fr.style"></i>
          </div>
        </div>
      </div>
    </div>
    <div v-if="fxRgb" class="sk-fxs" :style="{ '--fx': fxRgb }">
      <i v-for="p in particles" :key="p.key" :style="p.style"></i>
    </div>
  </div>
</template>

<style>
.sk3d {
  position: relative;
  flex: none;
  width: calc(var(--s) * 24);
  height: calc(var(--s) * 34);
  perspective: calc(var(--s) * 110);
  touch-action: none;
  user-select: none;
}
.sk3d.grab {
  cursor: grab;
}
.sk3d.grab:active {
  cursor: grabbing;
}
.sk-scene {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 0;
  height: 0;
  transform-style: preserve-3d;
}
.sk-pose,
.sk-group,
.sk-shell,
.sk-part,
.sk-box {
  position: absolute;
  width: 0;
  height: 0;
  transform-style: preserve-3d;
}
.sk-group.torso {
  transform-origin: 0 calc(var(--s) * 4);
}
.sk-held {
  position: absolute;
  left: 0;
  top: 0;
  background-repeat: no-repeat;
  background-size: 100% 100%;
  image-rendering: pixelated;
  pointer-events: none;
}
.sk-held.d3 {
  width: 0;
  height: 0;
  background: none;
  transform-style: preserve-3d;
}
.sk-mface {
  position: absolute;
  left: 0;
  top: 0;
  display: block;
  image-rendering: pixelated;
  background-repeat: no-repeat;
}
.sk-face.sk-armor {
  background-image: none;
  image-rendering: auto;
}
/* невидимость: тело призрачное, а броня и предметы остаются как в игре */
.sk3d.invis .sk-face:not(.sk-armor) {
  opacity: 0.14;
}
.sk3d.glow {
  filter: drop-shadow(0 0 calc(var(--s) * 1.1) rgba(255, 255, 255, 0.95)) drop-shadow(0 0 calc(var(--s) * 0.35) rgba(255, 245, 170, 0.9));
}
/* огонь */
.sk-fire,
.sk-fplane {
  position: absolute;
  width: 0;
  height: 0;
  transform-style: preserve-3d;
  pointer-events: none;
}
.sk-fframe {
  position: absolute;
  left: calc(var(--s) * -8);
  width: calc(var(--s) * 16);
  height: calc(var(--s) * 16);
  display: block;
  background-repeat: no-repeat;
  background-size: 100% auto;
  image-rendering: pixelated;
  backface-visibility: visible;
  animation: sk-fire calc(var(--n) * 50ms) steps(var(--n), end) infinite;
}
.sk-fframe.flat {
  background: radial-gradient(ellipse at 50% 100%, #ffe066 0, #ff8a1f 40%, rgba(255, 70, 0, 0.75) 62%, rgba(255, 60, 0, 0) 80%);
  animation: sk-flick 420ms ease-in-out infinite alternate;
}
@keyframes sk-fire {
  to {
    background-position: 0 calc(var(--s) * 16 * var(--n) * -1);
  }
}
@keyframes sk-flick {
  from {
    opacity: 0.55;
    transform: scaleY(0.92);
  }
  to {
    opacity: 0.95;
    transform: scaleY(1.04);
  }
}
/* частицы зелий: квадратики цвета эффектов поднимаются вдоль тела */
.sk-fxs {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: visible;
}
.sk-fxs i {
  position: absolute;
  bottom: 8%;
  width: calc(var(--s) * 1.1 * var(--sz));
  height: calc(var(--s) * 1.1 * var(--sz));
  background: rgb(var(--fx));
  box-shadow: 0 0 calc(var(--s) * 0.6) rgba(var(--fx), 0.7);
  opacity: 0;
  animation: sk-rise 1800ms linear infinite;
}
@keyframes sk-rise {
  0% {
    transform: translate(0, 0);
    opacity: 0;
  }
  15% {
    opacity: 0.95;
  }
  100% {
    transform: translate(calc(var(--s) * var(--dx)), calc(var(--s) * -24));
    opacity: 0;
  }
}
.sk-scene.live .sk-part.swing {
  animation: none;
}
.sk-face {
  position: absolute;
  left: 0;
  top: 0;
  display: block;
  background-image: var(--tex);
  background-repeat: no-repeat;
  image-rendering: pixelated;
  backface-visibility: hidden;
}
.sk-part.swing {
  transform-origin: 0 0;
  animation: sk-swing 2.4s ease-in-out infinite alternate;
}
.sk-part.swing.rev {
  animation-direction: alternate-reverse;
}
@keyframes sk-swing {
  from {
    transform: rotateX(-10deg);
  }
  to {
    transform: rotateX(10deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .sk-part.swing {
    animation: none;
  }
}
</style>