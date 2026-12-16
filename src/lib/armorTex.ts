import { reactive } from "vue";

// Атласы брони для живого аватара. Мод присылает PNG 64x32 из игры; здесь из него собираем то, что нужно модели:
//  - n: обычная текстура (кожаная броня подкрашена, поверх неё слой overlay);
//  - f: та же текстура, отражённая по горизонтали, для левой руки и ноги (в игре они зеркальные);
//  - h: высота атласа в «единицах ширины 64» (32 для обычной 64x32, 64 для квадратной).
export type Atlas = { n: string; f: string; h: number };

export const atlases = reactive(new Map<string, Atlas | null>()); // null = строится или не вышло

/** Цвет неокрашенной кожаной брони в игре */
export const LEATHER_DEFAULT = 0xa06540;

function load(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("armor texture"));
    img.src = url;
  });
}

/** Собирает атлас. tint: цвет 0xRRGGBB для кожаной брони, null для остальной. */
export async function buildAtlas(base: string, overlay: string | undefined, tint: number | null): Promise<Atlas> {
  const img = await load(base);
  const w = img.width;
  const h = img.height;
  if (w < 16 || w > 1024 || h < 8 || h > 1024) throw new Error("armor texture size");
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingEnabled = false;
  g.drawImage(img, 0, 0);
  if (tint !== null) {
    const d = g.getImageData(0, 0, w, h);
    const r = (tint >> 16) & 255;
    const gg = (tint >> 8) & 255;
    const b = tint & 255;
    for (let i = 0; i < d.data.length; i += 4) {
      d.data[i] = (d.data[i] * r) / 255;
      d.data[i + 1] = (d.data[i + 1] * gg) / 255;
      d.data[i + 2] = (d.data[i + 2] * b) / 255;
    }
    g.putImageData(d, 0, 0);
  }
  if (overlay) {
    try {
      const o = await load(overlay);
      g.drawImage(o, 0, 0, w, h);
    } catch {
      // слоя нет: остаётся основа
    }
  }
  const f = document.createElement("canvas");
  f.width = w;
  f.height = h;
  const fg = f.getContext("2d")!;
  fg.imageSmoothingEnabled = false;
  fg.translate(w, 0);
  fg.scale(-1, 1);
  fg.drawImage(c, 0, 0);
  return { n: c.toDataURL("image/png"), f: f.toDataURL("image/png"), h: (64 * h) / w };
}

/** Размер PNG из base64 data-url без загрузки картинки (ширина и высота лежат в первых 24 байтах) */
export function pngSize(url: string): { w: number; h: number } | null {
  const i = url.indexOf("base64,");
  if (i < 0) return null;
  try {
    const bin = atob(url.slice(i + 7, i + 7 + 40));
    const dv = (o: number) => ((bin.charCodeAt(o) << 24) | (bin.charCodeAt(o + 1) << 16) | (bin.charCodeAt(o + 2) << 8) | bin.charCodeAt(o + 3)) >>> 0;
    return { w: dv(16), h: dv(20) };
  } catch {
    return null;
  }
}
