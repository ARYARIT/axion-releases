// Анимация живого аватара: чистая математика без Vue и DOM, чтобы её можно было проверить отдельно.
// Мод присылает состояние игрока (см. AvatarSample), а углы частей тела считаем здесь, на каждом кадре.

export type AvatarSample = {
  pose: string; // STANDING, CROUCHING, SWIMMING, FALL_FLYING, SLEEPING, SPIN_ATTACK ...
  speed: number; // горизонтальная скорость, блоков за тик (ходьба ≈ 0.22, бег ≈ 0.28)
  sprint: boolean;
  head: number; // поворот головы относительно тела, градусы (+ = вправо от игрока)
  pitch: number; // наклон взгляда, + = вниз
  swing: number; // счётчик взмахов рукой: вырос, значит игрок ударил или поставил блок
  hurt: number; // счётчик ударов по игроку
  lefty: boolean; // ведущая рука левая
  ride: boolean; // сидит в транспорте
  use?: { anim: string; off: boolean; left: number }; // ест, пьёт, блокирует, целится
  main?: string; // "minecraft:golden_apple"
  off?: string;
  armor?: { head: string | null; chest: string | null; legs: string | null; feet: string | null };
  fire?: boolean; // горит
  invis?: boolean; // невидимость: тело прозрачное, броня и предметы остаются
  glow?: boolean; // свечение (эффект «Свечение» или стрела со свечением)
  fx?: string[]; // активные эффекты зелий ("effect.minecraft.speed")
};

export type Frame = {
  pose: string;
  torso: string;
  head: string;
  armR: string;
  armL: string;
  legR: string;
  legL: string;
  hurt: boolean; // true один раз на каждый полученный удар
};

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const rate = (dt: number, r: number) => 1 - Math.exp(-r * dt);
const deg = (n: number) => `${n.toFixed(2)}deg`;

// +X вперёд для рук и ног (положительный rotateX в CSS поднимает руку вперёд, если модель смотрит на зрителя)
const REST: Frame = {
  pose: "none",
  torso: "none",
  head: "none",
  armR: "none",
  armL: "none",
  legR: "none",
  legL: "none",
  hurt: false,
};

export class LiveAnimator {
  private phase = 0;
  private speed = 0;
  private headYaw = 0;
  private pitch = 0;
  private lean = 0;
  private lying = 0; // 0 стоит, 1 лежит (плавает, летит, спит)
  private lyingSign = -1;
  private use = 0;
  private useAnim = "NONE";
  private useOff = false;
  private swingSeen: number | null = null;
  private swingT0 = -1e9;
  private hurtSeen: number | null = null;
  private hurtPending = false;

  reset() {
    Object.assign(this, new LiveAnimator());
  }

