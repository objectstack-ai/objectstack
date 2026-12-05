// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `IEmailService.renderTemplate` (#9225) — the render-only face of the one
 * template resolver. Same `(name, locale)` ladder, same `{{var}}` renderer
 * (ADR-0053 format filters included) as `sendTemplate`, ZERO send path: no
 * transport call, no `sys_email` row, no queue.
 */

import { describe, it, expect } from 'vitest';
import { SchemaRegistry, assertEngineFindOnePredicate } from '@objectstack/objectql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { EmailService, type TemplateLoader, type EmailTemplateRow } from './email-service.js';
import { createRegistryEmailTemplateLoader } from './template-loader.js';
import type { IEmailTransport, NormalizedEmailMessage, TransportSendResult } from '@objectstack/spec/contracts';

class CaptureTransport implements IEmailTransport {
  public sent: NormalizedEmailMessage[] = [];
  async send(message: NormalizedEmailMessage): Promise<TransportSendResult> {
    this.sent.push(message);
    return { messageId: `msg-${this.sent.length}` };
  }
}

/** Exact-locale loader — the en-US fallback lives in the service's ladder. */
function makeLoader(rows: EmailTemplateRow[]): TemplateLoader {
  return {
    async load(name, locale) {
      if (locale === undefined) return rows.find((r) => r.name === name) ?? null;
      return rows.find((r) => r.name === name && r.locale === locale) ?? null;
    },
  };
}

function makeService(rows: EmailTemplateRow[]) {
  const transport = new CaptureTransport();
  const inserts: Array<Record<string, any>> = [];
  const svc = new EmailService({
    transport,
    defaultFrom: { address: 'no-reply@x.com' },
    templateLoader: makeLoader(rows),
    persistence: {
      async insert(row) { inserts.push(row); return { id: row.id }; },
      async update() { /* noop */ },
    },
  });
  return { svc, transport, inserts };
}

const enUs: EmailTemplateRow = {
  name: 'deal.won',
  locale: 'en-US',
  subject: 'Deal won: {{deal.name}}',
  body_html: '<p>Hi {{user.name}}, deal <b>{{deal.name}}</b> closed.</p>',
  body_text: 'Hi {{user.name}}, deal {{deal.name}} closed.',
  active: true,
};

const zhCn: EmailTemplateRow = {
  name: 'deal.won',
  locale: 'zh-CN',
  subject: '赢单:{{deal.name}}',
  body_html: '<p>{{user.name}},{{deal.name}} 已成交。</p>',
  active: true,
};

