// Превращает жёстко прописанные цвета в переменные темы, чтобы смена темы и акцента работала.
//   node scripts/themeify.mjs          показать, что будет заменено (ничего не меняет)
//   node scripts/themeify.mjs --write  применить
// Значения по умолчанию в appearance.css совпадают с текущими цветами, поэтому вид не меняется.
import fs from "node:fs";
import path from "node:path";

const write = process.argv.includes("--write");
const ROOT = path.resolve("src");
const SKIP = new Set(["appearance.css", "SettingsPage.vue", "ColorPicker.vue"]);

const RULES = [
  [/rgba\(\s*239\s*,\s*118\s*,\s*45\s*,\s*([\d.]+)\s*\)/gi, (_m, a) => `color-mix(in srgb, var(--accent) ${Math.round(parseFloat(a) * 100)}%, transparent)`],
  [/#ef762d\b/gi, "var(--accent)"],
  [/#10090b\b/gi, "var(--bg)"],
  [/#050706\b/gi, "var(--bg-deep)"],
];

function convert(text) {
  let count = 0;
  let out = text;
  for (const [re, to] of RULES) {
    out = out.replace(re, (...args) => {
      count++;
      return typeof to === "function" ? to(...args) : to;
    });
  }
  return { out, count };
}

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (/\.(css|vue)$/.test(e.name) && !SKIP.has(e.name)) acc.push(p);
  }
  return acc;
}

const left = new Map();
let total = 0;
for (const file of walk(ROOT)) {
  const src = fs.readFileSync(file, "utf8");
  let result = src;
  let count = 0;
  if (file.endsWith(".vue")) {
    result = src.replace(/(<style[^>]*>)([\s\S]*?)(<\/style>)/g, (_m, a, body, c) => {
      const r = convert(body);
      count += r.count;
      return a + r.out + c;
    });
  } else {
    const r = convert(src);
    result = r.out;
    count = r.count;
  }
  if (count) {
    console.log(`${count.toString().padStart(4)}  ${path.relative(process.cwd(), file)}`);
    total += count;
    if (write) fs.writeFileSync(file, result);
  }
  for (const m of result.match(/#[0-9a-f]{6}\b/gi) ?? []) {
    const k = m.toLowerCase();
    left.set(k, (left.get(k) ?? 0) + 1);
  }
}
console.log(`\n${write ? "Заменено" : "Будет заменено"}: ${total}`);
console.log("Остальные цвета (самые частые), для панелей и рамок тем:");
for (const [c, n] of [...left].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`  ${c}  ×${n}`);
if (!write) console.log('\nЧтобы применить: node scripts/themeify.mjs --write');
