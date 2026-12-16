// src/lib/confirmDialog.ts
// Замена системному confirm(): открывает наш ConfirmDialog.vue и возвращает Promise<boolean>.
// Цвета, скругление и шрифт диалог берёт из CSS-переменных, которые выставляет settings.ts (applyUi),
// поэтому он автоматически совпадает с выбранной темой.

import { createApp, h } from "vue";
import ConfirmDialog from "../components/ConfirmDialog.vue";

export type ConfirmOptions = {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
};

export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const host = document.createElement("div");
    document.body.appendChild(host);

    const finish = (result: boolean) => {
      app.unmount();
      host.remove();
      resolve(result);
    };

    const app = createApp({
      render: () =>
        h(ConfirmDialog, {
          ...opts,
          onConfirm: () => finish(true),
          onCancel: () => finish(false),
        }),
    });
    app.mount(host);
  });
}