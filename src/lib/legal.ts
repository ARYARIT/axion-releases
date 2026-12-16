// Пользовательское соглашение и политика конфиденциальности (показываются в мастере первого запуска).
// ВАЖНО: перед выпуском замените значения в LEGAL_CONTACT. Это шаблон, а не юридическая консультация.
export const LEGAL_VERSION = "2026-12";

export const LEGAL_CONTACT = {
  name: "ARYARIT", // как вас называть: имя разработчика или команды
  email: "hgjjk926@gmail.com", // ← ВПИШИТЕ свою почту для обращений
};

type Doc = { title: string; sections: { h: string; p: string[] }[] };

const ru: Doc = {
  title: "Пользовательское соглашение и политика конфиденциальности",
  sections: [
    {
      h: "1. Что такое Axion",
      p: [
        `Axion (далее «Лаунчер») — неофициальная программа для запуска Minecraft, установки сборок и модов, общения с друзьями. Разработчик: ${LEGAL_CONTACT.name}. Связь: ${LEGAL_CONTACT.email}.`,
        "Лаунчер не связан с Mojang Studios, Microsoft, Modrinth, CurseForge и другими упомянутыми сервисами. Minecraft является товарным знаком Mojang Studios. Для игры нужна легальная копия Minecraft.",
      ],
    },
    {
      h: "2. Условия использования",
      p: [
        "Используя Лаунчер, вы соглашаетесь с этими условиями. Если вы не согласны, не используйте Лаунчер.",
        "Лаунчер предоставляется «как есть», без гарантий бесперебойной работы. Моды и сборки создают третьи лица; вы устанавливаете их на свой риск. Разработчик не отвечает за потерю игровых данных, сбои игры и действия других игроков.",
        "Запрещено: взламывать или перегружать сервисы Лаунчера, обходить ограничения, отправлять спам, оскорбления, незаконный или вредоносный контент, выдавать себя за других людей, использовать Лаунчер для нарушения правил Minecraft и сторонних сервисов. За нарушения аккаунт могут ограничить или удалить.",
        "Содержимое, которое вы публикуете (ник, аватар, сообщения, профиль), остаётся вашим, но вы разрешаете Лаунчеру показывать его другим игрокам в рамках работы сервиса.",
      ],
    },
    {
      h: "3. Какие данные мы собираем",
      p: [
        "Аккаунт: адрес электронной почты и/или данные входа через Microsoft (идентификатор профиля Minecraft), ник, пароль в виде хэша (хранится сервисом авторизации, не в открытом виде).",
        "Профиль и социальные функции: аватар и скин, уровень, опыт, достижения и статистика игры, список друзей, сообщения в личных и групповых чатах, статус («в сети», «играет»), приглашения в игру, обращения в поддержку и переписка в них.",
        "Звонки: голосовые и видеозвонки идут напрямую между участниками, сервер передаёт только служебные данные для соединения. Записи звонков мы не делаем.",
        "На вашем компьютере: сборки, настройки, журналы игры и отчёты о сбоях. Они остаются на устройстве, пока вы сами не отправите их (например, в обращении в поддержку). Токены входа Microsoft хранятся в зашифрованном виде средствами вашей системы.",
        "Мы не продаём ваши данные и не показываем рекламу.",
      ],
    },
    {
      h: "4. Для чего используются данные",
      p: [
        "Чтобы работали вход, профиль, друзья, чаты, достижения, звонки и поддержка; чтобы защищать сервис от злоупотреблений; чтобы отвечать на ваши обращения и улучшать Лаунчер.",
      ],
    },
    {
      h: "5. Сторонние сервисы",
      p: [
        "Для работы Лаунчер обращается к внешним сервисам, у которых свои политики: Supabase (хранение аккаунтов, чатов и профилей), Microsoft/Xbox/Mojang (вход и игра), Modrinth и CurseForge (каталог модов), серверы загрузчиков модов (Fabric, Forge, NeoForge, Quilt), GitHub (обновления), Giphy (поиск GIF в чатах), SoundCloud (музыка в профиле), Discord (отображение статуса, если включено), Cloudflare (голосовой помощник: ваш запрос и распознанный текст передаются для ответа).",
        "Включая соответствующие функции, вы соглашаетесь на передачу нужных для них данных этим сервисам.",
      ],
    },
    {
      h: "6. Хранение и удаление данных",
      p: [
        `Данные хранятся, пока существует ваш аккаунт. Вы можете изменить профиль в Лаунчере, а также запросить удаление аккаунта и данных, написав на ${LEGAL_CONTACT.email}. Копии могут сохраняться в резервных копиях ограниченное время.`,
        "Вы вправе запросить доступ к своим данным, их исправление и удаление, а также отозвать согласие. После отзыва согласия использование Лаунчера с онлайн-функциями станет невозможным.",
      ],
    },
    {
      h: "7. Дети",
      p: [
        "Если вам меньше 14 лет (или меньше возраста, с которого в вашей стране можно давать согласие на обработку данных), пользуйтесь Лаунчером только с согласия родителей или опекунов.",
      ],
    },
    {
      h: "8. Безопасность",
      p: [
        "Мы применяем разумные меры защиты, но абсолютную безопасность в интернете гарантировать нельзя. Не сообщайте свой пароль никому, в том числе «поддержке».",
      ],
    },
    {
      h: "9. Изменения и связь",
      p: [
        `Мы можем обновлять этот документ; о существенных изменениях сообщим в Лаунчере. Продолжая пользоваться Лаунчером, вы принимаете новую версию. Вопросы: ${LEGAL_CONTACT.email}.`,
      ],
    },
  ],
};

