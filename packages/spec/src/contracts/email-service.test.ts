// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  EmailDeliveryStatus,
  IEmailService,
  SendEmailInput,
  SendEmailResult,
  SendTemplateInput,
  TransportSendResult,
} from './email-service';

/**
 * Commit b706af987 (Decision 2 of #11303) — `SendEmailInput` is widened with an
 * OPTIONAL `organizationId` so producers that already hold an organization
 * can thread it to `plugin-email`'s writer, which stamps
 * `sys_email.organization_id` verbatim.
 *
 * Two contract facts pinned here:
 *  - the pre-widening shape stays legal byte-identically — a caller that has
 *    no organization (auth verification / password-reset mail) passes the
 *    same object it always passed and is not refused;
 *  - the widened shape carries `organizationId` as a plain optional string on
 *    BOTH `SendEmailInput` and `SendTemplateInput` (the template entry point
 *    forwards it into the send it performs).
 */
describe('Email Service Contract — organization widening', () => {
  it('accepts the pre-widening SendEmailInput shape unchanged (organizationId optional, absent legal)', () => {
    const legacy: SendEmailInput = { to: 'a@b.com', subject: 'Hi', text: 'x' };
    expect(legacy).not.toHaveProperty('organizationId');
    expect(legacy.organizationId).toBeUndefined();
  });

  it('accepts a SendEmailInput carrying organizationId (the sys_email.organization_id pass-through stamp)', () => {
    const widened: SendEmailInput = {
      to: 'a@b.com',
      subject: 'Hi',
      text: 'x',
      organizationId: 'org_apex',
    };
    expect(widened.organizationId).toBe('org_apex');
  });

  it('accepts a SendTemplateInput carrying organizationId (forwarded to the underlying send)', () => {
    const legacy: SendTemplateInput = { template: 'auth.password_reset', to: 'a@b.com' };
    expect(legacy.organizationId).toBeUndefined();

    const widened: SendTemplateInput = {
      template: 'auth.password_reset',
      to: 'a@b.com',
      organizationId: 'org_apex',
    };
    expect(widened.organizationId).toBe('org_apex');
  });
});

/**
 * #11832 (ADR-0049 enforce-or-remove) — `SendTemplateInput.org` is RETIRED.
 *
 * The member declared "Tenant id for org-overlay resolution (when supported)"
 * and no implementation ever read it: template resolution keys on
 * `(name, locale)` only, so a caller passing `org` got no overlay resolution
 * and no error. This is a programmatic contracts interface (nothing parses it
 * at runtime), so the enforcement channel is the COMPILER: the pin below is a
 * compile-time assertion that authoring `org` is an excess-property error.
 * Re-adding the member makes the `@ts-expect-error` directive unused, which is
 * itself a compile error (TS2578) under `check:test-typecheck` — the pin fails
 * loudly in both directions.
 */
describe('Email Service Contract — SendTemplateInput.org retired', () => {
  it('refuses `org` at compile time (excess property; organizationId is NOT an overlay opt-in)', () => {
    const input: SendTemplateInput = {
      template: 'auth.password_reset',
      to: 'a@b.com',
      // `org` was removed from SendTemplateInput (#11832); it never resolved
      // any org overlay. There is no replacement key: `organizationId` is the
      // delivery row's tenant stamp, not overlay resolution.
      // @ts-expect-error #11832 — authoring `org` is an excess-property error
      org: 'org_apex',
    };
    // Runtime footnote only — the contract is type-level; the object literal
    // above still carries the key at runtime, which is exactly the inertness
    // the removal documents (nothing reads it).
    expect(input.template).toBe('auth.password_reset');
  });
});

/**
 * `IEmailService.isConfigured` — the OPTIONAL deliverability member, shaped
 * like `ISmsService.isConfigured()`. Two contract facts pinned here:
 *  - an implementation without the member stays assignable (the widening is
 *    additive; absent reads as "unknown", never as delivering);
 *  - when present it is a zero-argument function returning `boolean`.
 */