  /** dt в секундах, now в миллисекундах (performance.now) */
  update(dt: number, now: number, s: AvatarSample | null): Frame {
    if (!s) {
      // данных нет: плавно возвращаемся в стойку
      s = {
        pose: "STANDING", speed: 0, sprint: false, head: 0, pitch: 0, swing: this.swingSeen ?? 0,
        hurt: this.hurtSeen ?? 0, lefty: false, ride: false,
      };
    }
    // события-счётчики: первый кадр только запоминаем значение
    if (this.swingSeen !== null && s.swing !== this.swingSeen) this.swingT0 = now;
    this.swingSeen = s.swing;
    if (this.hurtSeen !== null && s.hurt !== this.hurtSeen) this.hurtPending = true;
    this.hurtSeen = s.hurt;

    const lyingNow = s.pose === "SWIMMING" || s.pose === "FALL_FLYING" || s.pose === "SPIN_ATTACK" || s.pose === "SLEEPING";
    if (lyingNow) this.lyingSign = s.pose === "SLEEPING" ? 1 : -1; // спит на спине, плывёт лицом вниз
    this.lying += ((lyingNow ? 1 : 0) - this.lying) * rate(dt, 7);
    const crouch = s.pose === "CROUCHING" ? 1 : 0;
    this.lean += ((crouch * -26 + (s.sprint && !lyingNow ? -9 : 0)) - this.lean) * rate(dt, 12);

    const moving = lyingNow || s.ride ? 0 : s.speed;
    this.speed += (moving - this.speed) * rate(dt, 9);
    this.phase += this.speed * 2.66 * 20 * dt;

    const amp = clamp(this.speed / 0.21, 0, 1.3) * 34;
    const sw = Math.sin(this.phase) * amp;
    const breathe = Math.sin(now / 850) * 2.2 * (1 - clamp(this.speed / 0.05, 0, 1));
    let legL = sw;
    let legR = -sw;
    let armR = sw * 0.95 + breathe;
    let armL = -sw * 0.95 - breathe;

    if (s.ride) legL = legR = 82;
    if (s.pose === "SWIMMING" || s.pose === "SPIN_ATTACK") {
      const f = Math.sin(now / 95) * 26;
      legL = f;
      legR = -f;
      const a = Math.sin(now / 230) * 70;
      armR = a + 60;
      armL = -a + 60;
    } else if (s.pose === "FALL_FLYING") {
      legL = legR = 0;
      armR = armL = 0;
    } else if (s.pose === "SLEEPING") {
      legL = legR = armR = armL = 0;
    }

    // рука, которая бьёт и держит предмет
    const mainIsL = s.lefty;
    const arms = { armR, armL };
    let yawR = 0;
    let yawL = 0;

    // использование предмета: еда, питьё, щит, лук
    const using = s.use && !lyingNow;
    if (using) {
      this.useAnim = s.use!.anim;
      this.useOff = s.use!.off;
    }
    this.use += ((using ? 1 : 0) - this.use) * rate(dt, 14);
    if (this.use > 0.01) {
      const bothUp = /BOW|CROSSBOW/i.test(this.useAnim);
      const block = /BLOCK/i.test(this.useAnim);
      const eat = /EAT|DRINK/i.test(this.useAnim);
      const useIsL = this.useOff ? !mainIsL : mainIsL;
      const target = block ? 52 : eat ? 98 + Math.sin(now / 70) * 7 : 92;
      const inward = block ? 38 : eat ? 26 : 8;
      const raise = (isL: boolean) => {
        const k = this.use;
        if (isL) {
          arms.armL = arms.armL * (1 - k) + target * k;
          yawL = -inward * k;
        } else {
          arms.armR = arms.armR * (1 - k) + target * k;
          yawR = inward * k;
        }
      };
      raise(useIsL);
      if (bothUp) raise(!useIsL);
    }

    // взмах: рука проходит вперёд и возвращается за 280 мс
    const p = (now - this.swingT0) / 280;
    if (p >= 0 && p < 1 && !lyingNow) {
      const a = Math.sin(Math.PI * Math.sqrt(p));
      const swingArm = mainIsL ? "armL" : "armR";
      arms[swingArm] = arms[swingArm] * (1 - a * 0.85) + 118 * a;
    }

    // голова: поворот и наклон, лёгкое сглаживание, чтобы 10 обновлений в секунду не дёргали модель
    this.headYaw += (clamp(s.head, -75, 75) - this.headYaw) * rate(dt, 16);
    this.pitch += (clamp(s.pitch, -70, 70) - this.pitch) * rate(dt, 16);
    const headX = -this.pitch - this.lean * 0.6 * (1 - this.lying);

    const lie = this.lying * 82 * this.lyingSign;
    const hurt = this.hurtPending;
    this.hurtPending = false;

    return {
      pose: this.lying > 0.01 ? `rotateX(${deg(lie)})` : "none",
      torso: `rotateX(${deg(this.lean)})`,
      head: `rotateY(${deg(-this.headYaw)}) rotateX(${deg(headX)})`,
      armR: `rotateY(${deg(yawR)}) rotateX(${deg(arms.armR)})`,
      armL: `rotateY(${deg(yawL)}) rotateX(${deg(arms.armL)})`,
      legR: `rotateX(${deg(legR)})`,
      legL: `rotateX(${deg(legL)})`,
      hurt,
    };
  }

  static rest(): Frame {
    return { ...REST };
  }
}

// ---------- Броня: цвета материалов, текстуры игры не нужны ----------
export type ArmorSlot = "head" | "chest" | "legs" | "feet";

const MATERIALS: [RegExp, string][] = [
  [/leather/, "#a5673f"],
  [/chainmail/, "#8d9296"],
  [/iron/, "#dcdcdc"],
  [/gold/, "#f3d34a"],
  [/diamond/, "#4be3cf"],
  [/netherite/, "#4b4349"],
  [/turtle/, "#3fa94a"],
  [/copper/, "#c86f4a"],
];
const PIECE: Record<ArmorSlot, RegExp> = {
  head: /(helmet|turtle_shell|cap)$/,
  chest: /(chestplate|tunic)$/,
  legs: /(leggings|pants)$/,
  feet: /(boots)$/,
};

