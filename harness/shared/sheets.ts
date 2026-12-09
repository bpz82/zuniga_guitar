/**
 * Bottom sheets (2026-11-01): each is a native <dialog> opened as a modal,
 * so Escape, focus containment and the backdrop come from the browser. A tap
 * on the backdrop or the close button closes it; so does leaving the screen
 * (shell.ts calls closeAll on every navigation). Layout only: nothing inside
 * changes behaviour; the fields keep their hooks and the modules read them
 * as before, open or closed.
 *
 * App sheets (2026-11-02: sign-in, tab viewer) work the same way but have no
 * fixed open button: the code opens them.
 *
 * Beside the menu (2026-12-08, fix round 2): the Flashcards sheet is NOT modal. A modal dialog makes the rest of the page
 * inert, so the menu button under it could not be tapped until the sheet's × was. It opens with show() instead, under
 * the top bar (the theme leaves the bar uncovered), the screens behind it are made inert (focus stays in the bar and the
 * sheet), the page stops scrolling (`data-modeless` on the page's root), Escape closes it (unless the menu is open: that
 * closes first), and choosing a menu entry closes it (main.ts) and goes there. The other sheets are unchanged.
 */
import { hook } from './hooks.ts';
import type { Hook } from './hooks.ts';
import { APP_SHEETS, SHEETS } from './routes.ts';
import type { SheetName } from './routes.ts';

export interface Sheets {
  open(name: SheetName): void;
  close(name: SheetName): void;
  closeAll(): void;
  isOpen(name: SheetName): boolean;
  /** Runs when a sheet closes, however it was closed. */
  onClose(name: SheetName, fn: () => void): void;
  /** Whether any sheet is open. */
  anyOpen(): boolean;
}

/** Sheets that open beside the top bar, not over everything (see above). */
const MODELESS: readonly SheetName[] = ['review'];

export function setupSheets(): Sheets {
  const dialog = (name: SheetName) => hook<HTMLDialogElement>(`sheet-${name}` as Hook);
  const all: readonly SheetName[] = [...SHEETS, ...APP_SHEETS];
  /** The page behind a modeless sheet: inert (no focus, no taps), and no scrolling. */
  const syncModeless = () => {
    const on = MODELESS.some((n) => dialog(n).open);
    for (const h of ['screens', 'pager'] as const) hook<HTMLElement>(h).inert = on;
    document.documentElement.toggleAttribute('data-modeless', on);
  };
  const api: Sheets = {
    open(name) {
      const d = dialog(name);
      if (d.open) return;
      if (MODELESS.includes(name)) {
        window.scrollTo(0, 0); // the top bar (and its menu) sits at the top of the page
        d.show();
        syncModeless();
      } else d.showModal();
    },
    close(name) {
      const d = dialog(name);
      if (d.open) d.close();
    },
    closeAll() {
      for (const name of all) api.close(name);
    },
    isOpen: (name) => dialog(name).open,
    onClose(name, fn) {
      dialog(name).addEventListener('close', fn);
    },
    anyOpen: () => all.some((name) => dialog(name).open),
  };
  for (const name of SHEETS) hook<HTMLButtonElement>(`open-${name}` as Hook).addEventListener('click', () => api.open(name));
  for (const name of MODELESS) dialog(name).addEventListener('close', syncModeless);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    // A modal sheet on top (the chapter reading) takes Escape itself, and an open menu closes first (shell.ts).
    if (all.some((n) => !MODELESS.includes(n) && dialog(n).open) || hook<HTMLElement>('menu').getAttribute('aria-expanded') === 'true') return;
    for (const name of MODELESS) api.close(name);
  });
  for (const name of all) {
    const d = dialog(name);
    hook<HTMLButtonElement>(`close-${name}` as Hook).addEventListener('click', () => api.close(name));
    // A tap on the backdrop lands on the dialog itself (its content fills it edge to edge).
    d.addEventListener('click', (e) => {
      if (e.target === d) api.close(name);
    });
  }
  return api;
}
