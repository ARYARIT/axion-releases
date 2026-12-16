import type { Row } from "../build";

// CallOverlay.vue
// [ru (ключ), uk, en, pl, de, es, fr, pt, tr, ja, zh-CN]
const rows: Row[] = [
  ["Входящий звонок", "Вхідний дзвінок", "Incoming call", "Połączenie przychodzące", "Eingehender Anruf", "Llamada entrante", "Appel entrant", "Chamada recebida", "Gelen arama", "着信", "来电"],
  ["Звонок в группе", "Дзвінок у групі", "Group call", "Połączenie grupowe", "Gruppenanruf", "Llamada de grupo", "Appel de groupe", "Chamada em grupo", "Grup araması", "グループ通話", "群组通话"],
  ["звонит", "дзвонить", "call from", "dzwoni", "Anruf von", "llamada de", "appel de", "chamada de", "arayan:", "発信者:", "来电："],
  ["Текущий звонок завершится", "Поточний дзвінок завершиться", "Current call will end", "Bieżące połączenie zostanie zakończone", "Der aktuelle Anruf wird beendet", "La llamada actual finalizará", "L'appel en cours sera terminé", "A chamada atual será encerrada", "Mevcut arama sonlandırılacak", "現在の通話は終了します", "当前通话将结束"],
  ["Отклонить", "Відхилити", "Decline", "Odrzuć", "Ablehnen", "Rechazar", "Refuser", "Recusar", "Reddet", "拒否", "拒绝"],
  ["Принять", "Прийняти", "Accept", "Odbierz", "Annehmen", "Aceptar", "Accepter", "Atender", "Kabul et", "応答", "接听"],
  ["Что показать", "Що показати", "What to share", "Co udostępnić", "Was teilen?", "Qué compartir", "Que partager", "O que compartilhar", "Ne paylaşılsın", "共有する内容", "要共享什么"],
  ["Закрыть", "Закрити", "Close", "Zamknij", "Schließen", "Cerrar", "Fermer", "Fechar", "Kapat", "閉じる", "关闭"],
  ["Что показать в звонке", "Що показати в дзвінку", "What to share in the call", "Co udostępnić w połączeniu", "Was im Anruf teilen?", "Qué compartir en la llamada", "Que partager pendant l'appel", "O que compartilhar na chamada", "Aramada ne paylaşılsın", "通話で共有する内容", "要在通话中共享什么"],
  ["Экраны", "Екрани", "Screens", "Ekrany", "Bildschirme", "Pantallas", "Écrans", "Telas", "Ekranlar", "画面", "屏幕"],
  ["Окна", "Вікна", "Windows", "Okna", "Fenster", "Ventanas", "Fenêtres", "Janelas", "Pencereler", "ウィンドウ", "窗口"],
  ["Звук с экрана не передаётся, участники увидят только картинку.", "Звук з екрана не передається, учасники побачать лише зображення.", "Screen audio isn't shared, participants will only see the picture.", "Dźwięk z ekranu nie jest przesyłany, uczestnicy zobaczą tylko obraz.", "Der Ton vom Bildschirm wird nicht übertragen, die Teilnehmer sehen nur das Bild.", "El audio de la pantalla no se transmite, los participantes solo verán la imagen.", "Le son de l'écran n'est pas transmis, les participants ne verront que l'image.", "O áudio da tela não é transmitido, os participantes verão apenas a imagem.", "Ekran sesi aktarılmaz, katılımcılar yalnızca görüntüyü görür.", "画面の音声は共有されず、参加者には映像のみ表示されます。", "不会共享屏幕声音，参与者只能看到画面。"],
];

export default rows;