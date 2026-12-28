// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';

import { admittedSessionOf, carryAdmittedSession, markAdmittedSession } from './admitted-session.js';

const marked = markAdmittedSession({ userId: 'u1' }, { sessionId: 'ses_1', userId: 'u1' });

describe('the mark of the session that admitted a caller', () => {
  it('rides a spread of the context, and is carried onto a rebuilt one', () => {
    for (const context of [{ ...marked }, carryAdmittedSession(marked, { userId: 'u1' })]) {
      const { sessionId, userId } = admittedSessionOf(context)!;
      expect({ sessionId, userId }).toEqual({ sessionId: 'ses_1', userId: 'u1' });
    }
    const plain = { userId: 'u1' };
    expect(carryAdmittedSession(plain, plain)).toBe(plain);
    expect(admittedSessionOf(plain)).toBeUndefined();
  });

  it('a serialised, cloned or printed context carries nothing of it', () => {
    expect(JSON.parse(JSON.stringify(marked))).toStrictEqual({ userId: 'u1' });
    const clone = structuredClone(marked);
    expect(Object.getOwnPropertySymbols(clone)).toEqual([]);
    expect(admittedSessionOf(clone)).toBeUndefined();
    expect(inspect(marked, { depth: null })).not.toContain('ses_1');
  });

  it('names a row id and a user, and nothing that could act as the caller', () => {
    expect(Object.getOwnPropertyNames(admittedSessionOf(marked))).toEqual(['sessionId', 'userId']);
  });
});