describe('EmailService.renderTemplate (#9225)', () => {
  it('renders subject/html/text from the resolved row WITHOUT sending — no transport call, no sys_email row', async () => {
    const { svc, transport, inserts } = makeService([enUs]);

    const out = await svc.renderTemplate({
      template: 'deal.won',
      data: { user: { name: 'Alice' }, deal: { name: 'Acme' } },
    });

    expect(out).toEqual({
      subject: 'Deal won: Acme',
      html: '<p>Hi Alice, deal <b>Acme</b> closed.</p>',
      text: 'Hi Alice, deal Acme closed.',
      // [#39566] The answer names the version and locale it rendered.
      resolved: { version: 'published', locale: 'en-US' },
    });
    // Strictly render-only (the ruling's zero-send-path clause): nothing
    // reached the transport and nothing was persisted.
    expect(transport.sent).toHaveLength(0);
    expect(inserts).toHaveLength(0);
  });

  it('resolves the recipient locale exactly, and derives text from html when the row has no body_text', async () => {
    const { svc } = makeService([enUs, zhCn]);

    const out = await svc.renderTemplate({
      template: 'deal.won',
      locale: 'zh-CN',
      data: { user: { name: '张三' }, deal: { name: 'Acme' } },
    });

    expect(out.subject).toBe('赢单:Acme');
    expect(out.html).toBe('<p>张三,Acme 已成交。</p>');
    // zh-CN row declares no body_text → text is htmlToText(rendered html).
    expect(out.text).toBe('张三,Acme 已成交。');
  });

  it('falls back to en-US when the requested locale has no row (the documented ladder)', async () => {
    const { svc } = makeService([enUs, zhCn]);

    const out = await svc.renderTemplate({
      template: 'deal.won',
      locale: 'ja-JP',
      data: { user: { name: 'Yuki' }, deal: { name: 'Acme' } },
    });

    expect(out.subject).toBe('Deal won: Acme');
  });

  it('renders ADR-0053 format-filter holes with the input reference timezone', async () => {
    const tpl: EmailTemplateRow = {
      name: 'order.shipped',
      locale: 'en-US',
      subject: 'Shipped',
      body_html: '<p>Ships {{ shipAt | datetime }}</p>',
      body_text: 'Ships {{ shipAt | datetime }}',
      active: true,
    };
    const { svc } = makeService([tpl]);

    // 2026-06-02T01:30Z is still 2026-06-01 in America/New_York.
    const out = await svc.renderTemplate({
      template: 'order.shipped',
      data: { shipAt: '2026-06-02T01:30:00.000Z' },
      timezone: 'America/New_York',
    });

    expect(out.text).toContain('6/1/26'); // shifted to the NY calendar day
    expect(out.text).not.toContain('2026-06-02T01:30'); // not raw ISO
  });

  it('throws TEMPLATE_NOT_FOUND when no row matches (name, locale|en-US)', async () => {
    const { svc, transport } = makeService([enUs]);
    await expect(svc.renderTemplate({ template: 'no.such_template' }))
      .rejects.toThrow(/TEMPLATE_NOT_FOUND/);
    expect(transport.sent).toHaveLength(0);
  });

  it('throws TEMPLATE_INACTIVE for a resolvable but deactivated row', async () => {
    const { svc } = makeService([{ ...enUs, active: false }]);
    await expect(svc.renderTemplate({ template: 'deal.won' }))
      .rejects.toThrow(/TEMPLATE_INACTIVE/);
  });

  it('throws MISSING_VARIABLES naming the absent required variables', async () => {
    const tpl: EmailTemplateRow = {
      ...enUs,
      variables_json: JSON.stringify([
        { name: 'user.name', required: true },
        { name: 'deal.name', required: true },
      ]),
    };
    const { svc } = makeService([tpl]);
    await expect(svc.renderTemplate({ template: 'deal.won', data: { user: { name: 'Alice' } } }))
      .rejects.toThrow(/MISSING_VARIABLES: deal.name/);
  });

  it('throws VALIDATION_FAILED without a template name, and TEMPLATE_NOT_FOUND without a loader', async () => {
    const { svc } = makeService([enUs]);
    await expect(svc.renderTemplate({ template: '' }))
      .rejects.toThrow(/VALIDATION_FAILED: template name is required/);

    const bare = new EmailService({ transport: new CaptureTransport() });
    await expect(bare.renderTemplate({ template: 'deal.won' }))
      .rejects.toThrow(/TEMPLATE_NOT_FOUND: no templateLoader configured/);
  });
});

/**
 * [#39566, ruling 7407899642] The preview reads the PENDING DRAFT when one
 * exists, otherwise the published template, and says which one it rendered.
 *
 * Booted on the real read: `ObjectStackProtocolImplementation` over a
 * `sys_metadata` row double (the `template-loader.test.ts` world shape), the
 * registry loader and the service — nothing on the read, the render or the
 * draft's publish verdict is stubbed. The verdict is compared against the
 * protocol's own by-name draft read in the same test, never restated.
 */