/** Цвет брони по id предмета ("minecraft:iron_helmet") или null, если это не броня из набора */
export function armorColor(slot: ArmorSlot, id: string | null | undefined): string | null {
  if (!id) return null;
  const name = id.includes(":") ? id.split(":")[1] : id;
  if (!PIECE[slot].test(name)) return null;
  for (const [re, color] of MATERIALS) if (re.test(name)) return color;
  return "#8f8f8f"; // чужая или модовая броня: серая
}

/** "minecraft:golden_apple" -> "Golden apple" */
export function prettyItem(id: string | null | undefined): string {
  if (!id) return "";
  const raw = (id.includes(":") ? id.split(":")[1] : id).replace(/_/g, " ");
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/**
 * Ключ текстуры брони, которую присылает мод: "minecraft:armor/iron/1" (слой 1: шлем, нагрудник, ботинки)
 * или ".../2" (слой 2: поножи). null, если предмет не похож на броню (тыква на голове, элитры).
 */
export function armorRef(slot: ArmorSlot, id: string | null | undefined): { key: string; layer: 1 | 2; mat: string } | null {
  if (!id) return null;
  const ns = id.includes(":") ? id.split(":")[0] : "minecraft";
  const name = id.includes(":") ? id.split(":")[1] : id;
  const m = /^(.+)_(helmet|chestplate|leggings|boots)$/.exec(name);
  if (!m) return null;
  const want: Record<ArmorSlot, string> = { head: "helmet", chest: "chestplate", legs: "leggings", feet: "boots" };
  if (m[2] !== want[slot]) return null;
  const layer = slot === "legs" ? 2 : 1;
  return { key: `${ns}:armor/${m[1]}/${layer}`, layer, mat: m[1] };
}

// ---------- Эффекты зелий: цвета частиц как в игре ----------
const EFFECT_COLORS: Record<string, number> = {
  speed: 0x33ebff, slowness: 0x8bafe0, haste: 0xd9c043, mining_fatigue: 0x4a4217, strength: 0x932423,
  instant_health: 0xf82423, instant_damage: 0xa9656a, jump_boost: 0xfdff84, nausea: 0x551d4a,
  regeneration: 0xcd5cab, resistance: 0x99453a, fire_resistance: 0xe49a3a, water_breathing: 0x2e5299,
  invisibility: 0x7f8392, blindness: 0x1f1f23, night_vision: 0x1f1fa1, hunger: 0x587653, weakness: 0x484d48,
  poison: 0x4e9331, wither: 0x352a27, health_boost: 0xf87d23, absorption: 0x2552a5, saturation: 0xf82423,
  glowing: 0x94a061, levitation: 0xceffff, luck: 0x59c106, unluck: 0xc0a44d, slow_falling: 0xf3cfb9,
  conduit_power: 0x1dc2d1, dolphins_grace: 0x88a3be, bad_omen: 0x0b6138, hero_of_the_village: 0x44ff44,
  darkness: 0x292721, infested: 0x8c9b8b, oozing: 0x99ffa3, weaving: 0x78695a, wind_charged: 0xbdc9ff,
  raid_omen: 0xde9000, trial_omen: 0x16a6a6,
};
const EFFECT_ALIAS: Record<string, string> = { jump: "jump_boost", damage_boost: "strength", digSpeed: "haste", digSlowDown: "mining_fatigue", moveSpeed: "speed", moveSlowdown: "slowness" };

/** "effect.minecraft.speed" -> "r, g, b" среднего цвета всех эффектов, как у частиц в игре; "" если эффектов нет */
export function effectColor(list: string[] | undefined): string {
  if (!list || !list.length) return "";
  let r = 0, g = 0, b = 0;
  for (const raw of list) {
    const parts = raw.split(".");
    const name = EFFECT_ALIAS[parts[parts.length - 1]] ?? parts[parts.length - 1];
    let c = parts[1] === "minecraft" || parts.length < 3 ? EFFECT_COLORS[name] : undefined;
    if (c === undefined) {
      let h = 2166136261; // чужой эффект: стабильный цвет из названия
      for (let i = 0; i < raw.length; i++) h = Math.imul(h ^ raw.charCodeAt(i), 16777619);
      const q = h >>> 0;
      c = ((127 + (q & 127)) << 16) | ((127 + ((q >> 7) & 127)) << 8) | (127 + ((q >> 14) & 127));
    }
    r += (c >> 16) & 255; g += (c >> 8) & 255; b += c & 255;
  }
  const n = list.length;
  return `${Math.round(r / n)}, ${Math.round(g / n)}, ${Math.round(b / n)}`;
}