describe('Email Service Contract — isConfigured (optional deliverability member)', () => {
  const base = {
    send: async () => ({ id: 'e1', status: 'sent' as const }),
    sendTemplate: async () => ({ id: 'e1', status: 'sent' as const }),
    renderTemplate: async () => ({ subject: 's', html: 'h', text: 't' }),
  };

  it('keeps an implementation without isConfigured assignable (absent = unknown)', () => {
    const legacy: IEmailService = { ...base };
    expect(legacy.isConfigured).toBeUndefined();
  });

  it('accepts isConfigured(): boolean and refuses a non-boolean answer at compile time', () => {
    const svc: IEmailService = { ...base, isConfigured: () => false };
    expect(svc.isConfigured?.()).toBe(false);

    type Member = NonNullable<IEmailService['isConfigured']>;
    const ok: Member = () => true;
    // @ts-expect-error isConfigured answers a boolean, not a string
    const bad: Member = () => 'yes';
    expect(ok()).toBe(true);
    expect(typeof bad).toBe('function');
  });
});

/**
 * `IEmailService.getDefaultFrom` — the OPTIONAL configured-sender member the
 * REST send door bounds a caller's `from` to, pinned the way `isConfigured`
 * is above:
 *  - an implementation without the member stays assignable (the widening is
 *    additive; absent reads as "unknown", and the door refuses a caller
 *    `from` on unknown);
 *  - when present it is a zero-argument function answering an
 *    `EmailAddress` (either form) or `undefined` when no sender is configured.
 */
describe('Email Service Contract — getDefaultFrom (optional configured-sender member)', () => {
  const base = {
    send: async () => ({ id: 'e1', status: 'sent' as const }),
    sendTemplate: async () => ({ id: 'e1', status: 'sent' as const }),
    renderTemplate: async () => ({ subject: 's', html: 'h', text: 't' }),
  };

  it('keeps an implementation without getDefaultFrom assignable (absent = unknown)', () => {
    const legacy: IEmailService = { ...base };
    expect(legacy.getDefaultFrom).toBeUndefined();
  });

  it('accepts either address form or undefined, and refuses a non-address answer at compile time', () => {
    const bare: IEmailService = { ...base, getDefaultFrom: () => 'no-reply@acme.example' };
    const named: IEmailService = { ...base, getDefaultFrom: () => ({ name: 'Acme', address: 'no-reply@acme.example' }) };
    const none: IEmailService = { ...base, getDefaultFrom: () => undefined };
    expect(bare.getDefaultFrom?.()).toBe('no-reply@acme.example');
    expect(named.getDefaultFrom?.()).toEqual({ name: 'Acme', address: 'no-reply@acme.example' });
    expect(none.getDefaultFrom?.()).toBeUndefined();

    type Member = NonNullable<IEmailService['getDefaultFrom']>;
    // @ts-expect-error getDefaultFrom answers an EmailAddress, not a number
    const wrongType: Member = () => 42;
    // @ts-expect-error the object form names its `address`
    const noAddress: Member = () => ({ name: 'Acme' });
    expect(typeof wrongType).toBe('function');
    expect(typeof noAddress).toBe('function');
  });
});

/**
 * The `logged` widening: a log-only transport's send is recorded as `logged`,
 * not `sent`. Two contract facts pinned here:
 *  - `EmailDeliveryStatus` carries `logged` beside the three it had, and a
 *    `SendEmailResult` may answer it;
 *  - `TransportSendResult.outcome` is optional and closed to `'logged'`: a
 *    transport that answers nothing keeps compiling (its sends read `sent`),
 *    and no other word is accepted there.
 */
describe('Email Service Contract — the logged status', () => {
  it('EmailDeliveryStatus carries logged, and a SendEmailResult may answer it', () => {
    const statuses: EmailDeliveryStatus[] = ['queued', 'sent', 'logged', 'failed'];
    const logged: SendEmailResult = { id: 'e1', status: 'logged', messageId: '<dev-1@objectstack.local>' };
    expect(statuses).toContain(logged.status);

    // @ts-expect-error `delivered` is not a delivery status
    const wrong: EmailDeliveryStatus = 'delivered';
    expect(wrong).toBe('delivered');
  });

  it('TransportSendResult.outcome is optional and accepts only logged', () => {
    const real: TransportSendResult = { messageId: '<m@x>' };
    const logOnly: TransportSendResult = { messageId: '<dev-1@objectstack.local>', outcome: 'logged' };
    expect(real.outcome).toBeUndefined();
    expect(logOnly.outcome).toBe('logged');

    // @ts-expect-error a real delivery answers no outcome; `sent` is not one
    const sent: TransportSendResult = { messageId: '<m@x>', outcome: 'sent' };
    expect(sent.messageId).toBe('<m@x>');
  });
});

