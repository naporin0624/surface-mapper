import { atom } from 'jotai';
import { MIN_TIMEOUT_MS, ToastQueue, type ToastContent, type ToastOptions } from '@naporin0624/ui/toast';
import { localizeError } from '../../i18n/localize-error';
import { messagesAtom } from '../../i18n/messages-atom';

/** A text already on screen is not raised again: a refused write repeats many times a second during a drag. */
class NoticeQueue extends ToastQueue {
  override add(content: ToastContent, options?: ToastOptions): string {
    const shown = this.visibleToasts.find((toast) => toast.content.description === content.description);
    return shown === undefined ? super.add(content, options) : shown.key;
  }
}

export const toastQueueAtom = atom((): ToastQueue => new NoticeQueue());

export const reportErrorAtom = atom(null, (get, _set, text: string): void => {
  const t = get(messagesAtom);
  get(toastQueueAtom).add({ title: t.toastTitle, description: localizeError(t, text), tone: 'danger' }, { timeout: MIN_TIMEOUT_MS });
});
