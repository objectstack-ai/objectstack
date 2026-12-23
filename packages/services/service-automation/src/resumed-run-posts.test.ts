// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 Addendum] A run that goes on after a pause keeps its permission
 * sets, by name and address, and states no posts for them: the ones held now
 * are read by the security plugin. The real stack is in the dogfood suite
 * (`record-depth-resumed-run.dogfood.test.ts`).
 */

import { describe, expect, it } from 'vitest';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { AutomationEngine } from './engine.js';
import { withoutStoredPosts } from './resumed-run-posts.js';
import { runPermissionSetAddresses } from './runtime-identity.js';

/** A pause anyone may continue. */
const HOLD = defineActionDescriptor({ type: 'hold', version: '1.0.0', name: 'Hold', supportsPause: true, resumeAuthority: 'any' });
const post = { position: 'lead', unit: 'bu_east' };
const parkedWith = (permissionSetAddresses: unknown): AutomationContext =>
  ({ userId: 'u1', permissions: ['lead'], permissionSetAddresses } as unknown as AutomationContext);
const LEAD = { packageId: null, name: 'lead' };

describe('withoutStoredPosts', () => {
  it('drops the posts of every address and nothing else, on a copy', () => {
    const parked = parkedWith([{ ...LEAD, posts: [post] }, { packageId: 'com.example.pack', name: 'desk' }]);
    const segment = withoutStoredPosts({ ...parked, locale: 'de' }, parked);
    expect(segment).toEqual({ userId: 'u1', permissions: ['lead'], locale: 'de', permissionSetAddresses: [LEAD, { packageId: 'com.example.pack', name: 'desk' }] });
    expect(runPermissionSetAddresses(parked)![0]).toEqual({ ...LEAD, posts: [post] });
  });

  it('answers a segment as it is when it states no posts, carries no addresses, or had its own resolved', () => {
    const unposted = parkedWith([LEAD]);
    expect(withoutStoredPosts(unposted, unposted)).toBe(unposted);
    const named = parkedWith(undefined);
    expect(withoutStoredPosts(named, named)).toBe(named);
    const decider = parkedWith([{ ...LEAD, posts: [post] }]);
    expect(withoutStoredPosts(decider, parkedWith([{ ...LEAD, posts: [post] }]))).toBe(decider);
  });
});

describe('a run, before and after its pause', () => {
  it('states the posts it was started with, then none, and one address list for the whole segment', async () => {
    const logger: any = { info() {}, warn() {}, error() {}, debug() {}, child: () => logger };
    const engine = new AutomationEngine(logger);
    const seen: unknown[] = [];
    engine.registerNodeExecutor({ type: 'look', async execute(_node: unknown, _vars: unknown, context: AutomationContext) {
      seen.push(runPermissionSetAddresses(context));
      return { success: true };
    } } as never);
    engine.registerNodeExecutor({ type: 'hold', descriptor: HOLD, async execute() { return { success: true, suspend: true }; } } as never);
    engine.registerFlow('waits', {
      name: 'waits', label: 'Waits', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' }, { id: 'before', type: 'look', label: 'Before' }, { id: 'hold', type: 'hold', label: 'Hold' },
        { id: 'after', type: 'look', label: 'After' }, { id: 'last', type: 'look', label: 'Last' }, { id: 'end', type: 'end', label: 'End' },
      ],
      edges: ['start', 'before', 'hold', 'after', 'last'].map((source, i, ids) => ({ id: `e${i}`, source, target: ids[i + 1] ?? 'end' })),
    } as never);
    const started = await engine.execute('waits', { ...parkedWith([{ ...LEAD, posts: [post] }]), event: 'manual' });
    expect(started.status).toBe('paused');
    expect((await engine.resume(started.runId!)).success).toBe(true);
    expect(seen).toEqual([[{ ...LEAD, posts: [post] }], [LEAD], [LEAD]]);
    expect(seen[2]).toBe(seen[1]);
  });
});
