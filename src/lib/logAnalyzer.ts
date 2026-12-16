import { t } from "./i18n";

// Разбор лога игры без ИИ: подсветка строк, фильтр «только важное» и поиск типовых причин вылета.

export type LineLevel = "error" | "warn" | "plain";
export type LogLine = { text: string; level: LineLevel };
export type Problem = { level: "error" | "warn" | "info"; title: string; detail?: string; fix?: string };

const ERR_RE = /level="(?:ERROR|FATAL)"|[\[/](?:ERROR|FATAL)\]|Exception|Caused by:|OutOfMemoryError|^\s*Description:/;
const WARN_RE = /level="WARN"|[\[/]WARN\]/;
const AT_RE = /^\s+at\s/;
const HEADER_LINES = 8;
const MAX_IMPORTANT = 400;

export function classify(line: string): LineLevel {
  if (ERR_RE.test(line)) return "error";
  if (WARN_RE.test(line)) return "warn";
  return "plain";
}

export function parseLines(text: string): LogLine[] {
  return text.split(/\r?\n/).map((t) => ({ text: t, level: classify(t) }));
}

// ошибки + начало стека после каждой + предупреждения про моды и зависимости + шапка лога
export function importantLines(lines: LogLine[]): LogLine[] {
  const keep = new Set<number>();
  for (let i = 0; i < Math.min(HEADER_LINES, lines.length); i++) keep.add(i);

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.level === "error") {
      keep.add(i);
      let n = 0;
      for (let j = i + 1; j < lines.length && n < 8 && AT_RE.test(lines[j].text); j++, n++) keep.add(j);
    } else if (l.level === "warn" && /mixin|depend|missing|incompatible|mod\b/i.test(l.text)) {
      keep.add(i);
    }
  }

  const out = [...keep].sort((a, b) => a - b).map((i) => lines[i]);
  return out.length > MAX_IMPORTANT ? [...out.slice(0, HEADER_LINES), ...out.slice(-(MAX_IMPORTANT - HEADER_LINES))] : out;
}

const JAVA_BY_CLASS = (v: number) => v - 44; // 52 → 8, 61 → 17, 65 → 21

