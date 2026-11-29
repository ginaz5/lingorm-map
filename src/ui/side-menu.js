// ═══════════════════════════════════════════════════
// SIDE MENU — app navigation drawer
// ═══════════════════════════════════════════════════
// The search bar's menu button opens a native modal <dialog> that holds the
// home reset, language, theme and secondary pages. A native dialog gives the
// focus trap, Escape handling and inert background for free.

/** @param {Document} [documentRoot] */
export function syncMenuSettings(documentRoot = document) {
  const root = documentRoot.documentElement;
  for (const kind of ['lang', 'theme']) {
    documentRoot.querySelectorAll(`[data-${kind}-option]`).forEach(button => {
      button.setAttribute('aria-pressed', String(
        button.getAttribute(`data-${kind}-option`) === root.dataset[kind],
      ));
    });
  }
}

/**
 * @param {{documentRoot?: Document, onLanguageChange: (value:'zh'|'en')=>void,
 * onThemeChange: (value:'light'|'dark')=>void}} options
 */
export function initMenuSettings({ documentRoot = document, onLanguageChange, onThemeChange }) {
  documentRoot.querySelectorAll('[data-lang-option]').forEach(button => {
    button.addEventListener('click', () => {
      const value = button.getAttribute('data-lang-option');
      if ((value === 'zh' || value === 'en') && value !== documentRoot.documentElement.dataset.lang) {
        onLanguageChange(value);
      }
      syncMenuSettings(documentRoot);
    });
  });
  documentRoot.querySelectorAll('[data-theme-option]').forEach(button => {
    button.addEventListener('click', () => {
      const value = button.getAttribute('data-theme-option');
      if ((value === 'light' || value === 'dark') && value !== documentRoot.documentElement.dataset.theme) {
        onThemeChange(value);
      }
      syncMenuSettings(documentRoot);
    });
  });
  syncMenuSettings(documentRoot);
}

/**
 * @typedef {Object} SideMenu
 * @property {() => void} open
 * @property {() => void} close
 * @property {(action: () => void) => void} closeThen
 *   close without restoring focus to the menu button, then run an action that
 *   moves focus elsewhere (another dialog or a page reset)
 */

/**
 * @param {{ documentRoot?: Document }} [options]
 * @returns {SideMenu|null}
 */
export function initSideMenu({ documentRoot = document } = {}) {
  const dialogElement = /** @type {HTMLDialogElement|null} */ (documentRoot.getElementById('side-menu'));
  const triggerElement = documentRoot.getElementById('menu-btn');
  if (!dialogElement || !triggerElement) return null;
  const dialog = dialogElement;
  const trigger = triggerElement;
  let restoreFocus = true;
  let startedOnBackdrop = false;

  // While open, styles.css fades the floating search bar, chips and map
  // buttons so no half-covered fragments show beside the drawer.
  const root = documentRoot.documentElement;

  function open() {
    if (dialog.open) return;
    restoreFocus = true;
    dialog.showModal();
    root?.classList.add('menu-open');
    trigger.setAttribute('aria-expanded', 'true');
  }

  function close() {
    if (dialog.open) dialog.close();
  }

  /** @param {() => void} action */
  function closeThen(action) {
    restoreFocus = false;
    close();
    action();
  }

  /** @param {MouseEvent} event */
  function isBackdrop(event) {
    if (event.target !== dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right
      || event.clientY < rect.top || event.clientY > rect.bottom;
  }

  trigger.addEventListener('click', open);
  documentRoot.getElementById('side-menu-close')?.addEventListener('click', close);
  dialog.addEventListener('pointerdown', event => { startedOnBackdrop = isBackdrop(event); });
  dialog.addEventListener('click', event => {
    if (startedOnBackdrop && isBackdrop(event)) close();
    startedOnBackdrop = false;
  });
  // Native Escape dismissal also fires close.
  dialog.addEventListener('close', () => {
    root?.classList.remove('menu-open');
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus();
    restoreFocus = true;
  });

  return { open, close, closeThen };
}
