import type { Row } from "../build";

// Тема профиля (вкладка «Тема» в редакторе профиля).
// Порядок: ru, uk, en, pl, de, es, fr, pt, tr, ja, zh-CN
// «Тема», «Свой акцентный цвет», «Сбросить» и названия тем уже есть: они используются в настройках.
const rows: Row[] = [
  [
    "Тема профиля",
    "Тема профілю",
    "Profile theme",
    "Motyw profilu",
    "Profil-Design",
    "Tema del perfil",
    "Thème du profil",
    "Tema do perfil",
    "Profil teması",
    "プロフィールのテーマ",
    "个人资料主题",
  ],
  [
    "Как у зрителя",
    "Тема глядача",
    "Viewer's theme",
    "Motyw oglądającego",
    "Design des Betrachters",
    "Tema del visitante",
    "Thème du visiteur",
    "Tema do visitante",
    "İzleyenin teması",
    "閲覧者のテーマ",
    "访客主题",
  ],
  [
    "Эту тему увидят все, кто открывает ваш профиль. На тему вашего лаунчера, которая выбирается в настройках, она не влияет.",
    "Цю тему побачать усі, хто відкриває ваш профіль. На тему вашого лаунчера, що обирається в налаштуваннях, вона не впливає.",
    "Everyone who opens your profile will see this theme. It doesn't affect your own launcher theme, which you choose in Settings.",
    "Ten motyw zobaczą wszyscy, którzy otworzą Twój profil. Nie wpływa on na motyw Twojego launchera wybierany w ustawieniach.",
    "Dieses Design sehen alle, die dein Profil öffnen. Es hat keinen Einfluss auf das Design deines Launchers, das du in den Einstellungen wählst.",
    "Todos los que abran tu perfil verán este tema. No afecta al tema de tu launcher, que se elige en los ajustes.",
    "Tous ceux qui ouvrent votre profil verront ce thème. Il n'affecte pas le thème de votre launcher, que vous choisissez dans les paramètres.",
    "Todos que abrirem o seu perfil verão este tema. Ele não afeta o tema do seu launcher, que é escolhido nas configurações.",
    "Profilinizi açan herkes bu temayı görür. Ayarlardan seçtiğiniz başlatıcı temasını etkilemez.",
    "プロフィールを開いた全員にこのテーマが表示されます。設定で選ぶランチャー自体のテーマには影響しません。",
    "所有打开你个人资料的人都会看到这个主题。它不会影响你在设置中选择的启动器主题。",
  ],
];

export default rows;