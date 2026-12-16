import type { Tier } from "./badgeCatalog";

const BASE: Record<Tier, number> = {
  bronze: 523.25,
  silver: 587.33,
  gold: 659.25,
  diamond: 783.99,
  netherite: 880,
};

let ac: AudioContext | null = null;

export function playBadgeSound(tier: Tier) {
  try {
    ac = ac ?? new AudioContext();
    if (ac.state === "suspended") void ac.resume();
    const ctx = ac;
    const t0 = ctx.currentTime + 0.03;

    const pop = ctx.createOscillator();
    const popGain = ctx.createGain();
    pop.type = "sine";
    pop.frequency.setValueAtTime(260, t0);
    pop.frequency.exponentialRampToValueAtTime(620, t0 + 0.09);
    popGain.gain.setValueAtTime(0.0001, t0);
    popGain.gain.exponentialRampToValueAtTime(0.18, t0 + 0.01);
    popGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14);
    pop.connect(popGain);
    popGain.connect(ctx.destination);
    pop.start(t0);
    pop.stop(t0 + 0.18);

    const steps = tier === "netherite" ? [1, 1.25, 1.5, 2] : tier === "diamond" ? [1, 1.25, 1.5] : [1, 1.5];
    steps.forEach((mult, i) => {
      const start = t0 + 0.08 + i * 0.11;
      const parts: [number, number, OscillatorType][] = [
        [1, 0.2, "sine"],
        [2, 0.07, "sine"],
        [3.01, 0.035, "triangle"],
      ];
      for (const [k, vol, type] of parts) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = type;
        o.frequency.value = BASE[tier] * mult * k;
        g.gain.setValueAtTime(0.0001, start);
        g.gain.exponentialRampToValueAtTime(vol, start + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, start + 1.1 + i * 0.1);
        o.connect(g);
        g.connect(ctx.destination);
        o.start(start);
        o.stop(start + 1.4 + i * 0.1);
      }
    });
  } catch {}
}