describe('EmailService.renderTemplate — the pending draft (#39566, ruling 7407899642)', () => {
  type AnyRecord = Record<string, any>;
  const matches = (row: AnyRecord, where: AnyRecord | undefined) => Object.entries(where ?? {}).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`engine double: logical operator ${k} is not implemented`);
    if (v !== null && typeof v === 'object') {
      if (Object.keys(v).join() !== '$in' || !Array.isArray(v.$in)) throw new Error(`engine double: operator ${Object.keys(v).join(', ')} is not implemented`);
      return (v.$in as unknown[]).includes(row[k]);
    }
    return (row[k] ?? null) === v;
  });
  const body = (name: string, locale: string, subject: string, bodyHtml: string, extra: AnyRecord = {}) =>
    JSON.stringify({ name, label: name, locale, subject, bodyHtml, ...extra });
  // The canonical member (`en-US`) is stored with no `bundle_member`, every
  // other member under its tag — as the metadata store writes them.
  const row = (id: string, name: string, state: 'active' | 'draft', locale: string, metadata: string, packageId: string | null = null) =>
    ({ id, type: 'email_template', name, state, package_id: packageId, bundle_member: locale === 'en-US' ? null : locale, metadata });

  /** The rows a person published and an agent left pending (ADR-0033: agents draft, people publish). */
  const ROWS = [
    row('w_en', 'welcome', 'active', 'en-US', body('welcome', 'en-US', 'Welcome {{who}}', '<p>Hi {{who}}</p>')),
    row('w_en_d', 'welcome', 'draft', 'en-US', body('welcome', 'en-US', 'Pending welcome {{who}}', '<p>Hello there, {{who}}</p>')),
    row('n_en_d', 'brand_new', 'draft', 'en-US', body('brand_new', 'en-US', 'New {{who}}', '<p>First words for {{who}}</p>')),
    row('d_en', 'digest', 'active', 'en-US', body('digest', 'en-US', 'Digest {{who}}', '<p>EN {{who}}</p>')),
    row('d_zh', 'digest', 'active', 'zh-CN', body('digest', 'zh-CN', '摘要 {{who}}', '<p>ZH {{who}}</p>')),
    row('d_zh_d', 'digest', 'draft', 'zh-CN', body('digest', 'zh-CN', '待发布摘要 {{who}}', '<p>{{{who}}}</p>')),
    row('r_en_d', 'needs_vars', 'draft', 'en-US', body('needs_vars', 'en-US', 'Hi {{who}}', '<p>{{who}} {{deal}}</p>', {
      variables: [{ name: 'deal', type: 'string', required: true }],
    })),
  ];

  /**
   * `rows` are the `sys_metadata` rows; `shipped` installs each package id as
   * a code-declared app and registers its template, as a package that ships
   * one does.
   */
  function world(rows: AnyRecord[] = ROWS, shipped: Array<[string, AnyRecord]> = [], manifests: AnyRecord[] = []) {
    const reg = new SchemaRegistry({ multiTenant: false } as never);
    reg.logLevel = 'silent';
    // Packages installed with their own manifests first (an App and its modules).
    for (const manifest of manifests) reg.installPackage(manifest as never, 'code');
    for (const [id, item] of shipped) {
      if (!reg.getPackage(id)) {
        reg.installPackage({ id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop() } as never, 'code');
      }
      reg.registerItem('email_template', item, 'name' as never, id);
    }
    const pick = (o?: { where?: AnyRecord; limit?: number }) => rows.filter((r) => matches(r, o?.where)).slice(0, o?.limit ?? rows.length);
    // A read-only engine: no insert, update or delete verb, so a write of any
    // row (a `sys_email` one included) would throw rather than pass unseen.
    const engine = {
      registry: reg,
      find: async (_object: string, o?: { where?: AnyRecord; limit?: number }) => pick(o),
      findOne: async (object: string, o?: { where?: AnyRecord }) => {
        assertEngineFindOnePredicate(object, o as never);
        return pick(o)[0] ?? null;
      },
      count: async () => 0,
      aggregate: async () => [],
    };
    const protocol = new ObjectStackProtocolImplementation(engine as never);
    const transport = new CaptureTransport();
    const inserts: Array<Record<string, any>> = [];
    const svc = new EmailService({
      transport,
      defaultFrom: { address: 'no-reply@x.com' },
      templateLoader: createRegistryEmailTemplateLoader({ protocol: protocol as never, registry: reg as never }),
      persistence: {
        async insert(r) { inserts.push(r); return { id: r.id }; },
        async update() { /* noop */ },
      },
    });
    return { svc, protocol, transport, inserts };
  }

  it('red case 1: a published template with a pending draft renders the DRAFT, and says so', async () => {
    const { svc, transport, inserts } = world();
    const out = await svc.renderTemplate({ template: 'welcome', data: { who: 'Ann' }, previewDrafts: true });
    expect(out.subject).toBe('Pending welcome Ann');
    expect(out.html).toBe('<p>Hello there, Ann</p>');
    expect(out.resolved).toMatchObject({ version: 'draft', locale: 'en-US' });
    expect(transport.sent).toHaveLength(0);
    expect(inserts).toHaveLength(0);
  });

  it('red case 2: a template that exists only as a draft renders, and says so', async () => {
    const { svc } = world();
    const out = await svc.renderTemplate({ template: 'brand_new', data: { who: 'Ann' }, previewDrafts: true });
    expect(out.subject).toBe('New Ann');
    expect(out.resolved).toMatchObject({ version: 'draft', locale: 'en-US' });
  });

  it('red case 3: a draft of ONE language member renders with its publish verdict; the other member stays published', async () => {
    const { svc, protocol } = world();
    const zh = await svc.renderTemplate({ template: 'digest', locale: 'zh-CN', data: { who: 'Lin' }, previewDrafts: true });
    expect(zh.subject).toBe('待发布摘要 Lin');
    expect(zh.html).toBe('<p>Lin</p>');
    expect(zh.resolved?.version).toBe('draft');
    expect(zh.resolved?.locale).toBe('zh-CN');
    // The verdict is the protocol's own draft read of that member, compared, not restated.
    const read = await protocol.getMetaItem({ type: 'email_template', name: 'digest', state: 'draft', member: 'zh-CN' } as never) as AnyRecord;
    expect(read.item._diagnostics).toBeDefined();
    expect(zh.resolved?.publishVerdict).toEqual(read.item._diagnostics);

    const en = await svc.renderTemplate({ template: 'digest', locale: 'en-US', data: { who: 'Lin' }, previewDrafts: true });
    expect(en.subject).toBe('Digest Lin');
    expect(en.resolved).toEqual({ version: 'published', locale: 'en-US' });
  });

  it('red case 4 (L2 M1): a pending draft stored as the declared override in a shipped template\'s pair renders, with the verdict read where that row is stored', async () => {
    // A template the package ships, and an agent's draft of it in the base's
    // paired `.custom` package (ADR-0146 D3), whose body declares the override.
    const BASE = 'com.acme.crm';
    const PAIR = `${BASE}.custom`;
    const shippedItem = { name: 'crm_welcome', label: 'crm_welcome', locale: 'en-US', subject: 'Shipped {{who}}', bodyHtml: '<p>Shipped {{who}}</p>' };
    const pairDraft = row('c_en_d', 'crm_welcome', 'draft', 'en-US', body('crm_welcome', 'en-US', 'Customized {{who}}', '<p>Customized {{who}}</p>', {
      overrides: { package: BASE, basedOn: '1.0.0' },
    }), PAIR);
    const { svc, protocol } = world([pairDraft], [[BASE, shippedItem]]);

    const published = await svc.renderTemplate({ template: 'crm_welcome', data: { who: 'Ann' } });
    expect(published.subject).toBe('Shipped Ann');
    expect(published.resolved).toEqual({ version: 'published', locale: 'en-US' });

    const out = await svc.renderTemplate({ template: 'crm_welcome', data: { who: 'Ann' }, previewDrafts: true });
    expect(out.subject).toBe('Customized Ann');
    expect(out.resolved).toMatchObject({ version: 'draft', locale: 'en-US' });
    // The verdict of the row rendered, read at the address that row is stored
    // at (the pair), compared against the protocol's own draft read there.
    const read = await protocol.getMetaItem({ type: 'email_template', name: 'crm_welcome', state: 'draft', member: 'en-US', packageId: PAIR } as never) as AnyRecord;
    expect(read.item._diagnostics).toBeDefined();
    expect(out.resolved?.publishVerdict).toEqual(read.item._diagnostics);
  });

  /**
   * [L2 S3] A tenant's edit follows its item across the packages of one App
   * (`suite-moved-overlay.ts`): the template moved from the App to its module,
   * and the pending draft is still stored against the former owner — in the
   * App's pair declaring the App, or bound to the App itself, declaring
   * nothing. The list serves either in the module's slot; the verdict is the
   * protocol's own for the row it serves there.
   */
  const APP = 'com.acme.crm';
  const MODULE = 'com.acme.crm.sales';
  const movedWorld = (draft: AnyRecord) => world([draft], [[MODULE, {
    name: 'crm_welcome', label: 'crm_welcome', locale: 'en-US', subject: 'Shipped {{who}}', bodyHtml: '<p>Shipped {{who}}</p>',
  }]], [
    { id: APP, name: APP, version: '2.0.0', type: 'app', namespace: 'crm' },
    { id: MODULE, name: MODULE, version: '2.0.0', type: 'module', namespace: 'sales', dependencies: { [APP]: '^2.0.0' } },
  ]);
  const movedDraft = (extra: AnyRecord, packageId: string) =>
    row('m_en_d', 'crm_welcome', 'draft', 'en-US', body('crm_welcome', 'en-US', 'Customized {{who}}', '<p>Customized {{who}}</p>', extra), packageId);

  it.each([
    ['the App\'s pair, declaring the former owner', movedDraft({ overrides: { package: APP, basedOn: '1.0.0' } }, `${APP}.custom`)],
    ['bound to the former owner itself, declaring nothing', movedDraft({}, APP)],
  ])('red case 5 (L2 S3): a moved edit\'s pending draft (%s) renders, with the publish verdict of the row served', async (_shape, draft) => {
    const { svc, protocol } = movedWorld(draft);

    const published = await svc.renderTemplate({ template: 'crm_welcome', data: { who: 'Ann' } });
    expect(published.subject).toBe('Shipped Ann');
    expect(published.resolved).toEqual({ version: 'published', locale: 'en-US' });

    const out = await svc.renderTemplate({ template: 'crm_welcome', data: { who: 'Ann' }, previewDrafts: true });
    expect(out.subject).toBe('Customized Ann');
    expect(out.resolved).toMatchObject({ version: 'draft', locale: 'en-US' });
    expect(out.resolved?.publishVerdict).toMatchObject({ valid: expect.any(Boolean) });
    // Compared, not restated: the protocol's strict draft read at the address
    // the row is stored at (its own binding) judges the same row.
    const strict = await protocol.getMetaItem({ type: 'email_template', name: 'crm_welcome', state: 'draft', member: 'en-US', packageId: draft.package_id } as never) as AnyRecord;
    expect(out.resolved?.publishVerdict).toEqual(strict.item._diagnostics);
  });

  it('without the switch the published template renders, labelled published', async () => {
    const { svc } = world();
    const out = await svc.renderTemplate({ template: 'welcome', data: { who: 'Ann' } });
    expect(out.subject).toBe('Welcome Ann');
    expect(out.resolved).toEqual({ version: 'published', locale: 'en-US' });
    await expect(svc.renderTemplate({ template: 'brand_new', data: { who: 'Ann' } })).rejects.toThrow(/TEMPLATE_NOT_FOUND/);
  });

  it('a send never reads a draft: the switch smuggled onto a send input still delivers the published text', async () => {
    const { svc, transport } = world();
    await svc.sendTemplate({ template: 'welcome', to: 'ann@example.org', data: { who: 'Ann' }, previewDrafts: true } as never);
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0].subject).toBe('Welcome Ann');
    await expect(svc.sendTemplate({ template: 'brand_new', to: 'ann@example.org', previewDrafts: true } as never))
      .rejects.toThrow(/TEMPLATE_NOT_FOUND/);
  });

  it('renders exactly what sendTemplate would, HTML escaping included', async () => {
    const { svc, transport } = world();
    const data = { who: '<b>Tom & Jerry</b>' };
    const out = await svc.renderTemplate({ template: 'welcome', data });
    await svc.sendTemplate({ template: 'welcome', to: 'ann@example.org', data });
    const sent = transport.sent[0];
    expect({ subject: out.subject, html: out.html, text: out.text }).toEqual({ subject: sent.subject, html: sent.html, text: sent.text });
    expect(out.html).toBe('<p>Hi &lt;b&gt;Tom &amp; Jerry&lt;/b&gt;</p>');
  });

  it('a draft refuses MISSING_VARIABLES exactly as a send of it would, and nothing is delivered or logged', async () => {
    const { svc, transport, inserts } = world();
    await expect(svc.renderTemplate({ template: 'needs_vars', data: { who: 'Ann' }, previewDrafts: true }))
      .rejects.toThrow(/^MISSING_VARIABLES: deal$/);
    const ok = await svc.renderTemplate({ template: 'needs_vars', data: { who: 'Ann', deal: 'Acme' }, previewDrafts: true });
    expect(ok.html).toBe('<p>Ann Acme</p>');
    expect(transport.sent).toHaveLength(0);
    expect(inserts).toHaveLength(0);
  });
});
