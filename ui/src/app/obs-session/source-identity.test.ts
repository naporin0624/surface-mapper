import { describe, expect, it } from 'vitest';
import { createSourceIdentity } from './source-identity';

const seen = (uuids: Record<string, string> | null | 'failed', { switched = false, interrupted = false } = {}) => ({
  uuids: uuids === null || uuids === 'failed' ? uuids : new Map(Object.entries(uuids)),
  switched,
  interrupted,
});

/** Knows `Map` as u1 and `Other` as u2. */
const known = () => {
  const identity = createSourceIdentity();
  expect(identity.follow(seen({ Map: 'u1', Other: 'u2' }))).toEqual([]);
  return identity;
};

describe('createSourceIdentity', () => {
  it('tells only the names whose source was replaced', () => {
    const identity = known();
    expect(identity.follow(seen({ Map: 'u1', Other: 'u2' }, { interrupted: true }))).toEqual([]);
    expect(identity.follow(seen({ Map: 'u3', Other: 'u2' }, { interrupted: true }))).toEqual(['Map']);
    expect(identity.follow(seen({ Map: 'u3', Other: 'u2' }))).toEqual([]);
  });

  it('is unconfirmed after a failed request only while OBS is known to name uuids', () => {
    const failed = seen('failed', { interrupted: true });
    const identity = known();
    identity.follow(failed);
    expect(identity.isUnconfirmed(failed)).toBe(true);
    identity.follow(seen(null));
    expect(identity.isUnconfirmed(failed)).toBe(false);
  });

  it('remembers a missing name until it comes back', () => {
    const identity = known();
    expect(identity.follow(seen({ Other: 'u2' }))).toEqual([]);
    expect(identity.follow(seen({ Map: 'u3', Other: 'u2' }))).toEqual(['Map']);
  });

  it('follows a rename, and notices another source under the old name', () => {
    const identity = known();
    identity.rename('Map', 'Wall');
    expect(identity.follow(seen({ Wall: 'u1', Other: 'u2' }))).toEqual([]);
    expect(identity.follow(seen({ Wall: 'u1', Map: 'u4', Other: 'u2' }))).toEqual(['Map']);
  });

  it('notices a rename onto the name of another source, but not back onto its own', () => {
    const identity = known();
    expect(identity.rename('Map', 'Wall')).toBe(false);
    expect(identity.rename('Wall', 'Map')).toBe(false);
    expect(identity.rename('Other', 'Map')).toBe(true);
    expect(identity.follow(seen({ Map: 'u2' }))).toEqual([]);
  });

  it('starts over in another collection', () => {
    const identity = known();
    expect(identity.follow(seen({ Map: 'u9' }, { switched: true }))).toEqual([]);
    expect(identity.follow(seen({ Map: 'u9', Other: 'u8' }))).toEqual([]);
  });

  it.each([null, 'failed'] as const)('survives an unanswered request (%s) while connected, but claims nothing after a reconnect without uuids', (unanswered) => {
    const identity = known();
    expect(identity.follow(seen(unanswered))).toEqual([]);
    expect(identity.follow(seen({ Map: 'u3', Other: 'u2' }))).toEqual(['Map']);
    expect(identity.follow(seen(unanswered, { interrupted: true }))).toEqual([]);
    expect(identity.follow(seen({ Map: 'u5', Other: 'u2' }))).toEqual([]);
  });

  it('cannot confirm what it knew once a request fails after an interruption', () => {
    const identity = known();
    expect(identity.isUnconfirmed(seen('failed'))).toBe(false);
    expect(identity.isUnconfirmed(seen('failed', { interrupted: true, switched: true }))).toBe(false);
    expect(identity.isUnconfirmed(seen(null, { interrupted: true }))).toBe(false);
    expect(identity.isUnconfirmed(seen('failed', { interrupted: true }))).toBe(true);
    expect(createSourceIdentity().isUnconfirmed(seen('failed', { interrupted: true }))).toBe(false);
  });
});