/**
 * [#39566, L2 review S1] `RenderTemplateInput.previewDrafts` is the preview
 * door's alone: a consumer that DELIVERS what a render returns (the messaging
 * inbox and email channels, the auth mail's currency probe) never sets it, so
 * no mail and no notification is ever made from a pending draft. Read from
 * the source, not assumed from a type: messaging's structural mirror of the
 * input declares no such member today, and that is an accident of a second
 * type, not a pin.
 *
 * The census walks every non-test `.ts` / `.mts` source under `packages/`
 * (the extensions this package's declared radius covers), finds each file
 * that reaches `renderTemplate` through a member access, and asserts (1) the
 * roster of those files, so a new caller is seen, and (2) that the preview
 * door is the one of them that sets `previewDrafts` anywhere — an object
 * literal key (`previewDrafts: …`, the shorthand) or an assignment to it.
 */
describe('Email Service Contract — RenderTemplateInput.previewDrafts is set by the preview door alone (#39566)', () => {
  const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
  const THE_DOOR = 'packages/rest/src/email-routes.ts';
  /** Every non-test source that reaches `renderTemplate`; the door aside, each delivers what it renders or probes a send. */
  const CALLERS = [
    'packages/plugins/plugin-auth/src/mail-tenant-currency.ts',
    THE_DOOR,
    'packages/services/service-messaging/src/email-channel.ts',
    'packages/services/service-messaging/src/inbox-channel.ts',
  ];
  const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.turbo', 'coverage', '__tests__']);
  const isSource = (name: string) => /\.m?ts$/.test(name) && !/\.(test|spec|d)\.m?ts$/.test(name) && !name.endsWith('.testkit.ts');

  function sourcesUnder(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) out.push(...sourcesUnder(join(dir, entry.name)));
      } else if (entry.isFile() && isSource(entry.name)) {
        out.push(join(dir, entry.name));
      }
    }
    return out;
  }

  /** What one file does with the render: whether it reaches `renderTemplate` by member access, and whether it sets `previewDrafts`. */
  function judge(fileName: string, text: string): { calls: boolean; sets: boolean } {
    const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
    let calls = false;
    let sets = false;
    const named = (n: ts.Node | undefined) => !!n && (
      (ts.isIdentifier(n) && n.text === 'previewDrafts')
      || (ts.isStringLiteral(n) && n.text === 'previewDrafts')
    );
    const visit = (node: ts.Node): void => {
      if (ts.isPropertyAccessExpression(node) && node.name.text === 'renderTemplate') calls = true;
      if ((ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) && named(node.name)) sets = true;
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const target = node.left;
        if ((ts.isPropertyAccessExpression(target) && target.name.text === 'previewDrafts')
          || (ts.isElementAccessExpression(target) && named(target.argumentExpression))) sets = true;
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return { calls, sets };
  }

  it('CONTROL: the judge sees a key, a shorthand and an assignment, and a read is no setting', () => {
    expect(judge('a.ts', 'svc.renderTemplate({ template: "t", previewDrafts: true });')).toEqual({ calls: true, sets: true });
    expect(judge('b.ts', 'const previewDrafts = true; email.renderTemplate({ template: "t", previewDrafts });')).toEqual({ calls: true, sets: true });
    expect(judge('c.ts', 'input.previewDrafts = true; input["previewDrafts"] = true; e.renderTemplate(input);')).toEqual({ calls: true, sets: true });
    expect(judge('d.ts', 'if (body.previewDrafts === true) e.renderTemplate?.bind(e);')).toEqual({ calls: true, sets: false });
    expect(judge('e.ts', 'renderTemplate(html, data); // formula\'s renderer, not the service')).toEqual({ calls: false, sets: false });
  });

  it('every non-test source that reaches renderTemplate is on the roster, and only the preview door sets previewDrafts', () => {
    const judged = sourcesUnder(join(ROOT, 'packages'))
      .map((file) => ({ file: relative(ROOT, file).split(sep).join('/'), text: readFileSync(file, 'utf8') }))
      .filter(({ text }) => text.includes('renderTemplate'))
      .map(({ file, text }) => ({ file, ...judge(file, text) }))
      .filter(({ calls }) => calls);
    // A new caller lands here first: add it to CALLERS only if it never sets
    // the switch — a consumer that delivers the rendering must never set it.
    expect(judged.map(({ file }) => file).sort()).toEqual([...CALLERS].sort());
    expect(judged.filter(({ sets }) => sets).map(({ file }) => file)).toEqual([THE_DOOR]);
  });
});
