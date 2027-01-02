// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [#48137] What an author may write as an upgrade script, and what a stack of them refuses. */

import { describe, expect, it } from 'vitest';

import { defineStack, ObjectStackDefinitionSchema } from '../stack.zod';
import { defineUpgradeScript, UpgradeScriptSchema } from './upgrade-script.zod';

const batch = async (): Promise<unknown> => ({ cursor: null, done: true });
const script = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: 'fill_owner', version: '1.1.0', description: 'Gives an invoice the owner of its order.',
  objects: ['crm_invoice'], handler: batch, capabilities: ['api.read', 'api.write'], ...over,
});
const built = (over: Record<string, unknown> = {}, body: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...script(), handler: undefined, capabilities: undefined,
  body: { language: 'js', source: 'return { cursor: null, done: true };', capabilities: ['api.read'], ...body }, ...over,
});
const crmInvoice = { name: 'crm_invoice', label: 'Invoice', fields: { name: { type: 'text', label: 'Name' } } };
const messages = (value: unknown): string => {
  const result = UpgradeScriptSchema.safeParse(value);
  return result.success ? '' : result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('\n');
};

describe('UpgradeScriptSchema', () => {
  it('takes a function with its capabilities, and the body a build writes from it', () => {
    expect(messages(script({ timeoutMs: 20_000, memoryMb: 64 }))).toBe('');
    expect(messages(built({ timeoutMs: 20_000 }))).toBe('');
    expect(defineUpgradeScript(script() as never).name).toBe('fill_owner');
  });

  it.each([
    ['no code', { handler: undefined, capabilities: undefined }, /handler: An upgrade script needs its code/],
    ['a name for the handler', { handler: 'fillOwner' }, /handler: The `handler` of an upgrade script is a function/],
    ['a function without capabilities', { capabilities: undefined }, /capabilities/],
    ['mail', { capabilities: ['api.read', 'email.send'] }, /capabilities\.1: .*cannot be granted 'email\.send'.*second time/],
    ['the timeline', { capabilities: ['activity.append'] }, /capabilities\.0: .*cannot be granted 'activity\.append'/],
    ['the working calendar', { capabilities: ['calendar.read'] }, /capabilities\.0: .*cannot be granted 'calendar\.read'/],
    ['no objects', { objects: [] }, /objects/],
    ['no description', { description: ' ' }, /description/],
    ['a range for a version', { version: '^1.1.0' }, /version: The release that brings this script/],
    ['a prerelease', { version: '1.1.0-rc.1' }, /version: The release/],
    ['more than five minutes for a batch', { timeoutMs: 300_001 }, /timeoutMs/],
    ['an unknown key', { rerun: true }, /rerun/],
  ])('refuses %s', (_label, over, expected) => {
    expect(messages(script(over))).toMatch(expected);
  });

  it('holds a written body to the same rules', () => {
    expect(messages(built({}, { capabilities: ['email.send'] }))).toMatch(/body\.capabilities\.0: .*'email\.send'/);
    expect(messages(built({}, { timeoutMs: 1000 }))).toMatch(/body\.timeoutMs: .*script's own `timeoutMs`/);
    expect(messages(built({}, { source: "await ctx.api.object('sys_user_position').insert({});" })))
      .toMatch(/body\.source: .*upgrade script/);
  });
});

describe('upgradeScripts of a stack', () => {
  const stack = (version: string, scripts: unknown[], more: Record<string, unknown> = {}): Record<string, unknown> => ({
    manifest: { id: 'com.example.crm', name: 'CRM', namespace: 'crm', version, type: 'app' },
    objects: [crmInvoice], upgradeScripts: scripts, ...more,
  });
  const issues = (value: unknown): string => {
    const result = ObjectStackDefinitionSchema.safeParse(value);
    return result.success ? '' : result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('\n');
  };

  it('refuses a script above the version of the package, and counts a prerelease as its release', () => {
    expect(issues(stack('1.1.0', [built()]))).toBe('');
    expect(issues(stack('1.1.0-rc.1', [built()]))).toBe('');
    expect(issues(stack('1.10.0', [built({ version: '1.9.0' })]))).toBe('');
    expect(issues(stack('1.0.9', [built()]))).toMatch(/upgradeScripts\.0\.version: Upgrade script 'fill_owner' belongs to release 1\.1\.0/);
  });

  it('judges the scripts of several packages each against its own package', () => {
    const entry = (id: string, version: string): Record<string, unknown> => ({
      manifest: { id, name: id, namespace: 'crm', version, type: 'app', objects: [crmInvoice], upgradeScripts: [built()] },
    });
    const text = issues(stack('1.0.0', [built()], { packages: [entry('com.example.new', '1.1.0'), entry('com.example.old', '1.0.0')] }));
    expect(text).toMatch(/packages\.1\.manifest\.upgradeScripts\.0\.version/);
    expect(text).not.toMatch(/packages\.0\.manifest\.upgradeScripts/);
    expect(text).not.toMatch(/^upgradeScripts/m);
  });

  it('refuses an object the package neither declares nor extends, and every platform object', () => {
    const extended = { objectExtensions: [{ extend: 'crm_order', fields: {} }, { extend: 'sys_user', fields: {} }] };
    expect(issues(stack('1.1.0', [built({ objects: ['crm_invoice', 'crm_order'] })], extended))).toBe('');
    expect(issues(stack('1.1.0', [built({ objects: ['crm_invoice', 'crm_order'] })])))
      .toMatch(/upgradeScripts\.0\.objects\.1: Upgrade script 'fill_owner' lists 'crm_order', which this package neither declares nor extends/);
    expect(issues(stack('1.1.0', [built({ objects: ['sys_user'] })], extended))).toMatch(/objects\.0: Upgrade script 'fill_owner' lists 'sys_user', a platform object\. A script does not write one/);
  });

  it('refuses two scripts of one name', () => {
    expect(() => defineStack(stack('1.1.0', [script(), script({ version: '1.0.0' })]) as never))
      .toThrow(/Upgrade script 'fill_owner'[\s\S]*would never run/);
  });
});
