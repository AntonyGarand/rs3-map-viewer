// What dialogs do not do by themselves everywhere.

import { find } from "./page.ts";

function isOutside(dialog: HTMLDialogElement, { clientX, clientY }: MouseEvent): boolean {
  const { left, right, top, bottom } = dialog.getBoundingClientRect();
  return clientX < left || clientX > right || clientY < top || clientY > bottom;
}

/** For browsers without `closedby`: a click beside the dialog closes it. */
function closeFromOutside(dialog: HTMLDialogElement): void {
  let isPressed = false;
  dialog.addEventListener("pointerdown", (event) => {
    isPressed = isOutside(dialog, event);
  });
  dialog.addEventListener("pointerup", (event) => {
    if (isPressed && isOutside(dialog, event)) {
      dialog.close();
    }
  });
}

/** Makes the ways to close a dialog work. */
export function prepareDialog(id: string): HTMLDialogElement {
  const dialog = find(id, HTMLDialogElement);
  for (const button of dialog.querySelectorAll(".close")) {
    button.addEventListener("click", () => {
      dialog.close();
    });
  }
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    closeFromOutside(dialog);
  }
  return dialog;
}