const en: Doc = {
  title: "Terms of Use and Privacy Policy",
  sections: [
    {
      h: "1. What Axion is",
      p: [
        `Axion (the “Launcher”) is an unofficial program for launching Minecraft, installing modpacks and mods, and chatting with friends. Developer: ${LEGAL_CONTACT.name}. Contact: ${LEGAL_CONTACT.email}.`,
        "The Launcher is not affiliated with Mojang Studios, Microsoft, Modrinth, CurseForge or any other mentioned service. Minecraft is a trademark of Mojang Studios. A legitimate copy of Minecraft is required to play.",
      ],
    },
    {
      h: "2. Terms of use",
      p: [
        "By using the Launcher you agree to these terms. If you do not agree, do not use the Launcher.",
        "The Launcher is provided “as is” with no guarantee of uninterrupted operation. Mods and modpacks are made by third parties and are installed at your own risk. The developer is not responsible for lost game data, game crashes or the actions of other players.",
        "You must not: attack or overload the Launcher’s services, bypass restrictions, send spam, insults, illegal or harmful content, impersonate others, or use the Launcher to violate the rules of Minecraft or third-party services. Accounts that violate these rules may be restricted or removed.",
        "Content you publish (nickname, avatar, messages, profile) remains yours, but you allow the Launcher to show it to other players as part of the service.",
      ],
    },
    {
      h: "3. Data we collect",
      p: [
        "Account: email address and/or Microsoft sign-in data (Minecraft profile ID), nickname, and a password hash (stored by the authentication service, never in plain text).",
        "Profile and social features: avatar and skin, level, XP, achievements and play statistics, friends list, messages in direct and group chats, status (“online”, “playing”), game invitations, support requests and their conversations.",
        "Calls: voice and video calls go directly between participants; the server only relays connection data. We do not record calls.",
        "On your computer: modpacks, settings, game logs and crash reports. They stay on your device unless you send them yourself (for example in a support request). Microsoft sign-in tokens are stored encrypted using your system’s secure storage.",
        "We do not sell your data and we do not show ads.",
      ],
    },
    {
      h: "4. How data is used",
      p: [
        "To provide sign-in, profiles, friends, chats, achievements, calls and support; to protect the service from abuse; to answer your requests and improve the Launcher.",
      ],
    },
    {
      h: "5. Third-party services",
      p: [
        "The Launcher connects to external services that have their own policies: Supabase (accounts, chats and profiles), Microsoft/Xbox/Mojang (sign-in and the game), Modrinth and CurseForge (mod catalog), mod loader servers (Fabric, Forge, NeoForge, Quilt), GitHub (updates), Giphy (GIF search in chats), SoundCloud (profile music), Discord (status display, if enabled), Cloudflare (voice assistant: your request and recognized text are sent to produce a reply).",
        "By enabling these features you agree to the necessary data being sent to those services.",
      ],
    },
    {
      h: "6. Retention and deletion",
      p: [
        `Data is kept while your account exists. You can edit your profile in the Launcher and request deletion of your account and data at ${LEGAL_CONTACT.email}. Copies may remain in backups for a limited time.`,
        "You may request access to, correction or deletion of your data, and withdraw consent. After consent is withdrawn, the Launcher’s online features can no longer be used.",
      ],
    },
    {
      h: "7. Children",
      p: [
        "If you are under 14 (or below the age at which you can consent to data processing in your country), use the Launcher only with the consent of a parent or guardian.",
      ],
    },
    {
      h: "8. Security",
      p: [
        "We use reasonable safeguards, but absolute security on the internet cannot be guaranteed. Never share your password with anyone, including “support”.",
      ],
    },
    {
      h: "9. Changes and contact",
      p: [
        `We may update this document and will announce significant changes in the Launcher. By continuing to use the Launcher you accept the new version. Questions: ${LEGAL_CONTACT.email}.`,
      ],
    },
  ],
};

// Русский и украинский пользователи читают русскую версию, остальные английскую.
export function legalDoc(lang: string): Doc {
  return lang === "ru" || lang === "uk" ? ru : en;
}
