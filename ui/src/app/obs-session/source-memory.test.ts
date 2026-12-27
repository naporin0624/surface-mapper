import { describe, expect, it } from 'vitest';
import { STORAGE_KEYS } from '../../storage';
import { memoryStorage } from '../../test/store-harness';
import { createSourceMemory } from './source-memory';

const setup = (stored: Record<string, string> = {}) => {
  const storage = memoryStorage(stored);
  return { storage, memory: createSourceMemory(storage) };
};

describe('createSourceMemory', () => {
  it('recalls one name per scene collection', () => {
    const { memory } = setup();
    memory.remember('A', 'Map');
    memory.remember('B', 'NewMap');
    expect([memory.recall('A'), memory.recall('B'), memory.recall('C')]).toEqual(['Map', 'NewMap', null]);
  });

  it('offers the legacy name only while a collection has no memory, and never writes it', () => {
    const { memory, storage } = setup({ [STORAGE_KEYS.source]: 'Old' });
    expect(memory.recall('A')).toBe('Old');
    memory.remember('A', 'Map');
    expect(memory.recall('A')).toBe('Map');
    expect(memory.recall('B')).toBe('Old');
    expect(storage.data.get(STORAGE_KEYS.source)).toBe('Old');
  });

  it('moves a memory to the new name of its collection, over what that name remembered', () => {
    const { memory, storage } = setup();
    memory.remember('A', 'Map');
    memory.remember('B', 'Stale');
    memory.move('A', 'B');
    expect(JSON.parse(storage.data.get(STORAGE_KEYS.sources) ?? '{}')).toEqual({ B: 'Map' });
    memory.move('X', 'B');
    expect(memory.recall('B')).toBeNull();
  });

  it('uses the legacy name and stores nothing when the collection is unknown', () => {
    const { memory, storage } = setup({ [STORAGE_KEYS.source]: 'Old' });
    memory.remember(null, 'Map');
    expect(memory.recall(null)).toBe('Old');
    expect(storage.data.has(STORAGE_KEYS.sources)).toBe(false);
  });

  it.each(['{', 'null', '[1]', '"x"', '{"A":1}'])('reads %s as empty', (json) => {
    const { memory } = setup({ [STORAGE_KEYS.sources]: json });
    expect(memory.recall('A')).toBeNull();
    memory.remember('A', 'Map');
    expect(memory.recall('A')).toBe('Map');
  });

  it.each(['constructor', '__proto__'])('treats a collection called %s like any other', (collection) => {
    const { memory } = setup();
    expect(memory.recall(collection)).toBeNull();
    memory.remember(collection, 'Map');
    expect(memory.recall(collection)).toBe('Map');
  });
});
