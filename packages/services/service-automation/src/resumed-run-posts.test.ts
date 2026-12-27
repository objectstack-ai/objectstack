// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 Addendum] A run that goes on after a pause keeps its permission
 * sets, by name and address, and states no posts for them: the ones held now
 * are read by the security plugin, once for each time the run goes on. The real
 * security plugin is in `resumed-run-posts.integration.test.ts`, the real stack
 * over a restart in the dogfood suite (`record-depth-resumed-run.dogfood.test.ts`).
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

  it('hands the segment an address list of its own, also when it states no posts or is empty', () => {
    for (const addresses of [[LEAD], []]) {
      const parked = parkedWith(addresses);
      const segment = withoutStoredPosts(parked, parked);
      expect(segment).toEqual(parked);
      expect(runPermissionSetAddresses(segment)).not.toBe(runPermissionSetAddresses(parked));
    }
  });

  it('keeps the posts of addresses resolved for the segment, on a list of its own', () => {
    const decider = parkedWith([{ ...LEAD, posts: [post] }]);
    const segment = withoutStoredPosts(decider, parkedWith([{ ...LEAD, posts: [post] }]));
    expect(segment).toEqual(decider);
    expect(runPermissionSetAddresses(segment)).not.toBe(runPermissionSetAddresses(decider));
  });

  it('answers a segment that carries no addresses as it is', () => {
    const named = parkedWith(undefined);
    expect(withoutStoredPosts(named, named)).toBe(named);
  });
});

describe('a run, before and after each pause', () => {
  it('states the posts it was started with, then none, and one address list for each segment', async () => {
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
        { id: 'after', type: 'look', label: 'After' }, { id: 'last', type: 'look', label: 'Last' },
        { id: 'again', type: 'hold', label: 'Again' }, { id: 'later', type: 'look', label: 'Later' }, { id: 'end', type: 'end', label: 'End' },
      ],
      edges: ['start', 'before', 'hold', 'after', 'last', 'again', 'later'].map((source, i, ids) => ({ id: `e${i}`, source, target: ids[i + 1] ?? 'end' })),
    } as never);
    const started = await engine.execute('waits', { ...parkedWith([{ ...LEAD, posts: [post] }]), event: 'manual' });
    expect(started.status).toBe('paused');
    // No store: the run waits in memory both times.
    expect((await engine.resume(started.runId!)).status).toBe('paused');
    expect((await engine.resume(started.runId!)).success).toBe(true);
    expect(seen).toEqual([[{ ...LEAD, posts: [post] }], [LEAD], [LEAD], [LEAD]]);
    expect(seen[2], 'one list for the operations of one segment').toBe(seen[1]);
    expect(seen[3], 'another for the next segment').not.toBe(seen[2]);
  });
});
