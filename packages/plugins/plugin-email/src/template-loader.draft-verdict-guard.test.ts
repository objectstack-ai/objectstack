// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `_draft` guard of the registry loader's draft verdict (objectstack#39571
 * pin N4, carried from the email-template preview door, PR #39637).
 *
 * `draftVerdict` in `template-loader.ts` reads the publish verdict of the
 * pending draft a `previewDrafts` render showed through the protocol's by-name
 * draft-preview read. When that read answers an item WITHOUT the `_draft` tag
 * (the published item: the draft was published or discarded between the
 * render and the read), the loader answers no verdict, so the render answer
 * carries no `publishVerdict` and the Studio pane reads the draft as
 * unverified, never clean. The stub's published item carries `_diagnostics`
 * on purpose: without the guard that verdict would be passed off as the
 * draft's.
 */

import { describe, expect, it } from 'vitest';
import { EmailService } from './email-service.js';
import { createRegistryEmailTemplateLoader } from './template-loader.js';
import type { IEmailTransport, NormalizedEmailMessage, TransportSendResult } from '@objectstack/spec/contracts';

type AnyRecord = Record<string, any>;

class NoTransport implements IEmailTransport {
  async send(_message: NormalizedEmailMessage): Promise<TransportSendResult> {
    throw new Error('a render never sends');
  }
}

const PUBLISHED_DIAGNOSTICS = { valid: true, errors: [], warnings: [], from: 'published item' };
const DRAFT_DIAGNOSTICS = { valid: false, errors: [{ path: 'bodyHtml', message: 'refused', code: 'rule' }], warnings: [] };

const template = (over: AnyRecord = {}): AnyRecord => ({
  name: 'welcome',
  label: 'Welcome',
  locale: 'en-US',
  subject: 'Welcome {{who}}',
  bodyHtml: '<p>Hello {{who}}</p>',
  _packageId: 'com.example.app',
  ...over,
});

/**
 * A protocol whose list read serves the pending draft (tagged `_draft`) and
 * whose by-name draft-preview read answers `byName` — the published item when
 * the draft left between the two reads.
 */
function service(byName: AnyRecord) {
  const asked: AnyRecord[] = [];
  const protocol = {
    async getMetaItemsForExecution(request: AnyRecord) {
      const items = request.previewDrafts === true
        ? [template({ subject: 'Draft {{who}}', _draft: true })]
        : [template()];
      return { type: request.type, items };
    },
    async getMetaItem(request: AnyRecord) {
      asked.push({ ...request });
      return { type: request.type, name: request.name, item: byName };
    },
  };
  const svc = new EmailService({
    transport: new NoTransport(),
    defaultFrom: { address: 'no-reply@example.com' },
    templateLoader: createRegistryEmailTemplateLoader({ protocol: protocol as never }),
  });
  return { svc, asked };
}

describe('the draft verdict\'s `_draft` guard (objectstack#39571 pin N4)', () => {
  it('the by-name read answers the PUBLISHED item: the draft renders, labelled draft, with no publishVerdict', async () => {
    const { svc, asked } = service(template({ _diagnostics: PUBLISHED_DIAGNOSTICS }));
    const out = await svc.renderTemplate({ template: 'welcome', data: { who: 'Ann' }, previewDrafts: true });

    expect(out.subject).toBe('Draft Ann');
    expect(out.resolved?.version).toBe('draft');
    expect(out.resolved?.locale).toBe('en-US');
    expect(out.resolved).not.toHaveProperty('publishVerdict');
    // The by-name read was asked (the guard, not a missing read, withheld the verdict).
    expect(asked.map((r) => [r.previewDrafts, r.member])).toEqual([[true, 'en-US']]);
  });

  it('control: the by-name read answers the draft (tagged `_draft`): its verdict is the answer\'s publishVerdict', async () => {
    const { svc } = service(template({ subject: 'Draft {{who}}', _draft: true, _diagnostics: DRAFT_DIAGNOSTICS }));
    const out = await svc.renderTemplate({ template: 'welcome', data: { who: 'Ann' }, previewDrafts: true });

    expect(out.resolved?.version).toBe('draft');
    expect(out.resolved?.publishVerdict).toEqual(DRAFT_DIAGNOSTICS);
  });
});
