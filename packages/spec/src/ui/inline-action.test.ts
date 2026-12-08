// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `InlineActionSchema` — the action shape a UI surface declares inline
 * (objectstack-ai/objectui#2997).
 *
 * Two things need pinning:
 *
 * 1. **It stays derived.** It is `.pick()`ed from the same field factory
 *    `ActionSchema` uses, so a field's `describe()` text, its vocabulary and the
 *    `target`-required rule cannot drift into a second dialect. A restated field
 *    list would fail silently — it keeps validating, just not the same thing.
 * 2. **The legacy spellings keep parsing, and stop being emitted.** cloud's
 *    tenant pages write `{ type: 'navigation', to: … }`, which no spec enum or
 *    schema ever declared. They must validate, and parse output must always be
 *    the canonical `url` + `target`.
 */
import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import {
  ActionSchema,
  InlineActionSchema,
  ActionType,
  normalizeInlineAction,
} from './action.zod';
import { ElementButtonPropsSchema } from './component.zod';

/** The fields an inline action admits, in the order they are picked. */
const INLINE_FIELDS = [
  'type', 'name', 'label', 'target', 'openIn', 'method', 'params', 'bodyExtra',
  'description', 'confirmText', 'successMessage', 'errorMessage', 'refreshAfter', 'opensInNewTab',
  'onSuccess',
] as const;

/** Reach the inner object through the preprocess → object → refine chain. */
function inlineObject(): z.ZodObject<Record<string, z.ZodTypeAny>> {
  // z.preprocess(fn, inner) is a pipe: `.out` is the refined object, whose
  // `.def.schema`… — walk defensively so a zod internals rename fails loudly
  // here rather than making the assertions vacuous.
  const pipe = InlineActionSchema as unknown as { def?: { out?: unknown } };
  let node = pipe.def?.out as { shape?: unknown; def?: { schema?: unknown } } | undefined;
  for (let i = 0; i < 6 && node && !node.shape; i++) {
    node = node.def?.schema as typeof node;
  }
  expect(node?.shape, 'could not reach the inline action object shape').toBeDefined();
  return node as unknown as z.ZodObject<Record<string, z.ZodTypeAny>>;
}

describe('InlineActionSchema is derived from ActionSchema, not restated', () => {
  it('admits exactly the documented field set', () => {
    expect(Object.keys(inlineObject().shape).sort()).toEqual([...INLINE_FIELDS].sort());
  });

  it('admits only fields ActionSchema itself declares', () => {
    // ActionSchema is z.object(…).refine(…), so its shape is not reachable
    // through the exported schema — parse a body carrying every inline field
    // instead. If ActionSchema dropped one, the round-trip would lose it.
    const body = {
      name: 'go_somewhere',
      label: 'Go',
      type: 'url' as const,
      target: '/environments',
      openIn: 'new-tab' as const,
      method: 'POST' as const,
      params: [],
      bodyExtra: { resend: true },
      description: 'Sends the invitation again.',
      confirmText: 'Sure?',
      successMessage: 'Done',
      errorMessage: 'Failed',
      refreshAfter: true,
      opensInNewTab: true,
    };
    const parsed = ActionSchema.safeParse(body);
    expect(parsed.success, JSON.stringify((parsed as { error?: unknown }).error)).toBe(true);
    // `onSuccess` is refused beside a `url` action (its own executor scope),
    // so it rides an `api` body of its own below.
    for (const key of INLINE_FIELDS.filter((k) => k !== 'onSuccess')) {
      expect(parsed.data, `ActionSchema dropped "${key}"`).toHaveProperty(key);
    }
    const api = ActionSchema.safeParse({ name: 'create', label: 'Create', type: 'api', target: '/t', onSuccess: { navigate: '/x' } });
    expect(api.success, JSON.stringify((api as { error?: unknown }).error)).toBe(true);
    expect(api.data, 'ActionSchema dropped "onSuccess"').toHaveProperty('onSuccess');
  });

  it('excludes every registry-only concern', () => {
    const shape = inlineObject().shape;
    for (const key of ['objectName', 'locations', 'order', 'ai', 'requiredPermissions',
      'visible', 'disabled', 'resultDialog', 'body', 'icon', 'variant']) {
      expect(shape, `"${key}" should not be inline-authorable`).not.toHaveProperty(key);
    }
  });

  it('shares ActionType, so a new action type is inline-authorable for free', () => {
    for (const type of ActionType.options) {
      const needsTarget = type !== 'script';
      const body = needsTarget ? { type, target: '/x' } : { type, target: 'fn_name' };
      expect(InlineActionSchema.safeParse(body).success, `type "${type}" rejected`).toBe(true);
    }
  });
});

describe('InlineActionSchema — identity is optional, unlike a registered action', () => {
  it('parses without name or label', () => {
    const r = InlineActionSchema.safeParse({ type: 'url', target: '/environments' });
    expect(r.success, JSON.stringify((r as { error?: unknown }).error)).toBe(true);
  });

  it('is exactly what ActionSchema refuses — the two differ on purpose', () => {
    const body = { type: 'url', target: '/environments' };
    expect(InlineActionSchema.safeParse(body).success).toBe(true);
    const strict = ActionSchema.safeParse(body);
    expect(strict.success).toBe(false);
    expect((strict as { error: z.ZodError }).error.issues.map(i => i.path.join('.')).sort())
      .toEqual(['label', 'name']);
  });

  it('keeps the target-required rule it inherited', () => {
    for (const type of ['url', 'flow', 'modal', 'api', 'form']) {
      const r = InlineActionSchema.safeParse({ type });
      expect(r.success, `type "${type}" should require a target`).toBe(false);
      expect((r as { error: z.ZodError }).error.issues.some(i => i.path.join('.') === 'target')).toBe(true);
    }
  });
});

/**
 * #5777 — the payload key. `params` carried two fact-contracts (an
 * `ActionParam[]` definition array in the spec, a static payload map in the
 * live objectui runner, discriminated by `Array.isArray`); the maintainer's
 * 2026-08-06 ruling took direction A, a SEPARATE key, and refused the
 * same-name union. `bodyExtra` is that key — already declared on `ActionSchema`
 * for `type:'api'` bodies, now picked onto the inline shape.
 */
describe('InlineActionSchema — `bodyExtra` is the payload key, `params` is not', () => {
  it('accepts the showcase submit button verbatim, `{{page.<var>}}` tokens included', () => {
    // examples/app-showcase/src/ui/pages/contact-form.page.ts — the site the
    // #5068 gate reported. Values are template tokens, not literals: the
    // console action runtime resolves them via resolvePageVarTokens.
    const r = InlineActionSchema.safeParse({
      type: 'api',
      target: '/api/v1/forms/contact-us/submit',
      method: 'POST',
      bodyExtra: {
        name: '{{page.inquiryName}}',
        email: '{{page.inquiryEmail}}',
      },
      successMessage: 'Thanks! We received your inquiry.',
      refreshAfter: false,
    });
    expect(r.success, JSON.stringify((r as { error?: unknown }).error)).toBe(true);
    expect((r.data as { bodyExtra: Record<string, unknown> }).bodyExtra)
      .toEqual({ name: '{{page.inquiryName}}', email: '{{page.inquiryEmail}}' });
  });

  it('REFUSES the object form of `params`, and the refusal names `bodyExtra`', () => {
    // The rejection assertion is the envelope this surface HAS: a schema parse
    // reports a coded issue at a path, not an HTTP status (no route is involved
    // in a `.safeParse`). `toThrow()`-shaped "it failed somehow" would stay
    // green if the message regressed to the bare "expected array, received
    // object" an author cannot act on — which is the whole defect #5777 fixes.
    const r = InlineActionSchema.safeParse({
      type: 'api',
      target: '/api/v1/forms/contact-us/submit',
      params: { name: '{{page.inquiryName}}' },
    });
    expect(r.success).toBe(false);
    const issues = (r as { error: z.ZodError }).error.issues;
    const paramsIssue = issues.find(i => i.path.join('.') === 'params');
    expect(paramsIssue, JSON.stringify(issues)).toBeDefined();
    expect(paramsIssue!.code).toBe('invalid_type');
    expect((paramsIssue as unknown as { expected: string }).expected).toBe('array');
    expect(paramsIssue!.message).toContain('bodyExtra');
    expect(paramsIssue!.message).not.toMatch(/#\d{3,5}\b/);
    // And it says what `params` IS, not only what it is not.
    expect(paramsIssue!.message).toContain('DEFINITION array');
  });

  it('keeps the definition-array meaning of `params` intact', () => {
    const r = InlineActionSchema.safeParse({
      type: 'api',
      target: '/api/v1/sales_order/close',
      params: [{ name: 'reason', label: 'Reason', type: 'text' }],
      bodyExtra: { closed_by_ui: true },
    });
    expect(r.success, JSON.stringify((r as { error?: unknown }).error)).toBe(true);
    // Both keys coexist — they are different concepts, which is the ruling.
    const data = r.data as { params: unknown[]; bodyExtra: Record<string, unknown> };
    expect(Array.isArray(data.params)).toBe(true);
    expect(data.bodyExtra).toEqual({ closed_by_ui: true });
  });

  it('renames `payload` onto `bodyExtra` rather than accepting a third spelling', () => {
    // `payload: 'bodyExtra'` has been in the alias table since #5013. The pick
    // must not lose it — an alias that survives on ActionSchema and dies on the
    // inline shape is exactly the second-dialect drift this schema prevents.
    const r = InlineActionSchema.safeParse({ type: 'api', target: '/x', payload: { a: 1 } });
    expect(r.success).toBe(false);
    const issue = (r as { error: z.ZodError }).error.issues[0]!;
    expect(issue.code).toBe('unrecognized_keys');
    expect(issue.message).toContain('`payload` → `bodyExtra`');
  });

  it('leaves `body` unreachable — it is the script hook body, not a payload', () => {
    // Why the ruling's suggested name could not be taken: `body` is declared on
    // ActionSchema and #4352's refinement rejects it alongside any non-script
    // type. It is not picked here at all, so it is an unknown key inline.
    const shape = inlineObject().shape;
    expect(shape).not.toHaveProperty('body');
    const r = InlineActionSchema.safeParse({ type: 'api', target: '/x', body: { a: 1 } });
    expect(r.success).toBe(false);
  });
});

/**
 * The param dialog's explanatory line (cloud#3281, ruling A). `element:button`'s
 * forward list already hands `description` to the runner and the console's
 * param-collection handler draws it under the dialog title, so the pick follows
 * the renderer here rather than leading it. The field is `ActionSchema`'s own —
 * the same `template` slot with the inline locale-map arm — not a restatement.
 */
describe('InlineActionSchema — `description` says what the action does', () => {
  /** The cloud invitation dialog's shape: an inline `api` action that collects params. */
  const invite = {
    type: 'api' as const,
    target: '/api/v1/auth/organization/invite-member',
    params: [{ name: 'email', label: 'Email', type: 'email' as const, required: true }],
  };

  it('accepts a plain string and keeps it, as the `template` envelope it is shorthand for', () => {
    const r = InlineActionSchema.safeParse({
      ...invite,
      description: 'Your colleague gets an e-mail and joins with the chosen role after accepting.',
    });
    expect(r.success, JSON.stringify((r as { error?: unknown }).error)).toBe(true);
    expect(r.data?.description).toEqual({
      dialect: 'template',
      source: 'Your colleague gets an e-mail and joins with the chosen role after accepting.',
    });
  });

  it('accepts an inline locale map and keeps it verbatim', () => {
    const localized = {
      en: 'Your colleague gets an e-mail and joins after accepting.',
      'zh-CN': '对方会收到邀请邮件，接受后以所选角色加入。',
    };
    const r = InlineActionSchema.safeParse({ ...invite, description: localized });
    expect(r.success, JSON.stringify((r as { error?: unknown }).error)).toBe(true);
    expect(r.data?.description).toEqual(localized);
  });

  it('still parses without one, and adds none', () => {
    const r = InlineActionSchema.safeParse(invite);
    expect(r.success, JSON.stringify((r as { error?: unknown }).error)).toBe(true);
    expect(r.data).not.toHaveProperty('description');
  });

  it('takes the field ActionSchema declares, so both doors refuse a bad value alike', () => {
    // Shared field factory, not a restated key: a value the registered door
    // refuses by shape is refused inline too, at the same path, same code.
    const codeAt = (r: { success: boolean; error?: z.ZodError }) =>
      r.error?.issues.find(i => i.path.join('.') === 'description')?.code;
    const inline = InlineActionSchema.safeParse({ ...invite, description: 42 });
    const registered = ActionSchema.safeParse({ name: 'invite', label: 'Invite', ...invite, description: 42 });
    expect(inline.success).toBe(false);
    expect(registered.success).toBe(false);
    expect(codeAt(inline)).toBeDefined();
    expect(codeAt(inline)).toBe(codeAt(registered));
  });

  it('reaches parse output through element:button, the surface that forwards it', () => {
    const r = ElementButtonPropsSchema.safeParse({
      label: { en: 'Invite member', 'zh-CN': '邀请成员' },
      action: { ...invite, description: { en: 'Sends an invitation e-mail.', 'zh-CN': '发送邀请邮件。' } },
    });
    expect(r.success, JSON.stringify((r as { error?: unknown }).error)).toBe(true);
    expect((r.data as { action: { description: unknown } }).action.description)
      .toEqual({ en: 'Sends an invitation e-mail.', 'zh-CN': '发送邀请邮件。' });
  });

  it.each([
    ['icon', { icon: 'mail' }],
    ['variant', { variant: 'primary' }],
    ['body', { body: 'return 1' }],
    ['cancelText', { cancelText: 'Back' }],
    ['submitText', { submitText: 'Send' }],
  ])('CONTROL: the widening is `description` alone — `%s` is still an unknown key inline', (key, extra) => {
    const r = InlineActionSchema.safeParse({ ...invite, ...extra });
    expect(r.success).toBe(false);
    const issues = (r as { error: z.ZodError }).error.issues;
    const unknown = issues.find(i => i.code === 'unrecognized_keys') as { keys?: string[] } | undefined;
    expect(unknown, JSON.stringify(issues)).toBeDefined();
    expect(unknown!.keys).toEqual([key]);
  });
});

/**
 * #6828 — the THIRD meaning of `params`, and why one prescription is not enough.
 *
 * #5777 settled the `type:'api'` half: the object form means the request
 * payload, and the payload moves to `bodyExtra`. It did not settle the
 * `type:'url'` half, where objectui's `ActionRunner` read a non-array `params`
 * as the `${param.X}` interpolation scope for `target` and `params.newTab` as a
 * legacy new-tab flag. So between #5777 and this card the refusal told a url
 * author to use `bodyExtra` — an api request-body key, which is not an
 * interpolation scope and cannot carry a new-tab flag. Wrong instruction, and
 * the exact one the maintainer's 2026-08-10 ruling on #6828 names when it
 * retires the url meaning instead of giving it a key.
 *
 * Both arms are pinned, on both surfaces, by path + code + message content: a
 * regression that drops either arm is a wrong instruction again, and the bare
 * "expected array, received object" would keep a `toThrow()`-shaped test green.
 */
describe('object-form `params` prescribes per action type — its url meaning is retired, not re-keyed', () => {
  /** The `params` issue a parse produced, or a readable failure if it produced none. */
  const paramsIssue = (r: { success: boolean; error?: z.ZodError }) => {
    expect(r.success).toBe(false);
    const issues = r.error!.issues;
    const issue = issues.find(i => i.path.join('.') === 'params');
    expect(issue, JSON.stringify(issues)).toBeDefined();
    return issue!;
  };

  it("sends a `type:'url'` action to `target` interpolation and `openIn`, NOT to `bodyExtra`", () => {
    // The shape the issue measured: the interpolation scope half. `target`
    // already carries the token, and the scope is the only thing missing a
    // spelling — which the ruling declines to add.
    const r = InlineActionSchema.safeParse({
      type: 'url',
      target: '/x?id=${param.id}',
      params: { id: 'abc' },
    }) as { success: boolean; error?: z.ZodError };
    const issue = paramsIssue(r);
    expect(issue.code).toBe('invalid_type');
    expect((issue as unknown as { expected: string }).expected).toBe('array');
    expect(issue.message).toContain('`target` string');
    expect(issue.message).toContain("openIn: 'new-tab'");
    expect(issue.message).toContain('RETIRED, not renamed');
    expect(issue.message).not.toMatch(/#\d{3,5}\b/);
  });

  it('names the retired `params.newTab` escape hatch, so the flag half has an answer too', () => {
    // The second url reading: `executeUrl` read `params.newTab` below `openIn`
    // in priority. `openIn` is the declared key, so this half is a plain
    // deprecation — but only if the message says so where the author lands.
    const r = InlineActionSchema.safeParse({
      type: 'url',
      target: 'https://example.com/pricing',
      params: { newTab: true },
    }) as { success: boolean; error?: z.ZodError };
    const issue = paramsIssue(r);
    expect(issue.code).toBe('invalid_type');
    expect(issue.message).toContain('params.newTab');
    expect(issue.message).toContain("openIn: 'new-tab'");
  });

  it("keeps the `type:'api'` arm intact — `bodyExtra` is still the payload prescription", () => {
    // The url arm is additive. #5777's answer must not be displaced by it:
    // the api author reaching for a payload still gets the key that holds one.
    const r = InlineActionSchema.safeParse({
      type: 'api',
      target: '/api/v1/forms/contact-us/submit',
      params: { name: '{{page.inquiryName}}' },
    }) as { success: boolean; error?: z.ZodError };
    const issue = paramsIssue(r);
    expect(issue.code).toBe('invalid_type');
    expect(issue.message).toContain('bodyExtra: { … }');
    expect(issue.message).not.toMatch(/#\d{3,5}\b/);
  });

  it('guides the REGISTERED action surface identically — the field factory is shared', () => {
    // `params` is declared once on `actionObject()`, so a registered `type:'url'`
    // action must land on the same guidance. Pinned because a future fix that
    // moved the branch onto `InlineActionSchema` alone would silently leave the
    // registry surface on the api-only prescription.
    const r = ActionSchema.safeParse({
      name: 'open_pricing',
      label: 'Pricing',
      type: 'url',
      target: '/pricing?plan=${param.plan}',
      params: { plan: 'pro' },
    }) as { success: boolean; error?: z.ZodError };
    const issue = paramsIssue(r);
    expect(issue.code).toBe('invalid_type');
    expect(issue.message).toContain('RETIRED, not renamed');
    expect(issue.message).toContain('bodyExtra: { … }');
    expect(issue.message).not.toMatch(/#\d{3,5}\b/);
  });

  it('leaves the definition-array meaning of `params` accepted on a url action', () => {
    // The acceptance face does not move: the array form was always the one
    // meaning, and a url action collecting input still interpolates `${param.X}`
    // from the dialog. This is the sanctioned spelling the message points at.
    const r = InlineActionSchema.safeParse({
      type: 'url',
      target: '/api/v1/auth/sign-in/social?provider=${param.provider}',
      params: [{ name: 'provider', label: 'Provider', type: 'text' }],
      openIn: 'new-tab',
    });
    expect(r.success, JSON.stringify((r as { error?: unknown }).error)).toBe(true);
  });
});

describe('normalizeInlineAction — the legacy spellings cloud actually writes', () => {
  it('folds the exact shape in cloud service-tenant pages', () => {
    // packages/service-tenant/src/pages/{pricing,welcome,billing-cancel,billing-success}
    const r = InlineActionSchema.safeParse({ type: 'navigation', to: '/environments' });
    expect(r.success, JSON.stringify((r as { error?: unknown }).error)).toBe(true);
    expect(r.data).toMatchObject({ type: 'url', target: '/environments' });
  });

  it('never emits the legacy spellings back out', () => {
    const out = InlineActionSchema.parse({ type: 'navigation', to: '/x' }) as Record<string, unknown>;
    expect(out.type).toBe('url');
    expect(out).not.toHaveProperty('to');
  });

  it('leaves an explicit target alone when `to` is also present', () => {
    const out = InlineActionSchema.parse({ type: 'url', target: '/wins', to: '/loses' }) as Record<string, unknown>;
    expect(out.target).toBe('/wins');
    expect(out).not.toHaveProperty('to');
  });

  it('passes a canonical body through untouched, by identity', () => {
    const canonical = { type: 'url', target: '/x' };
    expect(normalizeInlineAction(canonical)).toBe(canonical);
  });

  it('does not invent a type for a bare `to`', () => {
    // `to` alone still means "navigate", so the default `script` type must not
    // silently swallow it — the target-required rule has nothing to check, but
    // the fold must still move `to` onto `target` rather than dropping it.
    const out = normalizeInlineAction({ to: '/x' }) as Record<string, unknown>;
    expect(out.target).toBe('/x');
    expect(out).not.toHaveProperty('to');
    expect(out.type).toBeUndefined();
  });

  it('is a no-op on non-objects', () => {
    for (const v of [undefined, null, 'x', 7, [1, 2]]) {
      expect(normalizeInlineAction(v)).toBe(v);
    }
  });
});

describe('element:button declares its action', () => {
  it('no longer strips it from the parse output', () => {
    const r = ElementButtonPropsSchema.safeParse({
      label: 'Upgrade',
      action: { type: 'navigation', to: '/apps/cloud_control/sys_environment' },
    });
    expect(r.success, JSON.stringify((r as { error?: unknown }).error)).toBe(true);
    expect(r.data).toHaveProperty('action');
    expect((r.data as { action: Record<string, unknown> }).action)
      .toMatchObject({ type: 'url', target: '/apps/cloud_control/sys_environment' });
  });

  it('still renders inert without one — the prop is optional', () => {
    const r = ElementButtonPropsSchema.safeParse({ label: 'Static' });
    expect(r.success).toBe(true);
    expect(r.data).not.toHaveProperty('action');
  });

  it('rejects an action whose type is not dispatchable', () => {
    const r = ElementButtonPropsSchema.safeParse({
      label: 'Broken',
      action: { type: 'teleport', target: '/x' },
    });
    expect(r.success).toBe(false);
  });

  it('carries an api payload through to parse output (end to end)', () => {
    // The #5068 gate parses `properties` through this schema, so this is the
    // exact call whose `component-props-invalid` finding the showcase page
    // produced before the ruling.
    const r = ElementButtonPropsSchema.safeParse({
      label: 'Submit inquiry',
      variant: 'primary',
      action: {
        type: 'api',
        target: '/api/v1/forms/contact-us/submit',
        method: 'POST',
        bodyExtra: { name: '{{page.inquiryName}}' },
      },
    });
    expect(r.success, JSON.stringify((r as { error?: unknown }).error)).toBe(true);
    expect((r.data as { action: { bodyExtra: unknown } }).action.bodyExtra)
      .toEqual({ name: '{{page.inquiryName}}' });
  });

  it('still reports the object form of `params` as invalid, at the props path', () => {
    const r = ElementButtonPropsSchema.safeParse({
      label: 'Submit inquiry',
      action: { type: 'api', target: '/x', params: { name: '{{page.n}}' } },
    });
    expect(r.success).toBe(false);
    const issue = (r as { error: z.ZodError }).error.issues
      .find(i => i.path.join('.') === 'action.params');
    expect(issue, JSON.stringify((r as { error: z.ZodError }).error.issues)).toBeDefined();
    expect(issue!.code).toBe('invalid_type');
    expect(issue!.message).toContain('bodyExtra');
  });
});

describe('InlineActionSchema — `onSuccess` names where a create lands (objectstack#40210)', () => {
  // The page button that creates an organization (cloud's 「创建组织」) must land
  // the person on the new organization's page. ActionSchema's hop, picked: the
  // same block, the same refusals.
  const create = {
    type: 'api',
    target: '/api/v1/auth/organization/create',
    params: [{ name: 'name', label: 'Name', type: 'text', required: true }],
  };

  it('an api action may declare `onSuccess.navigate` reading the response', () => {
    const r = InlineActionSchema.safeParse({ ...create, onSuccess: { navigate: '/apps/cloud_control/page/get_started?org=${result.id}' } });
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
    // `openIn` is materialized to its declared default, as on a registered action.
    expect((r.data as { onSuccess?: unknown }).onSuccess).toEqual({
      navigate: '/apps/cloud_control/page/get_started?org=${result.id}',
      openIn: 'self',
    });
  });

  it('the block is the registered action\'s: an unknown member is refused, not dropped', () => {
    const r = InlineActionSchema.safeParse({ ...create, onSuccess: { navigate: '/x', delayMs: 10 } });
    expect(r.success).toBe(false);
    expect(r.error!.issues.some((i) => i.code === 'unrecognized_keys')).toBe(true);
  });

  it('the scheme guard holds: a javascript: hop is refused', () => {
    const r = InlineActionSchema.safeParse({ ...create, onSuccess: { navigate: 'javascript:alert(1)' } });
    expect(r.success).toBe(false);
    expect(r.error!.issues.some((i) => i.path.join('.') === 'onSuccess.navigate')).toBe(true);
  });

  it('beside an executor whose success carries no result, the registered action\'s refusal', () => {
    const inline = InlineActionSchema.safeParse({ type: 'url', target: '/somewhere', onSuccess: { navigate: '/x' } });
    const registered = ActionSchema.safeParse({ name: 'go', label: 'Go', type: 'url', target: '/somewhere', onSuccess: { navigate: '/x' } });
    expect(inline.success).toBe(false);
    expect(registered.success).toBe(false);
    const inlineIssue = inline.error!.issues.find((i) => i.path.join('.') === 'onSuccess');
    const registeredIssue = registered.error!.issues.find((i) => i.path.join('.') === 'onSuccess');
    expect(inlineIssue).toBeDefined();
    // One rule, one wording: only the subject differs.
    expect(inlineIssue!.message.replace(/^An inline /, 'A ')).toBe(registeredIssue!.message);
  });

  it('a script action may not declare both `onSuccess` and `opensInNewTab: true`', () => {
    const r = InlineActionSchema.safeParse({ type: 'script', target: 'run_it', opensInNewTab: true, onSuccess: { navigate: '/x' } });
    expect(r.success).toBe(false);
    const issue = r.error!.issues.find((i) => i.path.join('.') === 'onSuccess');
    expect(issue!.message).toContain('two post-success destinations');
  });
});
