// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// `POST /email/render` with `previewDrafts` answers the publish verdict of the
// draft it RENDERED, also while another package publishes the template name.
//
// The showcase ships `showcase_task_done_email` in code. Another package, of
// its own namespace and no dependency on the showcase, drafts a template of
// that name. The door renders the draft and asks its verdict at the package the
// list stamps on it. Stamped with the showcase, the draft had no verdict, or
// the verdict of another draft: the one the showcase's own customization holds.
//
// Cases titled `CONTROL` answer the same whatever that stamp is.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

const SHOWCASE = 'com.example.showcase';
const SHIPPED = 'showcase_task_done_email';
const OWN = 'app.tplown';
const STORED = 'app.tplstored';

describe('POST /email/render: the verdict is the rendered draft\'s', () => {
  let stack: VerifyStack;
  let protocol: any;
  let admin: string;

  /** A template the publish door accepts (`true`) or refuses: a triple-braced hole in `bodyHtml`. */
  const template = (name: string, subject: string, publishable: boolean, extra: Record<string, unknown> = {}) => ({
    name, label: subject, locale: 'en-US', subject, active: true,
    bodyHtml: publishable ? '<p>{{ title }}</p>' : '<p>{{{ title }}}</p>', ...extra,
  });
  const save = (packageId: string, item: { name: string }, mode: 'draft' | 'publish' = 'draft') =>
    protocol.saveMetaItem({ type: 'email_template', name: item.name, item, packageId, mode });
  const preview = async (name: string, packageId: string) => {
    const res = await stack.apiAs(admin, 'POST', '/email/render', {
      template: name, data: { title: 'T' }, locale: 'en-US', package: packageId, previewDrafts: true,
    });
    const data = ((await res.json()) as any)?.data;
    return { status: res.status, subject: data?.subject, version: data?.version, publishable: data?.publishVerdict?.valid };
  };

  beforeAll(async () => {
    stack = await bootShowcase();
    admin = await stack.signIn();
    protocol = await stack.kernel.getServiceAsync<any>('protocol');
    for (const [id, namespace] of [[OWN, 'tplown'], [STORED, 'tplstored']]) {
      await protocol.installPackage({ manifest: { id, name: namespace, version: '0.1.0', type: 'app', namespace } });
    }
  }, 120_000);
  afterAll(async () => { await stack?.stop?.(); }, 60_000);

  it('CONTROL: no other package holds the name', async () => {
    await save(OWN, template('tplown_alone', 'Clean', true));
    expect(await preview('tplown_alone', OWN)).toEqual({ status: 200, subject: 'Clean', version: 'draft', publishable: true });
    await save(OWN, template('tplown_alone', 'Broken', false));
    expect(await preview('tplown_alone', OWN)).toEqual({ status: 200, subject: 'Broken', version: 'draft', publishable: false });
  }, 60_000);

  it('CONTROL: another Studio package published the name as a stored item', async () => {
    await save(STORED, template('tplown_twin', 'Twin', true), 'publish');
    await save(OWN, template('tplown_twin', 'Broken', false));
    expect(await preview('tplown_twin', OWN)).toEqual({ status: 200, subject: 'Broken', version: 'draft', publishable: false });
  }, 60_000);

  it('the name is shipped in code by the showcase: the draft has a verdict, its own', async () => {
    await save(OWN, template(SHIPPED, 'Clean', true));
    expect(await preview(SHIPPED, OWN)).toEqual({ status: 200, subject: 'Clean', version: 'draft', publishable: true });
    await save(OWN, template(SHIPPED, 'Broken', false));
    expect(await preview(SHIPPED, OWN)).toEqual({ status: 200, subject: 'Broken', version: 'draft', publishable: false });
    await expect(save(OWN, template(SHIPPED, 'Broken', false), 'publish')).rejects.toMatchObject({ code: 'INVALID_METADATA', status: 422 });
  }, 60_000);

  it('the showcase\'s own customization has a draft of the name too: each draft answers its own verdict, never the other\'s', async () => {
    const { packageId: pair = `${SHOWCASE}.custom` } = (await protocol.ensureCustomizationPackage({ basePackageId: SHOWCASE })) ?? {};
    const overrides = { package: SHOWCASE, basedOn: '0.1.0' };
    await save(pair, template(SHIPPED, 'Custom clean', true, { overrides }));
    await save(OWN, template(SHIPPED, 'Broken', false));
    expect(await preview(SHIPPED, OWN)).toEqual({ status: 200, subject: 'Broken', version: 'draft', publishable: false });
    await save(pair, template(SHIPPED, 'Custom broken', false, { overrides }));
    await save(OWN, template(SHIPPED, 'Clean', true));
    expect(await preview(SHIPPED, OWN)).toEqual({ status: 200, subject: 'Clean', version: 'draft', publishable: true });
    // CONTROL: named by the showcase, the customization's draft and its own verdict.
    expect(await preview(SHIPPED, SHOWCASE)).toEqual({ status: 200, subject: 'Custom broken', version: 'draft', publishable: false });
  }, 60_000);
});