export function analyze(text: string): Problem[] {
  const out: Problem[] = [];
  const add = (p: Problem) => {
    if (!out.some((x) => x.title === p.title && x.detail === p.detail)) out.push(p);
  };

  if (/OutOfMemoryError/.test(text)) {
    add({
      level: "error",
      title: t("Не хватает памяти"),
      detail: t("Игра упала с OutOfMemoryError: выделенной ей оперативной памяти мало."),
      fix: t("Увеличь максимум ОЗУ в настройках сборки или в Настройки → Java. Для сборки с модами обычно нужно 4–6 ГБ."),
    });
  }

  const cls = /class file version (\d+)/.exec(text);
  if (cls || /UnsupportedClassVersionError|compiled by a more recent version of the Java Runtime/.test(text)) {
    const need = cls ? JAVA_BY_CLASS(Number(cls[1])) : null;
    add({
      level: "error",
      title: t("Версия Java не подходит"),
      detail: need ? t("Мод или игра требуют Java {need} или новее.", { need }) : t("Мод или игра собраны под более новую Java."),
      fix: t("В настройках сборки выбери подходящую версию Java, а в Настройки → Java нажми «Авто»."),
    });
  }

  // Fabric / Quilt: отсутствует обязательная зависимость
  for (const m of text.matchAll(/HARD_DEP\w*\s+([\w-]+)\s+\S+\s+\{depends\s+([\w-]+)/g)) {
    add({
      level: "error",
      title: t("Моду «{mod}» нужен «{dep}»", { mod: m[1], dep: m[2] }),
      detail: t("Зависимость «{dep}» не установлена или отключена.", { dep: m[2] }),
      fix: t("Установи или включи «{dep}» во вкладке «Моды».", { dep: m[2] }),
    });
    if (out.length >= 6) break;
  }
  for (const m of text.matchAll(/requires (?:any version of |version \S+ or later of )?(?:mod )?'?([\w.-]+)'?,? which is missing/gi)) {
    add({
      level: "error",
      title: t("Не хватает мода «{mod}»", { mod: m[1] }),
      detail: t("Один из модов требует его, но его нет в сборке."),
      fix: t("Установи «{mod}» во вкладке «Моды».", { mod: m[1] }),
    });
  }

  // Forge: обязательные зависимости
  for (const m of text.matchAll(/Mod ID: '([^']+)', Requested by: '([^']+)'(?:, Expected range: '([^']*)')?/g)) {
    add({
      level: "error",
      title: t("Моду «{mod}» нужен «{dep}»", { mod: m[2], dep: m[1] }),
      detail: m[3] ? t("Нужная версия: {v}.", { v: m[3] }) : undefined,
      fix: t("Установи или обнови «{dep}» во вкладке «Моды».", { dep: m[1] }),
    });
  }

  if (/Mixin (?:apply|transformation|prepare)[^\n]*failed|MixinApplyError|InvalidInjectionException/.test(text)) {
    const cfg = /([\w-]+)\.mixins?\.json|mixins\.([\w-]+)\.json/.exec(text);
    const who = cfg?.[1] ?? cfg?.[2];
    add({
      level: "error",
      title: t("Конфликт модов (Mixin)"),
      detail: who ? t("Не удалось применить изменения мода «{mod}»: он несовместим с другим модом или версией игры.", { mod: who }) : t("Один из модов не смог внести изменения в игру."),
      fix: who ? t("Обнови или отключи «{mod}», потом проверь остальные моды, которые меняют то же самое.", { mod: who }) : t("Обнови моды или отключай их по одному, пока игра не запустится."),
    });
  }

  if (/Duplicate mods? found|duplicate mod ID|Found duplicate mods/i.test(text)) {
    add({
      level: "error",
      title: t("Один мод установлен дважды"),
      detail: t("В папке mods лежат две версии одного мода."),
      fix: t("Оставь одну версию, лишнюю отключи или удали."),
    });
  }

  const mc = /Mod '([^']+)'[^\n]*requires[^\n]*minecraft/i.exec(text);
  if (mc) {
    add({
      level: "error",
      title: t("Мод «{mod}» не для этой версии Minecraft", { mod: mc[1] }),
      fix: t("Скачай версию мода под версию игры в сборке."),
    });
  }

  if (/Invalid or corrupt jar|zip file is empty|ZipException|Mod file [^\n]+ is not valid/i.test(text)) {
    add({
      level: "error",
      title: t("Повреждённый файл мода"),
      detail: t("Один из .jar не открывается."),
      fix: t("Скачай проблемный мод заново."),
    });
  }

  if (/GLFW error \d+|Pixel format not accepted|OpenGL (?:error|Error)/.test(text)) {
    add({
      level: "error",
      title: t("Проблема с графикой (OpenGL)"),
      detail: t("Видеокарта или драйвер не смогли создать окно игры."),
      fix: t("Обнови драйвер видеокарты. Если у тебя ноутбук, запускай игру на дискретной видеокарте."),
    });
  }

  const desc = /^\s*Description:\s*(.+)$/m.exec(text);
  if (desc) add({ level: "info", title: t("Описание от игры"), detail: desc[1].trim() });

  // общая причина, если конкретных правил не нашлось
  if (!out.some((p) => p.level === "error")) {
    const causes = [...text.matchAll(/^\s*Caused by:\s*(.+)$/gm)];
    const root = causes.length ? causes[causes.length - 1][1] : /^.*(?:[\w.$]+Exception|[\w.$]+Error):.*$/m.exec(text)?.[0];
    if (root) {
      add({
        level: "error",
        title: t("Причина вылета"),
        detail: root.trim().slice(0, 300),
        fix: t("Эта строка ниже всего в цепочке ошибок. Если непонятно, отправь отфильтрованный лог на диагностику с ИИ."),
      });
    }
  }

  return out.slice(0, 8);
}