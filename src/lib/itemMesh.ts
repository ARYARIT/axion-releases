// Объёмная модель предмета в руке из его текстуры Minecraft.
// Как в игре: плоский спрайт «выдавлен» на толщину пикселя. Две плоскости с текстурой (лицо и изнанка)
// плюс узкие грани по контуру: у каждого непрозрачного пикселя, рядом с которым пусто.
// Блоки рисуются кубиком с этой же текстурой на всех гранях.

export type MeshFace = { key: string; style: Record<string, string> };
export type ItemMesh = { faces: MeshFace[]; handheld: boolean; size: number; cube: boolean };

// как в игре: инструменты и оружие держатся за рукоять и торчат вперёд, остальное (еда, предметы) держится по центру
const HANDHELD = /(sword|pickaxe|_axe$|^axe$|shovel|_hoe$|trident|fishing_rod|on_a_stick|^stick$|bone$|blaze_rod|breeze_rod|mace|shears|brush|flint_and_steel|spear|bow$|crossbow)/;

const u = (n: number) => `calc(var(--s) * ${n.toFixed(4)})`;
const ALPHA = 24;

function load(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("texture load failed"));
    img.src = url;
  });
}

export async function buildItemMesh(id: string, kind: "item" | "block", url: string): Promise<ItemMesh | null> {
  let img: HTMLImageElement;
  try {
    img = await load(url);
  } catch {
    return null;
  }
  const name = id.includes(":") ? id.split(":")[1] : id;
  const faces: MeshFace[] = [];

  if (kind === "block") {
    const S = 7;
    const sides: [string, string, number][] = [
      ["front", `translateZ(${u(S / 2)})`, 1],
      ["back", `rotateY(180deg) translateZ(${u(S / 2)})`, 0.78],
      ["right", `rotateY(-90deg) translateZ(${u(S / 2)})`, 0.88],
      ["left", `rotateY(90deg) translateZ(${u(S / 2)})`, 0.88],
      ["top", `rotateX(90deg) translateZ(${u(S / 2)})`, 1.12],
      ["bottom", `rotateX(-90deg) translateZ(${u(S / 2)})`, 0.6],
    ];
    for (const [n, tf, shade] of sides) {
      faces.push({
        key: `c-${n}`,
        style: {
          width: u(S), height: u(S), marginLeft: u(-S / 2), marginTop: u(-S / 2), transform: tf,
          backgroundImage: `url("${url}")`, backgroundSize: `100% ${(img.height > img.width ? img.height / img.width : 1) * 100}%`,
          backgroundPosition: "0 0", filter: `brightness(${shade})`, backfaceVisibility: "hidden",
        },
      });
    }
    return { faces, handheld: false, size: S, cube: true };
  }

  // у анимированных предметов (часы, компас) картинка вытянута в столбик кадров: берём первый
  const w = img.width;
  const h = Math.min(img.height, img.width);
  if (!w || !h) return null;
  const handheld = HANDHELD.test(name);
  const S = handheld ? 13 : 9; // размер спрайта в единицах модели (рука длиной 12)
  const px = S / Math.max(w, h); // сторона одного пикселя
  const T = Math.max(px, 0.55); // толщина «выдавливания»
  const W = px * w;
  const H = px * h;

  const base = {
    width: u(W), height: u(H), marginLeft: u(-W / 2), marginTop: u(-H / 2),
    backgroundImage: `url("${url}")`, backgroundSize: `100% ${(img.height / h) * 100}%`, backgroundPosition: "0 0",
    backgroundRepeat: "no-repeat", imageRendering: "pixelated",
    // каждая плоскость видна только со своей стороны, иначе задняя просвечивает зеркальной копией
    backfaceVisibility: "hidden",
  };
  faces.push({ key: "front", style: { ...base, transform: `translateZ(${u(T / 2)})` } });
  faces.push({ key: "back", style: { ...base, transform: `rotateY(180deg) translateZ(${u(T / 2)})` } });

  // контур: читаем пиксели и добавляем грани там, где за непрозрачным пикселем пусто
  if (w <= 48 && h <= 48) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d", { willReadFrequently: true });
    if (g) {
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, w, h).data;
      const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && d[(y * w + x) * 4 + 3] > ALPHA;
      let count = 0;
      for (let y = 0; y < h && count < 800; y++) {
        for (let x = 0; x < w; x++) {
          if (!solid(x, y)) continue;
          const i = (y * w + x) * 4;
          const col = `rgb(${d[i]}, ${d[i + 1]}, ${d[i + 2]})`;
          const cx = -W / 2 + (x + 0.5) * px;
          const cy = -H / 2 + (y + 0.5) * px;
          const add = (dir: string, shade: number, tf: string, fw: number, fh: number) => {
            faces.push({
              key: `e${x}_${y}_${dir}`,
              style: { width: u(fw), height: u(fh), marginLeft: u(-fw / 2), marginTop: u(-fh / 2), transform: tf, background: col, filter: `brightness(${shade})` },
            });
            count++;
          };
          if (!solid(x, y - 1)) add("t", 1.1, `translate3d(${u(cx)}, ${u(cy - px / 2)}, 0) rotateX(90deg)`, px, T);
          if (!solid(x, y + 1)) add("b", 0.6, `translate3d(${u(cx)}, ${u(cy + px / 2)}, 0) rotateX(90deg)`, px, T);
          if (!solid(x - 1, y)) add("l", 0.85, `translate3d(${u(cx - px / 2)}, ${u(cy)}, 0) rotateY(90deg)`, T, px);
          if (!solid(x + 1, y)) add("r", 0.85, `translate3d(${u(cx + px / 2)}, ${u(cy)}, 0) rotateY(90deg)`, T, px);
        }
      }
    }
  }
  return { faces, handheld, size: S, cube: false };
}
