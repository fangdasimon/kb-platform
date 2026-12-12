import { nextTick, onBeforeUnmount } from 'vue';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function visibleDialog(): HTMLElement | null {
  return (
    Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).find(
      (element) => element.getClientRects().length > 0,
    ) ?? null
  );
}

/**
 * Focus lifecycle for TDesign dialogs: move focus inside on open, keep Tab
 * within the panel, and return focus to the trigger on close.
 */
export function useDialogFocus() {
  let returnFocus: HTMLElement | null = null;
  let listening = false;

  function onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab') {
      return;
    }
    const panel = visibleDialog();
    if (!panel) {
      return;
    }
    const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
      (element) => !element.hasAttribute('disabled') && element.getClientRects().length > 0,
    );
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) {
      event.preventDefault();
      panel.focus();
      return;
    }
    const active = document.activeElement;
    const index = active instanceof HTMLElement ? items.indexOf(active) : -1;
    if (index === -1) {
      // Focus can sit on the TDesign panel container after clicking its
      // header; treat it like the boundary instead of letting Tab escape.
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && index === 0) {
      event.preventDefault();
      last.focus();
      return;
    }
    if (!event.shiftKey && index === items.length - 1) {
      event.preventDefault();
      first.focus();
    }
  }

  function stopListening(): void {
    if (listening) {
      document.removeEventListener('keydown', onKeydown, true);
      listening = false;
    }
  }

  function startListening(): void {
    if (!listening) {
      document.addEventListener('keydown', onKeydown, true);
      listening = true;
    }
  }

  function focusFirst(): void {
    const panel = visibleDialog();
    const target = panel?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ?? panel;
    target?.focus();
  }

  function rememberTrigger(): void {
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }

  /**
   * Called synchronously when the owner flips `visible` to true. The keydown
   * listener must exist before the enter animation finishes; otherwise focus
   * can escape during the first frames (TDesign fires `opened` afterwards).
   */
  function onOpening(): void {
    startListening();
    void nextTick(focusFirst);
  }

  function onOpened(): void {
    startListening();
    void nextTick(() => {
      if (!document.activeElement?.closest('[role="dialog"]')) {
        focusFirst();
      }
    });
  }

  function onClosed(): void {
    stopListening();
    const target = returnFocus?.isConnected
      ? returnFocus
      : document.querySelector<HTMLElement>('#main-content');
    target?.focus();
    returnFocus = null;
  }

  onBeforeUnmount(stopListening);

  return { rememberTrigger, onOpening, onOpened, onClosed };
}
