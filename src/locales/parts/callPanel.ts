import type { Row } from "../build";

// CallPanel.vue
// [ru (ключ), uk, en, pl, de, es, fr, pt, tr, ja, zh-CN]
const rows: Row[] = [
  ["Звонок", "Дзвінок", "Call", "Połączenie", "Anruf", "Llamada", "Appel", "Chamada", "Arama", "通話", "通话"],
  ["Перетащите, чтобы переместить окно", "Перетягніть, щоб перемістити вікно", "Drag to move the window", "Przeciągnij, aby przesunąć okno", "Ziehen, um das Fenster zu verschieben", "Arrastra para mover la ventana", "Faites glisser pour déplacer la fenêtre", "Arraste para mover a janela", "Pencereyi taşımak için sürükleyin", "ドラッグしてウィンドウを移動", "拖动以移动窗口"],
  ["Открепить: плавающее окно", "Відкріпити: плаваюче вікно", "Undock: floating window", "Odepnij: okno pływające", "Lösen: schwebendes Fenster", "Desanclar: ventana flotante", "Détacher : fenêtre flottante", "Desafixar: janela flutuante", "Ayır: yüzen pencere", "固定を解除: フローティングウィンドウ", "取消固定：悬浮窗口"],
  ["Закрепить сверху чата", "Закріпити зверху чату", "Pin to top of chat", "Przypnij na górze czatu", "Oben im Chat anheften", "Fijar en la parte superior del chat", "Épingler en haut du chat", "Fixar no topo do chat", "Sohbetin üstüne sabitle", "チャットの上部に固定", "固定在聊天顶部"],
  ["Открепить окно звонка", "Відкріпити вікно дзвінка", "Undock the call window", "Odepnij okno połączenia", "Anruffenster lösen", "Desanclar la ventana de la llamada", "Détacher la fenêtre d'appel", "Desafixar a janela da chamada", "Arama penceresini ayır", "通話ウィンドウの固定を解除", "取消固定通话窗口"],
  ["Закрепить окно звонка сверху чата", "Закріпити вікно дзвінка зверху чату", "Pin the call window to the top of the chat", "Przypnij okno połączenia na górze czatu", "Anruffenster oben im Chat anheften", "Fijar la ventana de la llamada en la parte superior del chat", "Épingler la fenêtre d'appel en haut du chat", "Fixar a janela da chamada no topo do chat", "Arama penceresini sohbetin üstüne sabitle", "通話ウィンドウをチャットの上部に固定", "将通话窗口固定在聊天顶部"],
  ["Вы одни в звонке. Он закроется через {time}", "Ви одні в дзвінку. Він закриється через {time}", "You're alone in the call. It will close in {time}", "Nikt poza Tobą nie jest w połączeniu. Zostanie zamknięte za {time}", "Du bist allein im Anruf. Er wird in {time} beendet", "No hay nadie más en la llamada. Se cerrará en {time}", "Il n'y a personne d'autre dans l'appel. Il se fermera dans {time}", "Não há mais ninguém na chamada. Ela será encerrada em {time}", "Aramada yalnızsınız. {time} içinde kapanacak", "通話中はあなたひとりです。{time} 後に終了します", "通话中只有你一人，将在 {time} 后结束"],
  ["Ваш экран", "Ваш екран", "Your screen", "Twój ekran", "Dein Bildschirm", "Tu pantalla", "Votre écran", "Sua tela", "Ekranınız", "あなたの画面", "你的屏幕"],
  ["Экран: {name}", "Екран: {name}", "Screen: {name}", "Ekran: {name}", "Bildschirm: {name}", "Pantalla: {name}", "Écran : {name}", "Tela: {name}", "Ekran: {name}", "画面: {name}", "屏幕：{name}"],
  ["Я", "Я", "Me", "Ja", "Ich", "Yo", "Moi", "Eu", "Ben", "私", "我"],
  ["Вы", "Ви", "You", "Ty", "Du", "Tú", "Vous", "Você", "Siz", "あなた", "你"],
  ["показываете экран", "показуєте екран", "sharing screen", "udostępniasz ekran", "teilst den Bildschirm", "compartiendo pantalla", "partagez l'écran", "compartilhando a tela", "ekran paylaşıyorsunuz", "画面を共有中", "正在共享屏幕"],
  ["подключение…", "підключення…", "connecting…", "łączenie…", "verbinde …", "conectando…", "connexion…", "conectando…", "bağlanıyor…", "接続中…", "连接中…"],
  ["заглушен админом", "заглушений адміном", "muted by admin", "wyciszony przez admina", "vom Admin stummgeschaltet", "silenciado por el admin", "mis en sourdine par l'admin", "silenciado pelo admin", "yönetici tarafından susturuldu", "管理者によりミュート", "已被管理员静音"],
  ["показывает экран", "показує екран", "sharing screen", "udostępnia ekran", "teilt den Bildschirm", "compartiendo pantalla", "partage son écran", "compartilhando a tela", "ekran paylaşıyor", "画面を共有中", "正在共享屏幕"],
  ["Громкость: {n}%", "Гучність: {n}%", "Volume: {n}%", "Głośność: {n}%", "Lautstärke: {n} %", "Volumen: {n} %", "Volume : {n} %", "Volume: {n}%", "Ses: %{n}", "音量: {n}%", "音量：{n}%"],
  ["Громкость {name}", "Гучність {name}", "{name}'s volume", "Głośność: {name}", "Lautstärke von {name}", "Volumen de {name}", "Volume de {name}", "Volume de {name}", "{name} ses düzeyi", "{name} の音量", "{name} 的音量"],
  ["Вернуть микрофон", "Повернути мікрофон", "Unmute", "Przywróć mikrofon", "Mikrofon wieder freigeben", "Devolver el micrófono", "Rendre le micro", "Devolver o microfone", "Mikrofonu geri ver", "マイクを戻す", "恢复麦克风"],
  ["Заглушить для всех", "Заглушити для всіх", "Mute for everyone", "Wycisz dla wszystkich", "Für alle stummschalten", "Silenciar para todos", "Couper le micro pour tous", "Silenciar para todos", "Herkes için sustur", "全員をミュート", "对所有人静音"],
  ["Вас заглушил админ", "Вас заглушив адмін", "An admin muted you", "Administrator Cię wyciszył", "Der Admin hat dich stummgeschaltet", "Un admin te ha silenciado", "Un admin vous a mis en sourdine", "Um admin silenciou você", "Yönetici sizi susturdu", "管理者によりミュートされています", "管理员已将你静音"],
  ["Включить микрофон", "Увімкнути мікрофон", "Turn on microphone", "Włącz mikrofon", "Mikrofon einschalten", "Activar micrófono", "Activer le micro", "Ativar microfone", "Mikrofonu aç", "マイクをオンにする", "打开麦克风"],
  ["Выключить микрофон", "Вимкнути мікрофон", "Turn off microphone", "Wyłącz mikrofon", "Mikrofon ausschalten", "Desactivar micrófono", "Désactiver le micro", "Desativar microfone", "Mikrofonu kapat", "マイクをオフにする", "关闭麦克风"],
  ["Включить звук", "Увімкнути звук", "Turn on sound", "Włącz dźwięk", "Ton einschalten", "Activar sonido", "Activer le son", "Ativar som", "Sesi aç", "サウンドをオンにする", "打开声音"],
  ["Выключить звук", "Вимкнути звук", "Turn off sound", "Wyłącz dźwięk", "Ton ausschalten", "Desactivar sonido", "Désactiver le son", "Desativar som", "Sesi kapat", "サウンドをオフにする", "关闭声音"],
  ["Остановить показ экрана", "Зупинити показ екрана", "Stop sharing screen", "Zatrzymaj udostępnianie ekranu", "Bildschirmfreigabe beenden", "Dejar de compartir pantalla", "Arrêter le partage d'écran", "Parar de compartilhar a tela", "Ekran paylaşımını durdur", "画面共有を停止", "停止共享屏幕"],
  ["Показать экран", "Показати екран", "Share screen", "Udostępnij ekran", "Bildschirm teilen", "Compartir pantalla", "Partager l'écran", "Compartilhar tela", "Ekranı paylaş", "画面を共有", "共享屏幕"],
  ["Выйти из звонка", "Вийти з дзвінка", "Leave call", "Opuść połączenie", "Anruf verlassen", "Salir de la llamada", "Quitter l'appel", "Sair da chamada", "Aramadan ayrıl", "通話から退出", "退出通话"],
];

export default rows;