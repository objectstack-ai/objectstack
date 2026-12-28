// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { admittedSessionOf } from '@objectstack/core';

import { buildSession } from './engine-execution-plumbing.js';
import { ObjectQL } from './engine.js';

/** The mark of the session that admitted a caller (`admitted-session.ts`, `@objectstack/core`). */
describe('the session that admitted the caller', () => {
  const context = { userId: 'u1', positions: [], permissions: [], [Symbol.for('objectstack.core.admittedSession')]: { sessionId: 'ses_1', userId: 'u1' } };

  it('reaches a hook\'s session, and the context `createContext` parses', () => {
    expect(admittedSessionOf(buildSession(context as never))?.sessionId).toBe('ses_1');
    const scoped = new ObjectQL().createContext(context as never) as unknown as { executionContext: unknown };
    expect(admittedSessionOf(scoped.executionContext)?.sessionId).toBe('ses_1');
  });

  it('is absent where the context has none', () => {
    expect(admittedSessionOf(buildSession({ userId: 'u1' } as never))).toBeUndefined();
  });
});
