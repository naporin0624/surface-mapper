// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canShowImage } from './can-show-image';

const stubBrowser = (outcome: 'load' | 'error') => {
  const requested = vi.fn();
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:check', revokeObjectURL });
  vi.stubGlobal(
    'Image',
    class extends EventTarget {
      set src(url: string) {
        requested(url);
        queueMicrotask(() => this.dispatchEvent(new Event(outcome)));
      }
    },
  );
  return { requested, revokeObjectURL };
};

afterEach(() => vi.unstubAllGlobals());

describe('canShowImage', () => {
  it.each([
    ['load', true],
    ['error', false],
  ] as const)('an img that fires %s answers %s and frees the url', async (outcome, expected) => {
    const { requested, revokeObjectURL } = stubBrowser(outcome);
    expect(await canShowImage(new Blob(['x']))).toBe(expected);
    expect(requested).toHaveBeenCalledWith('blob:check');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:check');
  });
});
