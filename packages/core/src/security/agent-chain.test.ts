// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0165 D6] Reading and continuing an agent chain.
 *
 * A run a trigger started off a chained write continues the chain (same root,
 * one more run); any other run starts one. A chain that is there and cannot
 * be read is never read as no chain, since that would start the count again.
 * Only a person's decision ends one.
 */

import { describe, it, expect } from 'vitest';
import { continueAgentChain, decisionEndsAgentChain, readAgentChain } from './agent-chain.js';

describe('[ADR-0165 D6] readAgentChain', () => {
  it('reads no chain only when there is none', () => {
    expect(readAgentChain(undefined)).toEqual({ kind: 'none' });
  });

  it('reads a well-formed chain as a copy holding exactly its four members', () => {
    const value = { rootRunId: 'r1', runId: 'r2', agentId: 'a', length: 2, extra: 'x' };
    const reading = readAgentChain(value);
    expect(reading).toEqual({ kind: 'chain', chain: { rootRunId: 'r1', runId: 'r2', agentId: 'a', length: 2 } });
    expect(reading.kind === 'chain' && reading.chain).not.toBe(value);
  });

  it.each([
    ['null', null],
    ['a string', 'r1'],
    ['an array', []],
    ['a blank run id', { rootRunId: 'r1', runId: ' ', agentId: 'a', length: 1 }],
    ['a missing agent id', { rootRunId: 'r1', runId: 'r1', length: 1 }],
    ['a zero length', { rootRunId: 'r1', runId: 'r1', agentId: 'a', length: 0 }],
    ['a fractional length', { rootRunId: 'r1', runId: 'r1', agentId: 'a', length: 1.5 }],
    ['a string length', { rootRunId: 'r1', runId: 'r1', agentId: 'a', length: '1' }],
  ])('reads %s as malformed, never as no chain', (_label, value) => {
    expect(readAgentChain(value)).toEqual({ kind: 'malformed' });
  });
});

describe('[ADR-0165 D6] continueAgentChain', () => {
  it('a run with no chain before it starts one: its own id is the root, length 1', () => {
    expect(continueAgentChain(undefined, { runId: 'run_1', agentId: 'triage' }))
      .toEqual({ rootRunId: 'run_1', runId: 'run_1', agentId: 'triage', length: 1 });
  });

  it('a run started off a chained write continues it: the same root, one more run, its own ids', () => {
    const previous = { rootRunId: 'run_1', runId: 'run_2', agentId: 'triage', length: 2 };
    expect(continueAgentChain(previous, { runId: 'run_3', agentId: 'notify' }))
      .toEqual({ rootRunId: 'run_1', runId: 'run_3', agentId: 'notify', length: 3 });
    expect(previous).toEqual({ rootRunId: 'run_1', runId: 'run_2', agentId: 'triage', length: 2 });
  });

  it('a malformed chain before the run is refused, not restarted', () => {
    expect(() => continueAgentChain({ rootRunId: 'run_1', length: 2 }, { runId: 'run_3', agentId: 'a' })).toThrow(TypeError);
    expect(() => continueAgentChain(null, { runId: 'run_3', agentId: 'a' })).toThrow(TypeError);
  });

  it('a blank run id or agent id is refused', () => {
    expect(() => continueAgentChain(undefined, { runId: '', agentId: 'a' })).toThrow(TypeError);
    expect(() => continueAgentChain(undefined, { runId: 'r', agentId: '  ' })).toThrow(TypeError);
  });
});

describe('[ADR-0165 D6] decisionEndsAgentChain', () => {
  it('a decider admitted by a signed-in session or an action link ends the chain', () => {
    expect(decisionEndsAgentChain({ resumedBy: 'u1', deciderCredential: 'session' })).toBe(true);
    expect(decisionEndsAgentChain({ resumedBy: 'u1', deciderCredential: 'action_link' })).toBe(true);
  });

  it('an API key, an unnamed or unknown credential, a delegated agent and a decision with no decider keep it', () => {
    expect(decisionEndsAgentChain({ resumedBy: 'u1', deciderCredential: 'api_key' })).toBe(false);
    expect(decisionEndsAgentChain({ resumedBy: 'u1' })).toBe(false);
    expect(decisionEndsAgentChain({ resumedBy: 'u1', deciderCredential: 'cookie' })).toBe(false);
    expect(decisionEndsAgentChain({ resumedBy: 'u1', deciderCredential: 'session', onBehalfOf: { userId: 'u2' } })).toBe(false);
    expect(decisionEndsAgentChain({ deciderCredential: 'session' })).toBe(false);
    expect(decisionEndsAgentChain({ resumedBy: '', deciderCredential: 'session' })).toBe(false);
    expect(decisionEndsAgentChain(undefined)).toBe(false);
  });

  it('a send-back that names no decider ends it on a session or an action link, and keeps it on a key or nothing', () => {
    expect(decisionEndsAgentChain({ chainEndedBy: 'session' })).toBe(true);
    expect(decisionEndsAgentChain({ chainEndedBy: 'action_link' })).toBe(true);
    expect(decisionEndsAgentChain({ chainEndedBy: 'api_key' })).toBe(false);
    expect(decisionEndsAgentChain({ chainEndedBy: 'cookie' })).toBe(false);
    expect(decisionEndsAgentChain({})).toBe(false);
    expect(decisionEndsAgentChain({ chainEndedBy: 'session', onBehalfOf: { userId: 'u2' } })).toBe(false);
  });

  it('beside a decider, `chainEndedBy` is not read: the decider\'s own credential says', () => {
    expect(decisionEndsAgentChain({ resumedBy: 'u1', deciderCredential: 'api_key', chainEndedBy: 'session' })).toBe(false);
    expect(decisionEndsAgentChain({ resumedBy: '', chainEndedBy: 'session' })).toBe(false);
  });
});
