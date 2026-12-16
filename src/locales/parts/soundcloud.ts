import type { Row } from "../build";

// Порядок: ru, uk, en, pl, de, es, fr, pt, tr, ja, zh-CN
const soundcloud: Row[] = [
  // ---------- SoundCloudClipModal ----------
  ["Выбор фрагмента песни", "Вибір фрагмента пісні", "Choose a song clip", "Wybór fragmentu utworu", "Songausschnitt auswählen", "Elegir fragmento de la canción", "Choisir un extrait du morceau", "Escolher trecho da música", "Şarkı bölümü seç", "曲の一部を選択", "选择歌曲片段"],
  ["Закрыть", "Закрити", "Close", "Zamknij", "Schließen", "Cerrar", "Fermer", "Fechar", "Kapat", "閉じる", "关闭"],
  ["Открыть на SoundCloud", "Відкрити на SoundCloud", "Open on SoundCloud", "Otwórz w SoundCloud", "Auf SoundCloud öffnen", "Abrir en SoundCloud", "Ouvrir sur SoundCloud", "Abrir no SoundCloud", "SoundCloud'da aç", "SoundCloudで開く", "在 SoundCloud 上打开"],
  [
    "Выберите отрезок до {max} сек: он будет играть по кругу в вашем профиле. Перетащите окно по шкале или двигайте его стрелками (Shift — по 5 секунд).",
    "Виберіть відрізок до {max} с: він гратиме по колу у вашому профілі. Перетягніть вікно по шкалі або рухайте його стрілками (Shift — по 5 секунд).",
    "Pick a section up to {max} s long. It will loop on your profile. Drag the window along the scale or move it with the arrow keys (Shift — 5 seconds at a time).",
    "Wybierz fragment do {max} s: będzie odtwarzany w pętli w Twoim profilu. Przeciągnij okno po skali lub przesuwaj je strzałkami (Shift — co 5 sekund).",
    "Wähle einen Abschnitt von bis zu {max} s: Er wird in deinem Profil in Dauerschleife abgespielt. Ziehe das Fenster über die Skala oder bewege es mit den Pfeiltasten (Shift — in 5-Sekunden-Schritten).",
    "Elige un fragmento de hasta {max} s: se reproducirá en bucle en tu perfil. Arrastra la ventana por la escala o muévela con las flechas (Shift — de 5 en 5 segundos).",
    "Choisissez un extrait de {max} s maximum : il sera lu en boucle sur votre profil. Faites glisser la fenêtre sur l'échelle ou déplacez-la avec les flèches (Maj — par pas de 5 secondes).",
    "Escolha um trecho de até {max} s: ele tocará em loop no seu perfil. Arraste a janela pela escala ou mova-a com as setas (Shift — de 5 em 5 segundos).",
    "En fazla {max} sn uzunluğunda bir bölüm seç: profilinde döngüyle çalacak. Pencereyi ölçek boyunca sürükle veya ok tuşlarıyla kaydır (Shift — 5 saniyelik adımlarla).",
    "最大{max}秒の区間を選んでください。プロフィールでループ再生されます。ウィンドウをスケール上でドラッグするか、矢印キーで動かしてください(Shiftで5秒ずつ)。",
    "请选择最长 {max} 秒的片段,它将在你的个人资料中循环播放。可在时间轴上拖动窗口,或使用方向键移动(按住 Shift 每次 5 秒)。",
  ],
  ["Начало фрагмента", "Початок фрагмента", "Clip start", "Początek fragmentu", "Beginn des Ausschnitts", "Inicio del fragmento", "Début de l'extrait", "Início do trecho", "Bölümün başlangıcı", "区間の開始位置", "片段起点"],
  ["с {from} до {to}", "від {from} до {to}", "from {from} to {to}", "od {from} do {to}", "von {from} bis {to}", "de {from} a {to}", "de {from} à {to}", "de {from} a {to}", "{from} – {to} arası", "{from}から{to}まで", "从 {from} 到 {to}"],
  ["{len} сек из {max}", "{len} с із {max}", "{len} s of {max}", "{len} s z {max}", "{len} s von {max}", "{len} s de {max}", "{len} s sur {max}", "{len} s de {max}", "{max} sn içinde {len} sn", "{max}秒中{len}秒", "{len} / {max} 秒"],
  ["Длина фрагмента", "Тривалість фрагмента", "Clip length", "Długość fragmentu", "Länge des Ausschnitts", "Duración del fragmento", "Durée de l'extrait", "Duração do trecho", "Bölüm uzunluğu", "区間の長さ", "片段长度"],
  [
    "Не удалось запустить звук. Нажмите «Послушать» ещё раз или проверьте интернет.",
    "Не вдалося запустити звук. Натисніть «Прослухати» ще раз або перевірте інтернет.",
    "Couldn't start playback. Press “Listen” again or check your internet connection.",
    "Nie udało się uruchomić dźwięku. Naciśnij „Posłuchaj” jeszcze raz lub sprawdź internet.",
    "Der Ton konnte nicht gestartet werden. Klicke erneut auf „Anhören“ oder prüfe deine Internetverbindung.",
    "No se pudo reproducir el sonido. Pulsa «Escuchar» de nuevo o revisa tu conexión a internet.",
    "Impossible de lancer le son. Appuyez de nouveau sur « Écouter » ou vérifiez votre connexion.",
    "Não foi possível iniciar o som. Clique em “Ouvir” novamente ou verifique a internet.",
    "Ses başlatılamadı. “Dinle” düğmesine tekrar bas veya internetini kontrol et.",
    "音を再生できませんでした。もう一度「試聴」を押すか、インターネット接続を確認してください。",
    "无法播放声音。请再次点击“试听”,或检查网络连接。",
  ],
  ["Загружаем…", "Завантажуємо…", "Loading…", "Ładowanie…", "Wird geladen…", "Cargando…", "Chargement…", "Carregando…", "Yükleniyor…", "読み込み中…", "加载中…"],
  ["Остановить", "Зупинити", "Stop", "Zatrzymaj", "Stoppen", "Detener", "Arrêter", "Parar", "Durdur", "停止", "停止"],
  ["Послушать фрагмент", "Прослухати фрагмент", "Listen to clip", "Posłuchaj fragmentu", "Ausschnitt anhören", "Escuchar fragmento", "Écouter l'extrait", "Ouvir trecho", "Bölümü dinle", "区間を試聴", "试听片段"],
  ["Отмена", "Скасувати", "Cancel", "Anuluj", "Abbrechen", "Cancelar", "Annuler", "Cancelar", "İptal", "キャンセル", "取消"],
  ["Использовать", "Використати", "Use", "Użyj", "Verwenden", "Usar", "Utiliser", "Usar", "Kullan", "使用する", "使用"],

  // ---------- SoundCloudPicker ----------
  ["Не удалось проверить ссылку", "Не вдалося перевірити посилання", "Couldn't verify the link", "Nie udało się sprawdzić linku", "Link konnte nicht geprüft werden", "No se pudo comprobar el enlace", "Impossible de vérifier le lien", "Não foi possível verificar o link", "Bağlantı doğrulanamadı", "リンクを確認できませんでした", "无法验证链接"],
  ["Свой трек из SoundCloud", "Власний трек із SoundCloud", "Your own SoundCloud track", "Własny utwór z SoundCloud", "Eigener Track von SoundCloud", "Tu propia canción de SoundCloud", "Votre propre morceau SoundCloud", "Sua própria faixa do SoundCloud", "Kendi SoundCloud parçan", "SoundCloudの自分の曲", "你自己的 SoundCloud 曲目"],
  [
    "Вставьте ссылку на песню и выберите фрагмент до {max} сек. Он будет играть у вас в профиле и в списках друзей.",
    "Вставте посилання на пісню та виберіть фрагмент до {max} с. Він гратиме у вашому профілі та у списках друзів.",
    "Paste a link to a song and pick a clip up to {max} s long. It will play on your profile and in friend lists.",
    "Wklej link do utworu i wybierz fragment do {max} s. Będzie odtwarzany w Twoim profilu i na listach znajomych.",
    "Füge den Link zu einem Song ein und wähle einen Ausschnitt von bis zu {max} s. Er wird in deinem Profil und in den Freundeslisten abgespielt.",
    "Pega el enlace de una canción y elige un fragmento de hasta {max} s. Sonará en tu perfil y en las listas de amigos.",
    "Collez le lien d'un morceau et choisissez un extrait de {max} s maximum. Il sera lu sur votre profil et dans les listes d'amis.",
    "Cole o link de uma música e escolha um trecho de até {max} s. Ele tocará no seu perfil e nas listas de amigos.",
    "Bir şarkının bağlantısını yapıştır ve en fazla {max} sn'lik bir bölüm seç. Profilinde ve arkadaş listelerinde çalacak.",
    "曲のリンクを貼り付けて、最大{max}秒の区間を選んでください。プロフィールとフレンド一覧で再生されます。",
    "粘贴歌曲链接并选择最长 {max} 秒的片段,它将在你的个人资料和好友列表中播放。",
  ],
  ["https://soundcloud.com/артист/трек", "https://soundcloud.com/виконавець/трек", "https://soundcloud.com/artist/track", "https://soundcloud.com/artysta/utwor", "https://soundcloud.com/kuenstler/titel", "https://soundcloud.com/artista/cancion", "https://soundcloud.com/artiste/morceau", "https://soundcloud.com/artista/faixa", "https://soundcloud.com/sanatci/parca", "https://soundcloud.com/artist/track", "https://soundcloud.com/artist/track"],
  ["Ссылка на трек SoundCloud", "Посилання на трек SoundCloud", "Link to a SoundCloud track", "Link do utworu SoundCloud", "Link zum SoundCloud-Track", "Enlace a una canción de SoundCloud", "Lien vers un morceau SoundCloud", "Link da faixa do SoundCloud", "SoundCloud parça bağlantısı", "SoundCloud曲のリンク", "SoundCloud 曲目链接"],
  ["Проверяем…", "Перевіряємо…", "Checking…", "Sprawdzanie…", "Wird geprüft…", "Comprobando…", "Vérification…", "Verificando…", "Kontrol ediliyor…", "確認中…", "正在检查…"],
  ["Выбрать фрагмент", "Вибрати фрагмент", "Choose clip", "Wybierz fragment", "Ausschnitt wählen", "Elegir fragmento", "Choisir un extrait", "Escolher trecho", "Bölüm seç", "区間を選ぶ", "选择片段"],
  ["Изменить фрагмент", "Змінити фрагмент", "Edit clip", "Zmień fragment", "Ausschnitt ändern", "Cambiar fragmento", "Modifier l'extrait", "Alterar trecho", "Bölümü değiştir", "区間を変更", "更改片段"],

  // ---------- SoundtrackBadge ----------
  ["Саундтрек профиля", "Саундтрек профілю", "Profile soundtrack", "Ścieżka dźwiękowa profilu", "Profil-Soundtrack", "Banda sonora del perfil", "Bande-son du profil", "Trilha sonora do perfil", "Profil müziği", "プロフィールのサウンドトラック", "个人资料配乐"],
  ["Остановить музыку", "Зупинити музику", "Stop music", "Zatrzymaj muzykę", "Musik stoppen", "Detener música", "Arrêter la musique", "Parar música", "Müziği durdur", "音楽を停止", "停止音乐"],
  ["Включить музыку", "Увімкнути музику", "Play music", "Włącz muzykę", "Musik abspielen", "Reproducir música", "Lancer la musique", "Reproduzir música", "Müziği çal", "音楽を再生", "播放音乐"],
  ["Открыть трек на SoundCloud", "Відкрити трек на SoundCloud", "Open track on SoundCloud", "Otwórz utwór w SoundCloud", "Track auf SoundCloud öffnen", "Abrir canción en SoundCloud", "Ouvrir le morceau sur SoundCloud", "Abrir faixa no SoundCloud", "Parçayı SoundCloud'da aç", "SoundCloudで曲を開く", "在 SoundCloud 上打开曲目"],
  ["Включить звук", "Увімкнути звук", "Unmute", "Włącz dźwięk", "Ton einschalten", "Activar sonido", "Activer le son", "Ativar som", "Sesi aç", "ミュート解除", "取消静音"],
  ["Выключить звук", "Вимкнути звук", "Mute", "Wycisz", "Ton ausschalten", "Silenciar", "Couper le son", "Silenciar", "Sesi kapat", "ミュート", "静音"],
  ["Громкость", "Гучність", "Volume", "Głośność", "Lautstärke", "Volumen", "Volume", "Volume", "Ses düzeyi", "音量", "音量"],
  // ---------- SoundtrackChip / StatusBubble ----------
  ["Послушать: {title}", "Прослухати: {title}", "Listen: {title}", "Posłuchaj: {title}", "Anhören: {title}", "Escuchar: {title}", "Écouter : {title}", "Ouvir: {title}", "Dinle: {title}", "試聴: {title}", "试听:{title}"],
  ["Остановить музыку профиля", "Зупинити музику профілю", "Stop profile music", "Zatrzymaj muzykę profilu", "Profilmusik stoppen", "Detener la música del perfil", "Arrêter la musique du profil", "Parar a música do perfil", "Profil müziğini durdur", "プロフィールの音楽を停止", "停止个人资料音乐"],
  ["Послушать музыку профиля: {title}", "Прослухати музику профілю: {title}", "Listen to profile music: {title}", "Posłuchaj muzyki profilu: {title}", "Profilmusik anhören: {title}", "Escuchar la música del perfil: {title}", "Écouter la musique du profil : {title}", "Ouvir a música do perfil: {title}", "Profil müziğini dinle: {title}", "プロフィールの音楽を試聴: {title}", "试听个人资料音乐:{title}"],
  ["Очистится через {n} ч", "Зникне через {n} год", "Clears in {n} h", "Zniknie za {n} godz.", "Wird in {n} Std. gelöscht", "Se borrará en {n} h", "Disparaît dans {n} h", "Será removido em {n} h", "{n} sa sonra temizlenecek", "{n}時間後に消えます", "{n} 小时后清除"],
  ["Очистится через {n} мин", "Зникне через {n} хв", "Clears in {n} min", "Zniknie za {n} min", "Wird in {n} Min. gelöscht", "Se borrará en {n} min", "Disparaît dans {n} min", "Será removido em {n} min", "{n} dk sonra temizlenecek", "{n}分後に消えます", "{n} 分钟后清除"],
];

export default soundcloud;