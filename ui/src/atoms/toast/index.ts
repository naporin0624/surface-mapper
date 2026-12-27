import { atom } from 'jotai';
import { MIN_TIMEOUT_MS, ToastQueue, type ToastContent, type ToastOptions } from '@naporin0624/ui/toast';
import { localizeError } from '../../i18n/localize-error';
import { messagesAtom } from '../../i18n/messages-atom';

type Notice = ToastQueue['visibleToasts'][number];

/** A text already on screen only gets its full time back: a refused write repeats many times a second during a drag. */
class NoticeQueue extends ToastQueue {
  #held = false;

  override add(content: ToastContent, options?: ToastOptions): string {
    const shown = this.visibleToasts.find((toast) => toast.content.description === content.description);
    if (shown === undefined) return this.#raise(content, options);
    this.#restart(shown);
    return shown.key;
  }

  override pauseAll(): void {
    this.#held = true;
    super.pauseAll();
  }

  /** Pauses first: resuming a notice that never stopped would count it down twice. */
  override resumeAll(): void {
    this.#held = false;
    super.pauseAll();
    super.resumeAll();
  }

  /** The library does not report the end of a hover or focus whose last notice was closed. */
  #raise(content: ToastContent, options?: ToastOptions): string {
    if (this.visibleToasts.length === 0) this.#held = false;
    const key = super.add(content, options);
    this.#stopBeforeReset(key);
    return key;
  }

  /** The library's reset() leaves a running countdown behind, which would still close the notice at the old time. */
  #stopBeforeReset(key: string): void {
    const timer = this.visibleToasts.find((toast) => toast.key === key)?.timer;
    if (timer === undefined) return;
    const reset = timer.reset.bind(timer);
    timer.reset = (delay) => {
      timer.pause();
      reset(delay);
    };
  }

  #restart({ timer, timeout }: Notice): void {
    if (timer === undefined || timeout === undefined) return;
    timer.reset(timeout);
    if (this.#held) timer.pause();
  }
}

export const toastQueueAtom = atom((): ToastQueue => new NoticeQueue());

export const reportErrorAtom = atom(null, (get, _set, text: string): void => {
  const t = get(messagesAtom);
  get(toastQueueAtom).add({ title: t.toastTitle, description: localizeError(t, text), tone: 'danger' }, { timeout: MIN_TIMEOUT_MS });
});

export const reportExportedAtom = atom(null, (get): void => {
  const t = get(messagesAtom);
  get(toastQueueAtom).add({ title: t.exportButton, description: t.exportedNotice, tone: 'ok' }, { timeout: MIN_TIMEOUT_MS });
});
