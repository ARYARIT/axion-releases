import { ref } from "vue";

// Лаунчер «не в фокусе»: окно свёрнуто, спрятано в трей, закрыто другим окном или игрой.
// Тогда все CSS-анимации, размытие фона и циклы перерисовки встают на паузу (см. styles/idle.css),
// фоновое видео останавливается. Как только окно снова активно, всё возвращается.
export const appIdle = ref(false);

let timer: ReturnType<typeof setTimeout> | undefined;

function setVideos(pause: boolean) {
  // только фоновые ролики (с loop): трансляции экрана в звонке не трогаем
  document.querySelectorAll("video").forEach((v) => {
    if (!v.loop) return;
    if (pause) v.pause();
    else void v.play().catch(() => {});
  });
}

function apply(idle: boolean) {
  if (appIdle.value === idle) return;
  appIdle.value = idle;
  document.documentElement.classList.toggle("nx-idle", idle);
  setVideos(idle);
}

function update() {
  apply(document.hidden || !document.hasFocus());
}

// Потеря фокуса: небольшая пауза, чтобы не мигать при быстрых переключениях (клик по системному диалогу и т. п.)
window.addEventListener("blur", () => {
  clearTimeout(timer);
  timer = setTimeout(update, 300);
});
window.addEventListener("focus", () => {
  clearTimeout(timer);
  update();
});
document.addEventListener("visibilitychange", update);
// видео, которое запустилось уже во время паузы (смена фона), сразу останавливаем
document.addEventListener(
  "play",
  (e) => {
    const v = e.target;
    if (appIdle.value && v instanceof HTMLVideoElement && v.loop) v.pause();
  },
  true,
);
update();
