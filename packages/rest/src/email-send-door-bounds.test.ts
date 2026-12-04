// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `POST /api/v1/email/send` — the send door's four bounds (`email-routes.ts`
 * header, "Who may send, and as whom"): the capability, the `sentBy`
 * attribution, the configured sender (with the one `headers` shape the door
 * accepts), and the caller's organization (with identity mail kept
 * server-side).
 *
 * Driven through the real `HonoHttpServer` transport the CLI mounts, so every
 * status, envelope and parsed body below is the wire's, not a mock's. The
 * identity is stubbed at `resolveExecCtx` (the one resolution the door reads),
 * and the mail service is a contract-typed double that records what reached
 * `send` — so each refusal case also proves the service was NEVER called, and
 * each admission case proves what it was called WITH.
 */

// The server under test reaches `@objectstack/objectql` only through a dynamic
// import inside a handler (`meta-object-state-routes.ts`), so the first case to
// call one would pay that module graph's load inside its clocked window. This
// module-top import pays it during collection instead.
import '@objectstack/objectql';

import { describe, it, expect, vi } from 'vitest';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import type {
  EmailAddress, IEmailService, RenderTemplateInput, RenderTemplateResult, SendEmailInput,
} from '@objectstack/spec/contracts';
import { RestServer } from './rest-server';
import { EMAIL_SEND_CAPABILITY } from './email-routes';

const CONFIGURED: EmailAddress = { name: 'Acme Mail', address: 'no-reply@acme.example' };
const ADMIN = { userId: 'usr_admin', systemPermissions: ['setup.access', EMAIL_SEND_CAPABILITY] };
const MEMBER = { userId: 'usr_member', systemPermissions: ['setup.access'] };
/** The admin acting inside an active organization (the vetted `tenantId`). */
const ORG_ADMIN = { ...ADMIN, tenantId: 'org_acme' };
const MESSAGE = { to: 'someone@example.org', subject: 'Hello', text: 'body' };

interface Boot {
  /** `undefined` ⇒ the deployment wires no email provider at all. */
  service?: Partial<IEmailService> | null;
  ctx: Record<string, unknown> | undefined;
}

function emailDouble(defaultFrom: EmailAddress | null = CONFIGURED, withAccessor = true) {
  const send = vi.fn(async (_input: SendEmailInput) => ({ id: 'eml_1', status: 'sent' as const, messageId: 'm1' }));
  const service: Partial<IEmailService> = {
    send,
    ...(withAccessor ? { getDefaultFrom: () => defaultFrom ?? undefined } : {}),
  };
  return { service, send };
}

