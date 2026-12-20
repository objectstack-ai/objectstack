// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The template context's `baseUrl` key is the deployment's public origin —
 * the kernel's `public-origin` resolver (`@objectstack/core`) — read at each
 * send: the resolver's origin, else the context's own `baseUrl`, else none,
 * never a guessed `http://localhost:<port>`.
 *
 * The rows drive the resolver over an environment of their own, the context
 * `resolveEmailCapabilityArg` builds from `config.email` (what a served boot
 * constructs the plugin with), and a real `EmailService` render.
 */

import { describe, it, expect } from 'vitest';
import { createPublicOriginService, type PublicOriginEnv } from '@objectstack/core';
import { resolveEmailCapabilityArg } from './capability-arg.js';
import { withDeploymentBaseUrl } from './deployment-base-url.js';
import { EmailService, type TemplateLoader, type EmailTemplateRow } from './email-service.js';
import type { IEmailTransport, NormalizedEmailMessage, TransportSendResult } from '@objectstack/spec/contracts';

const CONFIG = { defaultTemplateContext: { baseUrl: 'https://config.example.com/' } };

/** The `baseUrl` a send's context carries, for this config, environment and registration. */
function baseUrlOf(cfgEmail: Record<string, any>, env: PublicOriginEnv, registered?: string): unknown {
  const origins = createPublicOriginService({ env: () => env });
  if (registered) origins.register('@objectstack/plugin-approvals publicBaseUrl option', registered);
  const { defaultTemplateContext } = resolveEmailCapabilityArg(cfgEmail, env as NodeJS.ProcessEnv).options as {
    defaultTemplateContext: Record<string, unknown>;
  };
  return { ...withDeploymentBaseUrl(defaultTemplateContext, origins) }.baseUrl;
}

describe('defaultTemplateContext.baseUrl — the deployment public origin', () => {
  it('OS_AUTH_URL, then legacy BETTER_AUTH_URL, then OS_BASE_URL, each over the config', () => {
    expect(baseUrlOf(CONFIG, { OS_AUTH_URL: 'https://auth.example.com/', BETTER_AUTH_URL: 'https://legacy.example.com', OS_BASE_URL: 'https://base.example.com' }))
      .toBe('https://auth.example.com');
    expect(baseUrlOf(CONFIG, { BETTER_AUTH_URL: 'https://legacy.example.com', OS_BASE_URL: 'https://base.example.com' }))
      .toBe('https://legacy.example.com');
    expect(baseUrlOf(CONFIG, { OS_BASE_URL: 'https://base.example.com/app//' })).toBe('https://base.example.com/app');
  });

  it('a registered origin (the approvals publicBaseUrl option) is what the mail links to, as the approval e-mail and the Slack DM do', () => {
    // Today's measurement row 8: only the approvals option set used to give the
    // mail `http://localhost:3000`.
    expect(baseUrlOf({}, {}, 'https://approvals.example.com')).toBe('https://approvals.example.com');
  });

  it('with no origin resolved, the config\'s own baseUrl, trailing slash trimmed', () => {
    expect(baseUrlOf(CONFIG, {})).toBe('https://config.example.com');
  });

  it('[F2] with nothing configured there is no baseUrl — never a guessed localhost, whatever port is set', () => {
    expect(baseUrlOf({}, {})).toBeUndefined();
    expect(baseUrlOf({}, { OS_PORT: '4100', PORT: '4200' })).toBeUndefined();
  });

  it('[F3/F4] a variable set empty or to a bare host names no origin: the config\'s baseUrl, else none', () => {
    expect(baseUrlOf(CONFIG, { OS_AUTH_URL: '', OS_BASE_URL: 'https://base.example.com' })).toBe('https://config.example.com');
    expect(baseUrlOf({}, { OS_AUTH_URL: 'crm.example.com' })).toBeUndefined();
  });

  it('is read at each send, not once at boot', () => {
    const env: Record<string, string | undefined> = {};
    const context = withDeploymentBaseUrl({ appName: 'Acme' }, createPublicOriginService({ env: () => env }));
    expect({ ...context }.baseUrl).toBeUndefined();
    env.OS_BASE_URL = 'https://later.example.com';
    expect({ ...context }).toEqual({ appName: 'Acme', baseUrl: 'https://later.example.com' });
  });

  it('control: appName resolves exactly as before, beside it', () => {
    const contextOf = (cfg: Record<string, any>, env: NodeJS.ProcessEnv) =>
      resolveEmailCapabilityArg(cfg, env).options.defaultTemplateContext as Record<string, unknown>;
    expect(contextOf({ appName: 'Key', defaultTemplateContext: { appName: 'Context' } }, { OS_APP_NAME: 'Env' }).appName).toBe('Env');
    expect(contextOf({ defaultTemplateContext: { appName: 'Context' } }, {}).appName).toBe('Context');
    expect(contextOf({}, {}).appName).toBe('ObjectStack');
  });
});

// ── what a template renders with it ─────────────────────────────────────────

class CaptureTransport implements IEmailTransport {
  public sent: NormalizedEmailMessage[] = [];
  async send(message: NormalizedEmailMessage): Promise<TransportSendResult> {
    this.sent.push(message);
    return { messageId: `msg-${this.sent.length}` };
  }
}

const recordLink: EmailTemplateRow = {
  name: 'crm.deal_assigned',
  locale: 'en-US',
  subject: 'Deal assigned',
  body_html: '<p>Open it at {{baseUrl}}/x/1</p>',
  body_text: 'Open it at {{baseUrl}}/x/1',
  active: true,
};

function serviceWith(env: PublicOriginEnv): EmailService {
  const loader: TemplateLoader = { async load(name) { return name === recordLink.name ? recordLink : null; } };
  return new EmailService({
    transport: new CaptureTransport(),
    defaultFrom: { address: 'no-reply@x.com' },
    templateLoader: loader,
    defaultTemplateContext: withDeploymentBaseUrl({}, createPublicOriginService({ env: () => env })),
  });
}

describe('a template renders {{baseUrl}} as the absolute link', () => {
  it('produces the absolute link in every face', async () => {
    const out = await serviceWith({ OS_BASE_URL: 'https://crm.example.com/' })
      .renderTemplate({ template: 'crm.deal_assigned' });
    expect(out.text).toBe('Open it at https://crm.example.com/x/1');
    expect(out.html).toBe('<p>Open it at https://crm.example.com/x/1</p>');
  });

  it("a send's own data.baseUrl still wins over the deployment's", async () => {
    const out = await serviceWith({ OS_BASE_URL: 'https://crm.example.com' })
      .renderTemplate({ template: 'crm.deal_assigned', data: { baseUrl: 'https://tenant.example.com' } });
    expect(out.text).toBe('Open it at https://tenant.example.com/x/1');
  });
});
