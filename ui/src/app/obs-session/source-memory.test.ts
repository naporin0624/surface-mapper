import { describe, expect, it } from 'vitest';
import { STORAGE_KEYS } from '../../storage';
import { memoryStorage } from '../../test/store-harness';
import { createSourceMemory } from './source-memory';

const setup = (stored: Record<string, string> = {}) => {
  const storage = memoryStorage(stored);
  return { storage, memory: createSourceMemory(storage) };
};

const here = (name: string) => ({ url: 'ws://here:4455', name });
const there = (name: string) => ({ url: 'ws://there:4455', name });

describe('createSourceMemory', () => {
  it('recalls one name per scene collection', () => {
    const { memory } = setup();
    memory.remember(here('A'), 'Map');
    memory.remember(here('B'), 'NewMap');
    expect([memory.recall(here('A')), memory.recall(here('B')), memory.recall(here('C'))]).toEqual(['Map', 'NewMap', null]);
  });

  it('keeps collections of the same name in different OBS apart', () => {
    const { memory } = setup();
    memory.remember(here('A'), 'Map');
    expect(memory.recall(there('A'))).toBeNull();
    memory.remember(there('A'), 'Other');
    expect([memory.recall(here('A')), memory.recall(there('A'))]).toEqual(['Map', 'Other']);
  });

  it('offers the legacy name only while a collection has no memory, and never writes it', () => {
    const { memory, storage } = setup({ [STORAGE_KEYS.source]: 'Old' });
    expect(memory.recall(here('A'))).toBe('Old');
    memory.remember(here('A'), 'Map');
    expect(memory.recall(here('A'))).toBe('Map');
    expect(memory.recall(here('B'))).toBe('Old');
    expect(storage.data.get(STORAGE_KEYS.source)).toBe('Old');
  });

  describe('a memory stored under the collection name alone', () => {
    const stored = { [STORAGE_KEYS.sources]: JSON.stringify({ A: 'Map', B: 'Stale' }), [STORAGE_KEYS.source]: 'Old' };

    it('is offered to each OBS until that OBS has its own', () => {
      const { memory } = setup(stored);
      expect([memory.recall(here('A')), memory.recall(there('A'))]).toEqual(['Map', 'Map']);
      memory.remember(here('A'), 'Other');
      expect([memory.recall(here('A')), memory.recall(there('A'))]).toEqual(['Other', 'Map']);
    });

    it('follows a rename in one OBS and stays for the others', () => {
      const { memory } = setup(stored);
      memory.move(here('A'), here('B'));
      expect([memory.recall(here('A')), memory.recall(here('B'))]).toEqual(['Old', 'Map']);
      expect([memory.recall(there('A')), memory.recall(there('B'))]).toEqual(['Map', 'Stale']);
    });

    it('is not offered to a renamed collection that remembered nothing', () => {
      const { memory } = setup(stored);
      memory.move(here('X'), here('B'));
      expect([memory.recall(here('B')), memory.recall(there('B'))]).toEqual(['Old', 'Stale']);
    });

    it('is not brought back by renaming a collection that dropped it', () => {
      const { memory } = setup(stored);
      memory.move(here('X'), here('B'));
      memory.move(here('B'), here('C'));
      expect(memory.recall(here('C'))).toBe('Old');
    });

    it('gives way to a new choice after a rename dropped it', () => {
      const { memory } = setup(stored);
      memory.move(here('A'), here('C'));
      memory.remember(here('A'), 'Fresh');
      expect(memory.recall(here('A'))).toBe('Fresh');
    });
  });

  it('moves a memory to the new name of its collection, over what that name remembered', () => {
    const { memory } = setup();
    memory.remember(here('A'), 'Map');
    memory.remember(here('B'), 'Stale');
    memory.remember(there('A'), 'Other');
    memory.move(here('A'), here('B'));
    expect([memory.recall(here('A')), memory.recall(here('B')), memory.recall(there('A'))]).toEqual([null, 'Map', 'Other']);
    memory.move(here('X'), here('B'));
    expect(memory.recall(here('B'))).toBeNull();
  });

  it('uses the legacy name and stores nothing when the collection is unknown', () => {
    const { memory, storage } = setup({ [STORAGE_KEYS.source]: 'Old' });
    memory.remember(null, 'Map');
    expect(memory.recall(null)).toBe('Old');
    expect(storage.data.has(STORAGE_KEYS.sources)).toBe(false);
  });

  it.each(['{', 'null', '[1]', '"x"', '{"A":1}'])('reads %s as empty', (json) => {
    const { memory } = setup({ [STORAGE_KEYS.sources]: json });
    expect(memory.recall(here('A'))).toBeNull();
    memory.remember(here('A'), 'Map');
    expect(memory.recall(here('A'))).toBe('Map');
  });

  it.each(['constructor', '__proto__'])('treats a collection called %s like any other', (collection) => {
    const { memory } = setup();
    expect(memory.recall(here(collection))).toBeNull();
    memory.remember(here(collection), 'Map');
    expect(memory.recall(here(collection))).toBe('Map');
  });
});