function boot({ service, ctx }: Boot) {
  const server = new HonoHttpServer(0);
  const provider = vi.fn(async () => service ?? undefined);
  const rest = new RestServer(
    server as any,
    {} as any,
    { api: { requireAuth: false } } as any,
    undefined, // kernelManager
    undefined, // envRegistry
    undefined, // defaultEnvironmentIdProvider
    undefined, // authServiceProvider
    undefined, // objectQLProvider
    service === undefined ? undefined : provider, // emailServiceProvider
  );
  (rest as any).resolveExecCtx = async () => ctx;
  rest.registerRoutes();
  server.installNotFoundSeam();
  const postTo = async (path: string, body: unknown) => {
    const res: Response = await server.getRawApp().fetch(new Request(`http://local/api/v1/email/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }));
    return { status: res.status, body: (await res.json()) as any };
  };
  const post = (body: unknown) => postTo('send', body);
  /** [#39566] The render-only preview door beside the send door. */
  const postRender = (body: unknown) => postTo('render', body);
  return { post, postRender, provider };
}

describe('POST /api/v1/email/send — the capability', () => {
  it('a caller holding the capability sends: 200, and the service receives the message stamped with the caller', async () => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ADMIN });
    const out = await post(MESSAGE);

    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ status: 'sent', id: 'eml_1' });
    expect(send).toHaveBeenCalledTimes(1);
    const input = send.mock.calls[0][0];
    expect(input).toMatchObject(MESSAGE);
    expect(input.sentBy).toBe(ADMIN.userId);
    // No caller `from` ⇒ none forwarded: the service applies its own sender.
    expect('from' in input).toBe(false);
  });

  it('an authenticated caller without the capability is refused 403 PERMISSION_DENIED, and nothing is sent', async () => {
    const { service, send } = emailDouble();
    const { post, provider } = boot({ service, ctx: MEMBER });
    const out = await post(MESSAGE);

    expect(out.status).toBe(403);
    expect(out.body.error.code).toBe('PERMISSION_DENIED');
    expect(out.body.error.message).toContain(EMAIL_SEND_CAPABILITY);
    expect(send).not.toHaveBeenCalled();
    // Refused before the provider lookup: the answer reveals nothing about the wiring.
    expect(provider).not.toHaveBeenCalled();
  });

  it('a context with no capability set at all is refused the same way', async () => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: { userId: 'usr_bare' } });
    const out = await post(MESSAGE);

    expect(out.status).toBe(403);
    expect(out.body.error.code).toBe('PERMISSION_DENIED');
    expect(send).not.toHaveBeenCalled();
  });

  it('the capability is judged before the provider: no provider wired ⇒ 403 for the unentitled, 501 for the entitled', async () => {
    const member = boot({ service: null, ctx: MEMBER });
    const refused = await member.post(MESSAGE);
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('PERMISSION_DENIED');

    const admin = boot({ service: null, ctx: ADMIN });
    const unwired = await admin.post(MESSAGE);
    expect(unwired.status).toBe(501);
    expect(unwired.body.code).toBe('NOT_IMPLEMENTED');
  });

  it('anonymous is still refused 401 at the auth floor, ahead of the capability', async () => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: undefined });
    const out = await post(MESSAGE);

    expect(out.status).toBe(401);
    expect(out.body.code).toBe('UNAUTHENTICATED');
    expect(send).not.toHaveBeenCalled();
  });

  it('a non-object body from an entitled caller is still 400 INVALID_REQUEST', async () => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ADMIN });
    const out = await post('not an object');

    expect(out.status).toBe(400);
    expect(out.body.code).toBe('INVALID_REQUEST');
    expect(send).not.toHaveBeenCalled();
  });
});

describe('POST /api/v1/email/send — a malformed recipient is the caller\'s 400, never a 500', () => {
  /**
   * A service whose `send` refuses the way `@objectstack/plugin-email`'s
   * `normalizeMessage` does: a malformed caller-supplied address is a
   * `VALIDATION_FAILED: invalid recipient address in FIELD: ADDRESS` throw
   * (that producer's own suite pins the exact text per field), and a
   * malformed CONFIGURED sender is the plain `Invalid email address` throw —
   * a server fault. This file pins the door half: what each answers on the wire.
   */
  function refusingDouble(refusal?: string) {
    const send = vi.fn(async (_input: SendEmailInput) => {
      if (refusal !== undefined) throw new Error(refusal);
      return { id: 'eml_1', status: 'sent' as const, messageId: 'm1' };
    });
    const service: Partial<IEmailService> = { send, getDefaultFrom: () => CONFIGURED };
    return { service, send };
  }

  it.each([
    ['a malformed `to`', { to: 'not-an-email' }, 'invalid recipient address in `to`: not-an-email'],
    ['an empty `to`', { to: '' }, 'invalid recipient address in `to`: (empty)'],
    ['a `to` list with one bad member', { to: ['ok@example.org', 'nope'] }, 'invalid recipient address in `to`: nope'],
    ['a malformed `cc`', { cc: 'bad cc' }, 'invalid recipient address in `cc`: bad cc'],
  ])('%s answers 400 VALIDATION_FAILED naming the address', async (_label, fields, reason) => {
    const { service, send } = refusingDouble(`VALIDATION_FAILED: ${reason}`);
    const { post } = boot({ service, ctx: ADMIN });
    const out = await post({ ...MESSAGE, ...fields });

    expect(out.status).toBe(400);
    expect(out.body.code).toBe('VALIDATION_FAILED');
    expect(out.body.error).toBe(reason);
    // The door forwarded the caller's addresses untouched — the refusal is the service's verdict on them.
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject(fields);
  });

  it('a well-formed send through the same service still answers 200', async () => {
    const { service, send } = refusingDouble();
    const { post } = boot({ service, ctx: ADMIN });
    const out = await post({ ...MESSAGE, cc: ['cc@example.org'] });

    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ status: 'sent', id: 'eml_1' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('a malformed CONFIGURED sender stays a server fault: 500 EMAIL_SEND_FAILED, not a 400 that blames the caller', async () => {
    const { service } = refusingDouble('Invalid email address: noreply@localhost');
    const { post } = boot({ service, ctx: ADMIN });
    const out = await post(MESSAGE);

    expect(out.status).toBe(500);
    expect(out.body.code).toBe('EMAIL_SEND_FAILED');
  });
});

describe('POST /api/v1/email/send — `sentBy` is the authenticated caller', () => {
  it('a body naming another user as `sentBy` is refused 403, and nothing is sent', async () => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ADMIN });
    const out = await post({ ...MESSAGE, sentBy: 'usr_someone_else' });

    expect(out.status).toBe(403);
    expect(out.body.error.code).toBe('PERMISSION_DENIED');
    expect(out.body.error.message).toContain('sentBy');
    expect(send).not.toHaveBeenCalled();
  });

  it('a body naming the caller itself as `sentBy` is admitted, stamped with the caller', async () => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ADMIN });
    const out = await post({ ...MESSAGE, sentBy: ADMIN.userId });

    expect(out.status).toBe(200);
    expect(send.mock.calls[0][0].sentBy).toBe(ADMIN.userId);
  });
});

describe('POST /api/v1/email/send — the sender is the configured sender', () => {
  it('a `from` naming another address is refused 403, and nothing is sent', async () => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ADMIN });
    const out = await post({ ...MESSAGE, from: 'someone-else@other.example' });

    expect(out.status).toBe(403);
    expect(out.body.error.code).toBe('PERMISSION_DENIED');
    expect(out.body.error.message).toContain('from');
    expect(send).not.toHaveBeenCalled();
  });

  it('a `from` restating the configured address is admitted, and the CONFIGURED value is what is forwarded', async () => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ADMIN });
    // Different case, a caller-chosen display name: the address matches, the
    // caller's text does not travel.
    const out = await post({ ...MESSAGE, from: 'Someone Else <No-Reply@Acme.Example>' });

    expect(out.status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].from).toEqual(CONFIGURED);
  });

  it('the object form is judged by its address the same way', async () => {
    const admitted = emailDouble();
    const ok = await boot({ service: admitted.service, ctx: ADMIN })
      .post({ ...MESSAGE, from: { name: 'x', address: 'no-reply@acme.example' } });
    expect(ok.status).toBe(200);
    expect(admitted.send.mock.calls[0][0].from).toEqual(CONFIGURED);

    const refused = emailDouble();
    const no = await boot({ service: refused.service, ctx: ADMIN })
      .post({ ...MESSAGE, from: { name: 'Acme Mail', address: 'other@acme.example' } });
    expect(no.status).toBe(403);
    expect(refused.send).not.toHaveBeenCalled();
  });

  it('with no configured sender, a caller `from` is refused — unknown is not permission', async () => {
    const { service, send } = emailDouble(null);
    const { post } = boot({ service, ctx: ADMIN });
    const out = await post({ ...MESSAGE, from: 'no-reply@acme.example' });

    expect(out.status).toBe(403);
    expect(out.body.error.code).toBe('PERMISSION_DENIED');
    expect(send).not.toHaveBeenCalled();
  });

  it('a service that cannot report its sender refuses a caller `from` — and still sends without one', async () => {
    const blind = emailDouble(CONFIGURED, false);
    const refused = await boot({ service: blind.service, ctx: ADMIN })
      .post({ ...MESSAGE, from: 'no-reply@acme.example' });
    expect(refused.status).toBe(403);
    expect(blind.send).not.toHaveBeenCalled();

    const admitted = await boot({ service: blind.service, ctx: ADMIN }).post(MESSAGE);
    expect(admitted.status).toBe(200);
    expect(blind.send).toHaveBeenCalledTimes(1);
  });

  it.each(['From', 'sender', 'Return-Path'])('a custom `%s` header is refused 403, and nothing is sent', async (name) => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ADMIN });
    const out = await post({ ...MESSAGE, headers: { [name]: 'someone-else@other.example' } });

    expect(out.status).toBe(403);
    expect(out.body.error.code).toBe('PERMISSION_DENIED');
    expect(send).not.toHaveBeenCalled();
  });

  it('other custom headers pass through untouched', async () => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ADMIN });
    const out = await post({ ...MESSAGE, headers: { 'X-Campaign': 'q4' } });

    expect(out.status).toBe(200);
    expect(send.mock.calls[0][0].headers).toEqual({ 'X-Campaign': 'q4' });
  });
});

describe('POST /api/v1/email/send — `headers` is accepted as a plain string-valued map only', () => {
  // Each shape below carries no reserved header name at all: the door refuses
  // it for its SHAPE, because only the contract's `Record<string, string>` is
  // read by the reserved-name check exactly as a transport reads it.
  it.each([
    ['a list of entries', [{ key: 'X-Campaign', value: 'q4' }]],
    ['a map with an object value', { 'X-Campaign': { value: 'q4' } }],
    ['a map with a number value', { 'X-Priority': 1 }],
    ['a map with a multi-line value', { 'X-Campaign': 'q4\r\nX-Other: 1' }],
    ['a map keyed by a name with a space', { 'X Campaign': 'q4' }],
    ['a map keyed by a name with a colon', { 'X-Campaign:': 'q4' }],
    ['a map keyed by a non-ASCII name', { 'X-Campaña': 'q4' }],
    ['null', null],
    ['a string', 'X-Campaign: q4'],
  ])('%s is refused 403 PERMISSION_DENIED, and nothing is sent', async (_label, headers) => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ADMIN });
    const out = await post({ ...MESSAGE, headers });

    expect(out.status).toBe(403);
    expect(out.body.error.code).toBe('PERMISSION_DENIED');
    expect(out.body.error.message).toContain('headers');
    expect(send).not.toHaveBeenCalled();
  });

  it('an empty map and a well-formed map are admitted, forwarded as sent', async () => {
    const empty = emailDouble();
    const none = await boot({ service: empty.service, ctx: ADMIN }).post({ ...MESSAGE, headers: {} });
    expect(none.status).toBe(200);
    expect(empty.send.mock.calls[0][0].headers).toEqual({});

    const listed = emailDouble();
    const headers = { 'X-Campaign': 'q4', 'List-Unsubscribe': '<mailto:unsub@acme.example>' };
    const ok = await boot({ service: listed.service, ctx: ADMIN }).post({ ...MESSAGE, headers });
    expect(ok.status).toBe(200);
    expect(listed.send.mock.calls[0][0].headers).toEqual(headers);
  });
});

describe('POST /api/v1/email/send — the row belongs to the caller\'s organization', () => {
  it('a caller in an active organization sends with that organization stamped', async () => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ORG_ADMIN });
    const out = await post(MESSAGE);

    expect(out.status).toBe(200);
    expect(send.mock.calls[0][0].organizationId).toBe(ORG_ADMIN.tenantId);
  });

  it('a body restating the caller\'s organization is admitted, stamped with it', async () => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ORG_ADMIN });
    const out = await post({ ...MESSAGE, organizationId: ORG_ADMIN.tenantId });

    expect(out.status).toBe(200);
    expect(send.mock.calls[0][0].organizationId).toBe(ORG_ADMIN.tenantId);
  });

  it('a body naming another organization is refused 403, and nothing is sent', async () => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ORG_ADMIN });
    const out = await post({ ...MESSAGE, organizationId: 'org_other' });

    expect(out.status).toBe(403);
    expect(out.body.error.code).toBe('PERMISSION_DENIED');
    expect(out.body.error.message).toContain('organizationId');
    expect(send).not.toHaveBeenCalled();
  });

  it('a caller with no active organization may not name one: refused 403, and nothing is sent', async () => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ADMIN });
    const out = await post({ ...MESSAGE, organizationId: 'org_acme' });

    expect(out.status).toBe(403);
    expect(out.body.error.code).toBe('PERMISSION_DENIED');
    expect(send).not.toHaveBeenCalled();
  });

  it('a caller with no active organization sends with none forwarded', async () => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ADMIN });
    const out = await post(MESSAGE);

    expect(out.status).toBe(200);
    expect('organizationId' in send.mock.calls[0][0]).toBe(false);
  });
});

describe('POST /api/v1/email/send — identity mail is not sent through this door', () => {
  it.each([true, 'true', 1])('`identityMail: %s` is refused 403, and nothing is sent', async (identityMail) => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ADMIN });
    const out = await post({ ...MESSAGE, identityMail });

    expect(out.status).toBe(403);
    expect(out.body.error.code).toBe('PERMISSION_DENIED');
    expect(out.body.error.message).toContain('identityMail');
    expect(send).not.toHaveBeenCalled();
  });

  it('`identityMail: false` restates the door\'s answer: admitted, and the forwarded message carries no `identityMail`', async () => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ORG_ADMIN });
    const out = await post({ ...MESSAGE, identityMail: false });

    expect(out.status).toBe(200);
    const input = send.mock.calls[0][0];
    expect('identityMail' in input).toBe(false);
    expect(input.organizationId).toBe(ORG_ADMIN.tenantId);
  });
});

describe('POST /api/v1/email/send — a body that is not a JSON object is the route\'s own 400, before the service', () => {
  // An array is `typeof 'object'`, and a JSON `null` used to be defaulted to
  // `{}`; either way the message reached `send` and the service answered
  // VALIDATION_FAILED for a request the route itself should have refused.
  it.each([
    ['an array of numbers', [1, 2]],
    ['an empty array', []],
    ['an array holding a well-formed message', [MESSAGE]],
    ['a JSON null', null],
    ['a JSON string', 'not an object'],
    ['a JSON number', 42],
  ])('%s is refused 400 INVALID_REQUEST, and nothing is sent', async (_label, body) => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ADMIN });
    const out = await post(body);

    expect(out.status).toBe(400);
    expect(out.body.code).toBe('INVALID_REQUEST');
    expect(send).not.toHaveBeenCalled();
  });

  it('CONTROL: an object body still reaches the service, as sent', async () => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ADMIN });
    const out = await post(MESSAGE);

    expect(out.status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject(MESSAGE);
  });

  it('CONTROL: an empty object is a message for the service to judge, not a missing body', async () => {
    const { service, send } = emailDouble();
    const { post } = boot({ service, ctx: ADMIN });
    const out = await post({});

    expect(out.status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toEqual({ sentBy: ADMIN.userId });
  });
});

/**
 * [#39566, ruling 7407899642] `POST /api/v1/email/render` — the render-only
 * preview door. The renderer itself (draft read, same output as a send,
 * escaping, the refusals) is pinned on the real read in plugin-email's
 * `render-template.test.ts`; here, over the same wire as the send door, the
 * door's own contract: the capability, the draft admission, the closed body,
 * the labelled answer, the refusals' envelope, and that nothing is sent.
 */
describe('POST /api/v1/email/render — the preview door (#39566)', () => {
  /** Admitted to drafts: `setup.access` is one of the draft admission's capabilities. */
  const AUTHOR = ADMIN;
  /** The mail capability alone: may preview, is not admitted to drafts. */
  const MAIL_ONLY = { userId: 'usr_mail', systemPermissions: [EMAIL_SEND_CAPABILITY] };
  const RENDERED: RenderTemplateResult = {
    subject: 'Hi Ann', html: '<p>Hi Ann</p>', text: 'Hi Ann', resolved: { version: 'published', locale: 'en-US' },
  };

  function renderDouble(answer: RenderTemplateResult | Error = RENDERED) {
    const renderTemplate = vi.fn(async (input: RenderTemplateInput) => {
      if (answer instanceof Error) throw answer;
      return input.previewDrafts
        ? { ...answer, resolved: { version: 'draft' as const, locale: 'en-US', publishVerdict: { valid: false, errors: [{ path: 'bodyHtml', message: 'refused', code: 'rule' }] } } }
        : answer;
    });
    const send = vi.fn();
    const sendTemplate = vi.fn();
    const service: Partial<IEmailService> = { renderTemplate, send, sendTemplate } as Partial<IEmailService>;
    return { service, renderTemplate, send, sendTemplate };
  }

  it('a caller admitted to drafts gets the pending draft, labelled, with its publish verdict; nothing is sent', async () => {
    const { service, renderTemplate, send, sendTemplate } = renderDouble();
    const { postRender } = boot({ service, ctx: AUTHOR });
    const out = await postRender({ template: 'welcome', data: { who: 'Ann' }, locale: 'en-US', previewDrafts: true });

    expect(out.status).toBe(200);
    expect(out.body.success).toBe(true);
    expect(out.body.data).toMatchObject({ subject: 'Hi Ann', version: 'draft', locale: 'en-US' });
    expect(out.body.data.publishVerdict).toEqual({ valid: false, errors: [{ path: 'bodyHtml', message: 'refused', code: 'rule' }] });
    expect(renderTemplate.mock.calls[0][0]).toEqual({ template: 'welcome', data: { who: 'Ann' }, locale: 'en-US', previewDrafts: true });
    expect(send).not.toHaveBeenCalled();
    expect(sendTemplate).not.toHaveBeenCalled();
  });

  it('a caller the draft admission does not admit is answered the published rendering, labelled — not a refusal', async () => {
    const { service, renderTemplate } = renderDouble();
    const { postRender } = boot({ service, ctx: MAIL_ONLY });
    const out = await postRender({ template: 'welcome', data: { who: 'Ann' }, previewDrafts: true });

    expect(out.status).toBe(200);
    expect(out.body.data).toEqual({ subject: 'Hi Ann', html: '<p>Hi Ann</p>', text: 'Hi Ann', version: 'published', locale: 'en-US' });
    // The switch never reached the service.
    expect('previewDrafts' in renderTemplate.mock.calls[0][0]).toBe(false);
  });

  it('without the switch the published rendering is answered, labelled, even for an admitted caller', async () => {
    const { service, renderTemplate } = renderDouble();
    const { postRender } = boot({ service, ctx: AUTHOR });
    const out = await postRender({ template: 'welcome', package: 'com.acme.app' });

    expect(out.status).toBe(200);
    expect(out.body.data.version).toBe('published');
    expect(renderTemplate.mock.calls[0][0]).toEqual({ template: 'welcome', callerPackageId: 'com.acme.app' });
  });

  it('a caller without the mail capability is refused 403 before the provider is asked', async () => {
    const { service, renderTemplate } = renderDouble();
    const { postRender, provider } = boot({ service, ctx: MEMBER });
    const out = await postRender({ template: 'welcome', previewDrafts: true });

    expect(out.status).toBe(403);
    expect(out.body.error.code).toBe('PERMISSION_DENIED');
    expect(out.body.error.message).toContain(EMAIL_SEND_CAPABILITY);
    expect(provider).not.toHaveBeenCalled();
    expect(renderTemplate).not.toHaveBeenCalled();
  });

  it('the body is a closed set: an inline subject or body, an unknown key or no template is refused 400, and nothing renders', async () => {
    const { service, renderTemplate } = renderDouble();
    const { postRender } = boot({ service, ctx: AUTHOR });
    for (const body of [
      { template: 'welcome', subject: 'Typed {{who}}', bodyHtml: '<p>{{who}}</p>' },
      { template: 'welcome', previewDraft: true },
      { template: 'welcome', data: 'who=Ann' },
      { template: 'welcome', previewDrafts: 'yes' },
      { data: { who: 'Ann' } },
    ]) {
      const out = await postRender(body);
      expect(out.status, JSON.stringify(body)).toBe(400);
      expect(out.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(renderTemplate).not.toHaveBeenCalled();
  });

  it('the send\'s refusals keep their own sentence in the nested envelope: MISSING_VARIABLES 400, TEMPLATE_NOT_FOUND 404', async () => {
    const missing = boot({ service: renderDouble(new Error('MISSING_VARIABLES: deal')).service, ctx: AUTHOR });
    const refused = await missing.postRender({ template: 'welcome' });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatchObject({ code: 'VALIDATION_ERROR', message: 'MISSING_VARIABLES: deal', details: { refusal: 'MISSING_VARIABLES' } });

    const absent = boot({ service: renderDouble(new Error('TEMPLATE_NOT_FOUND: welcome (locale=en-US)')).service, ctx: AUTHOR });
    const notFound = await absent.postRender({ template: 'welcome' });
    expect(notFound.status).toBe(404);
    expect(notFound.body.error).toMatchObject({ code: 'RESOURCE_NOT_FOUND', details: { refusal: 'TEMPLATE_NOT_FOUND' } });
  });

  it('a mail service that cannot say which version it rendered is answered 501, never an unlabelled rendering', async () => {
    const { subject, html, text } = RENDERED;
    const { service } = renderDouble({ subject, html, text });
    const { postRender } = boot({ service, ctx: MAIL_ONLY });
    const out = await postRender({ template: 'welcome' });
    expect(out.status).toBe(501);
    expect(out.body.error.code).toBe('NOT_IMPLEMENTED');
    expect(JSON.stringify(out.body)).not.toContain(html);
  });
});
