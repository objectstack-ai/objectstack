// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a change of `localization.timezone` starts, and what it does not
 * (`zone-change-recompute.ts`): the engine's hooks, the settings bus and the
 * rule service are stand-ins that record what they were asked. The same change
 * over a real stack, with the grants it moves, is
 * `organization-day-sharing-rule-walled.dogfood.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ruleRegrantQueue } from './rule-hooks.js';
import { ZoneChangeRecompute, type ZoneChangeRules } from './zone-change-recompute.js';

const DAY = { starts_at: { $lt: '2031-03-10' } };
const declaredRule = (name: string, criteria: unknown = DAY, active = true) => ({ name, criteria, active });
const storedRule = (id: string, organization_id: string, criteria: unknown = DAY) => ({ id, name: id, organization_id, criteria, active: true });
const pass = (changedDuringPass = 0) => ({ changedDuringPass });

describe('a time zone change re-evaluates the rules that name a day', () => {
  let hooks: Array<{ event: string; object: string; handler: (ctx: unknown) => Promise<void> }>;
  let markers: Array<{ id: string; rule: string; version: string }>;
  let listeners: Set<() => void>;
  let calls: string[];
  let stopping: boolean;
  let warn: ReturnType<typeof vi.fn<(message: string, meta?: Record<string, unknown>) => void>>;
  let reconcile: (name: string, options: { half?: string; organization?: string }) => Promise<unknown>;
  let recompute: ZoneChangeRecompute;

  const announce = () => { for (const listener of [...listeners]) listener(); };
  /** The write of a setting's row, heard before its change event. */
  const write = async (event: string, object: string, previous: Record<string, unknown> | undefined, data: Record<string, unknown>) => {
    for (const hook of hooks) {
      if (hook.event === event && hook.object === object) await hook.handler({ previous, input: { data } });
    }
  };
  const zoneRow = (organization_id: string, value: unknown) => ({ namespace: 'localization', key: 'timezone', scope: 'tenant', organization_id, value });
  const moveZone = (organization: string) =>
    write('afterUpdate', 'sys_setting', zoneRow(organization, 'Asia/Shanghai'), { value: 'America/New_York' });
  const recorded = () => markers.map((marker) => marker.rule).sort();

  beforeEach(() => {
    hooks = [];
    markers = [
      { id: 'm1', rule: 'packaged_day', version: 'v-day' },
      { id: 'm2', rule: 'packaged_plain', version: 'v-plain' },
    ];
    listeners = new Set();
    calls = [];
    stopping = false;
    warn = vi.fn<(message: string, meta?: Record<string, unknown>) => void>();
    reconcile = async () => pass();
    const rules = {
      listDeclaredRules: async () => [
        declaredRule('packaged_day'), declaredRule('packaged_plain', { stage: 'open' }), declaredRule('packaged_off', DAY, false),
      ],
      listEveryRule: async () => [
        storedRule('east_day', 'east'), storedRule('east_plain', 'east', { stage: 'open' }), storedRule('west_day', 'west'),
      ],
      evaluateRule: async (id: string) => { calls.push(`evaluate ${id}`); },
      reconcileDeclaredRule: async (name: string, options: { half?: string; organization?: string }) => {
        calls.push(`${options.half} ${name} ${options.organization ?? 'everywhere'}`);
        return reconcile(name, options);
      },
    };
    let nextId = 10;
    recompute = new ZoneChangeRecompute({
      engine: {
        registerHook: (event, handler, options) => { hooks.push({ event, handler, object: String(options?.object) }); },
        unregisterHooksByPackage: () => 0,
        find: async (_object, options) => markers.filter((m) => options?.where?.rule === undefined || m.rule === options.where.rule),
        insert: async (_object, data) => { markers.push({ id: `m${nextId++}`, ...data }); },
        update: async () => undefined,
        delete: async (_object, options) => { markers = markers.filter((m) => m.id !== options.where.id); },
      },
      rules: rules as unknown as ZoneChangeRules,
      settings: () => ({ subscribe: (_namespace, handler) => { listeners.add(handler); return () => { listeners.delete(handler); }; } }),
      logger: { warn },
      shouldStop: () => stopping,
    });
    recompute.bind();
  });

  it('withdraws first, and only in the organization whose zone moved', async () => {
    await moveZone('east');
    expect(calls).toEqual([]);
    announce();
    await ruleRegrantQueue.whenIdle();
    expect(calls).toEqual(['revoke packaged_day east', 'evaluate east_day', 'grant packaged_day east']);
    expect(markers.find((m) => m.rule === 'packaged_day')?.version).toBe('v-day');
  });

  it('starts nothing before the change is announced, and leaves the version removed until the pass is done', async () => {
    await moveZone('east');
    await ruleRegrantQueue.whenIdle();
    expect(calls).toEqual([]);
    expect(recorded()).toEqual(['packaged_plain']);
  });

  it('does nothing on an announcement whose write this process did not take', async () => {
    await moveZone('east');
    announce();
    await ruleRegrantQueue.whenIdle();
    calls.length = 0;
    announce();
    await ruleRegrantQueue.whenIdle();
    expect(calls).toEqual([]);
  });

  it('covers every organization when the deployment default moves', async () => {
    await write('afterInsert', 'sys_platform_setting', undefined, { namespace: 'localization', key: 'timezone', value: 'Asia/Shanghai' });
    announce();
    await ruleRegrantQueue.whenIdle();
    expect(calls).toEqual(['revoke packaged_day everywhere', 'evaluate east_day', 'evaluate west_day', 'grant packaged_day everywhere']);
  });

  it('a reset of the setting is a change', async () => {
    await write('afterUpdate', 'sys_setting', zoneRow('west', 'America/New_York'), { value: null });
    announce();
    await ruleRegrantQueue.whenIdle();
    expect(calls).toContain('evaluate west_day');
  });

  it('ignores the same zone saved again, another key and another namespace', async () => {
    await write('afterUpdate', 'sys_setting', zoneRow('east', 'Asia/Shanghai'), { value: 'Asia/Shanghai' });
    await write('afterUpdate', 'sys_setting', { ...zoneRow('east', 'en-US'), key: 'locale' }, { value: 'zh-CN' });
    await write('afterUpdate', 'sys_setting', { ...zoneRow('east', 'a'), namespace: 'mail' }, { value: 'b' });
    announce();
    await ruleRegrantQueue.whenIdle();
    expect(calls).toEqual([]);
    expect(recorded()).toEqual(['packaged_day', 'packaged_plain']);
  });

  it('a pass that fails says so, runs the rest, and leaves the version to the next boot', async () => {
    reconcile = async (_name, { half }) => { if (half === 'revoke') throw new Error('read failed'); return pass(); };
    await moveZone('east');
    announce();
    await ruleRegrantQueue.whenIdle();
    expect(calls).toContain('evaluate east_day');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('could not be re-evaluated'), { rule: 'packaged_day', error: 'read failed' });
    expect(recorded()).toEqual(['packaged_plain']);
    // A later pass that completes does not vouch for the one that did not.
    reconcile = async () => pass();
    await moveZone('west');
    announce();
    await ruleRegrantQueue.whenIdle();
    expect(recorded()).toEqual(['packaged_plain']);
  });

  it('a record that changed under the pass leaves the version to the next boot', async () => {
    reconcile = async () => pass(1);
    await moveZone('east');
    announce();
    await ruleRegrantQueue.whenIdle();
    expect(recorded()).toEqual(['packaged_plain']);
  });

  it('a second change during a pass is owed its own pass before the version is written back', async () => {
    let second: Promise<void> | undefined;
    reconcile = async (_name, { half }) => {
      if (half === 'grant' && !second) { second = moveZone('west'); await second; }
      return pass();
    };
    await moveZone('east');
    announce();
    await ruleRegrantQueue.whenIdle();
    expect(recorded()).toEqual(['packaged_plain']);
    announce();
    await ruleRegrantQueue.whenIdle();
    expect(calls.slice(-3)).toEqual(['revoke packaged_day west', 'evaluate west_day', 'grant packaged_day west']);
    expect(recorded()).toEqual(['packaged_day', 'packaged_plain']);
  });

  it('a stopping process starts no pass, and stops listening', async () => {
    await moveZone('east');
    stopping = true;
    announce();
    await ruleRegrantQueue.whenIdle();
    expect(calls).toEqual([]);
    expect(recorded()).toEqual(['packaged_plain']);
    await recompute.stop();
    expect(listeners.size).toBe(0);
  });
});
