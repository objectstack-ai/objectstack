// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D1, D3] The `syncable` manifest key, and the stack schema's refusal
 * of a package that declares it.
 *
 * What is pinned:
 *  - the key: optional, `true` or `false`, no parse-time default, and taken by
 *    the create door's manifest;
 *  - the refusal: a stack or a `packages[]` entry whose manifest declares
 *    `syncable: true` fails the schema, naming the package, so `defineStack`
 *    refuses it with the code of every schema refusal;
 *  - the CONTROL on every row: the same stack without the key, or with
 *    `syncable: false`, is accepted.
 */
import { describe, expect, it } from 'vitest';
import { defineStack, ObjectStackDefinitionSchema } from './stack.zod';
import { ManifestSchema } from './kernel/manifest.zod';
import { PackageInstallManifestSchema } from './api/package-api.zod';

const manifest = (syncable?: unknown) => ({
  id: 'com.example.leave',
  name: 'Leave',
  version: '1.0.0',
  type: 'app' as const,
  namespace: 'leave',
  ...(syncable === undefined ? {} : { syncable }),
});

const request = { name: 'leave_request', label: 'Leave request', fields: { title: { type: 'text', label: 'Title' } } };

describe('ManifestSchema.syncable (ADR-0171 D1)', () => {
  it('takes true and false, and stays absent when absent', () => {
    expect(ManifestSchema.parse(manifest(true)).syncable).toBe(true);
    expect(ManifestSchema.parse(manifest(false)).syncable).toBe(false);
    expect(ManifestSchema.parse(manifest())).not.toHaveProperty('syncable');
  });

  it.each([['yes'], [1], [null]])('refuses %j, naming the key', (value) => {
    const parsed = ManifestSchema.safeParse(manifest(value));
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([['syncable']]);
  });

  it('is taken by the create door, which stores it', () => {
    expect(PackageInstallManifestSchema.parse(manifest(true)).syncable).toBe(true);
  });
});

describe('a stack never carries a syncable package (ADR-0171 D3)', () => {
  const stack = (syncable?: unknown) => ({ manifest: manifest(syncable), objects: [request] });

  it('defineStack refuses it as a schema failure that names the package and the way out', () => {
    let thrown: (Error & { code?: string }) | undefined;
    try {
      defineStack(stack(true) as never);
    } catch (e) {
      thrown = e as Error & { code?: string };
    }
    expect(thrown?.code).toBe('STACK_SCHEMA_INVALID');
    expect(thrown?.message).toContain("Package 'com.example.leave' declares `syncable: true`");
    expect(thrown?.message).toContain('its files stay in `packages/com.example.leave/`');
    expect(thrown?.message).toContain('To ship it as code instead, remove `syncable`');
  });

  it('the schema alone refuses it, at the key, so every reader of a stack does', () => {
    const parsed = ObjectStackDefinitionSchema.safeParse(stack(true));
    expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([['manifest', 'syncable']]);
  });

  it('refuses it inside `packages[]`, naming the entry, and judges each entry by its own manifest', () => {
    const entry = (id: string, syncable?: boolean) => ({ manifest: { ...manifest(syncable), id } });
    const parsed = ObjectStackDefinitionSchema.safeParse({
      manifest: { ...manifest(), id: 'com.example.host', namespace: 'host' },
      packages: [entry('com.example.plain'), entry('com.example.synced', true)],
    });
    expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([['packages', 1, 'manifest', 'syncable']]);
    expect(parsed.error?.issues[0]?.message).toContain("Package 'com.example.synced'");
  });

  it.each([[undefined], [false]])('control: the same stack with syncable %s is accepted', (syncable) => {
    expect(() => defineStack(stack(syncable) as never)).not.toThrow();
  });
});
