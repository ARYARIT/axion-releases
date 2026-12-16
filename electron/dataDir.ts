// Папка данных лаунчера = app.getPath('userData').
// Этот файл должен импортироваться ПЕРВЫМ в electron/main.ts: `import "./dataDir";`
// Он срабатывает при импорте, до того как db.ts и остальные успеют прочитать путь.
//
// Перенос делается при следующем запуске, пока ни один процесс не держит файлы
// (иначе база и Local Storage скопировались бы повреждёнными).
import { app } from "electron";
import fs from "node:fs";
import path from "node:path";

type Boot = { dataDir?: string; pendingMove?: { from: string; to: string } };

// bootstrap лежит в appData, а не в userData, чтобы его можно было найти до переноса
const bootFile = path.join(app.getPath("appData"), "nexusmc-bootstrap.json");

function readBoot(): Boot {
  try {
    return JSON.parse(fs.readFileSync(bootFile, "utf8"));
  } catch {
    return {};
  }
}
function writeBoot(b: Boot) {
  fs.writeFileSync(bootFile, JSON.stringify(b, null, 2));
}

export function scheduleMove(to: string) {
  const b = readBoot();
  b.pendingMove = { from: app.getPath("userData"), to };
  writeBoot(b);
}

function init() {
  const boot = readBoot();
  if (boot.pendingMove) {
    const { from, to } = boot.pendingMove;
    try {
      fs.mkdirSync(to, { recursive: true });
      fs.cpSync(from, to, {
        recursive: true,
        filter: (src) => !/^(Singleton(Lock|Cookie|Socket)|lockfile)$/.test(path.basename(src)),
      });
      boot.dataDir = to; // меняем путь только если копирование прошло
    } catch (e) {
      console.error("Перенос данных не удался, остаёмся на старой папке:", e);
    }
    delete boot.pendingMove;
    writeBoot(boot);
  }
  if (boot.dataDir && fs.existsSync(boot.dataDir)) {
    app.setPath("userData", boot.dataDir);
  }
}

init();