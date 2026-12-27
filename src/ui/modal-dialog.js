/**
 * Close a native dialog when a press both starts and ends on its backdrop, so
 * selecting text inside and releasing outside does not dismiss it.
 * @param {HTMLDialogElement} dialog
 */
export function closeOnBackdrop(dialog) {
  let startedOnBackdrop = false;
  /** @param {MouseEvent} event */
  const isBackdrop = event => {
    if (event.target !== dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right
      || event.clientY < rect.top || event.clientY > rect.bottom;
  };
  dialog.addEventListener('pointerdown', event => { startedOnBackdrop = isBackdrop(event); });
  dialog.addEventListener('click', event => {
    if (startedOnBackdrop && isBackdrop(event) && dialog.open) dialog.close();
    startedOnBackdrop = false;
  });
}
