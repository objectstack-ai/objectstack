// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ObjectExtensionSchema` refuses `hooks` and `listViews` on an extension and
 * says what to do instead. Each sentence makes a claim about `defineStack()`,
 * and this file holds each claim at `defineStack()` itself:
 *
 * - a top-level hook bound to an object the stack does not define is refused at
 *   build, even when the stack extends that object through `objectExtensions`.
 *   ADR-0130 §1.5 records that refusal as deliberate: "the split must follow
 *   hook ownership". A hook on an object the stack defines is accepted;
 * - a top-level view whose `list` data source is an object the stack does not
 *   define is refused the same way, extended or not. A view on an object the
 *   stack defines is accepted. ([ADR-0159 D7] A view's `form` was judged here
 *   too until protocol 19; a view holds lists only now, and a view carrying a
 *   `form` is refused at the schema parse, before any cross-reference.)
 *
 * Both refusals come from `validateCrossReferences` in `stack.zod.ts`, which
 * keeps exactly what it accepts and refuses; only the guidance text names it.
 */

import { describe, it, expect } from 'vitest';
import { defineStack } from './stack.zod';
import { ObjectExtensionSchema } from './data/object.zod';

const manifest = { id: 'com.test.extender', name: 'extender', version: '1.0.0', type: 'app' as const };
const OWN = { name: 'extender_note', label: 'Note', fields: { title: { type: 'text' as const, label: 'Title' } } };
const FOREIGN = 'sys_organization';
const extendsForeign = [{ extend: FOREIGN, fields: { tier: { type: 'text' as const, label: 'Tier' } } }];

const hook = (object: string) => ({ name: 'probe_hook', object, events: ['beforeInsert'], handler: 'noop' });
const listView = (object: string) => ({
  list: { type: 'grid', data: { provider: 'object', object }, columns: ['name'] },
});
const formView = (object: string) => ({
  form: { type: 'simple', data: { provider: 'object', object }, sections: [{ label: 'Main', fields: [{ field: 'name' }] }] },
});

const refusalOf = (config: unknown): any => {
  try {
    defineStack(config as any);
    return undefined;
  } catch (error) {
    return error;
  }
};

describe('defineStack and a top-level hook bound to an object outside the stack', () => {
  it('refuses a hook on an object the stack only extends', () => {
    const err = refusalOf({ manifest, objects: [OWN], objectExtensions: extendsForeign, hooks: [hook(FOREIGN)] });
    expect(err).toMatchObject({ code: 'STACK_CROSS_REFERENCE_INVALID', status: 422 });
    expect(err.message).toContain(`Hook 'probe_hook' references object '${FOREIGN}'`);
  });

  it('accepts a hook on an object the stack defines (the control)', () => {
    const stack = defineStack({
      manifest, objects: [OWN], objectExtensions: extendsForeign, hooks: [hook(OWN.name)],
    } as any);
    expect(stack.hooks?.map((h) => h.object)).toEqual([OWN.name]);
  });
});

describe('defineStack and a top-level view whose data source is an object outside the stack', () => {
  it('refuses a view whose `list` reads an object the stack only extends', () => {
    const err = refusalOf({ manifest, objects: [OWN], objectExtensions: extendsForeign, views: [listView(FOREIGN)] });
    expect(err).toMatchObject({ code: 'STACK_CROSS_REFERENCE_INVALID', status: 422 });
    expect(err.message).toContain(`View[0].list references object '${FOREIGN}'`);
  });

  // [ADR-0159 D7] Refused as a cross-reference until protocol 19. The view's
  // `form` is tombstoned now, so the refusal moves earlier, to the schema
  // parse, and carries the D7 prescription whatever object the form reads.
  it('refuses a view whose `form` reads an object the stack only extends — at the schema parse since protocol 19', () => {
    for (const object of [FOREIGN, OWN.name]) {
      const err = refusalOf({ manifest, objects: [OWN], objectExtensions: extendsForeign, views: [formView(object)] });
      expect(err).toMatchObject({ code: 'STACK_SCHEMA_INVALID', status: 422 });
      expect(err.message).toContain('`view.form` was removed in @objectstack/spec 19.0.0 (ADR-0159 D7)');
    }
  });

  it('accepts a view on an object the stack defines (the control)', () => {
    const stack = defineStack({
      manifest, objects: [OWN], objectExtensions: extendsForeign, views: [listView(OWN.name)],
    } as any);
    expect(stack.views).toHaveLength(1);
  });
});

describe('a stack that defines no object is not checked', () => {
  it('accepts a hook and a list view on an object it only extends', () => {
    const stack = { manifest, objectExtensions: extendsForeign };
    expect(() => defineStack({ ...stack, hooks: [hook(FOREIGN)] } as never)).not.toThrow();
    expect(() => defineStack({ ...stack, views: [listView(FOREIGN)] } as never)).not.toThrow();
  });
});

describe('the extension refusal says what defineStack does', () => {
  const guidanceFor = (key: 'hooks' | 'listViews') => {
    const parsed = ObjectExtensionSchema.safeParse({ extend: FOREIGN, [key]: key === 'hooks' ? [] : {} });
    expect(parsed.success).toBe(false);
    return JSON.stringify(parsed.error?.issues);
  };

  it('`hooks` names the owning stack and the refusal of an extended target', () => {
    const text = guidanceFor('hooks');
    expect(text).toContain('declare it as a top-level hook in the stack that defines the object');
    expect(text).toContain('refuses a top-level hook bound to an object the stack does not define, an extended one and a `sys_` one included');
    expect(text).toContain('does not check a stack that defines no object of its own');
  });

  it('`listViews` names the owning stack and the refusal of an extended target', () => {
    const text = guidanceFor('listViews');
    expect(text).toContain('top-level `view` in the stack that defines the target object');
    expect(text).toContain('whose `list` reads an object the stack does not define, an extended one and a `sys_` one included');
    expect(text).toContain('does not check a stack that defines no object of its own');
  });
});
