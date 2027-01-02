// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The mail provider of a start from a built artifact alone, composed as `serve`
 * composes it: `createDefaultHostConfig` hands on the artifact's `email` block,
 * and `resolveEmailCapabilityArg` lays `OS_EMAIL_*` over it. Both halves are
 * read together here, because what a connection setting means depends on which
 * of the two named the server.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDefaultHostConfig } from '@objectstack/runtime';
import { resolveEmailCapabilityArg } from '@objectstack/plugin-email';

const MAIL_VARIABLES = [
  'OS_EMAIL_PROVIDER', 'OS_EMAIL_API_KEY', 'OS_EMAIL_SMTP_HOST', 'OS_EMAIL_SMTP_PORT',
  'OS_EMAIL_SMTP_SECURE', 'OS_EMAIL_SMTP_USER', 'OS_EMAIL_SMTP_PASSWORD',
];

const SMTP = { provider: 'smtp', options: { host: 'smtp.app.example', port: 2525, secure: false, user: 'app' } };

let root = '';
beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'artifact-mail-')); });
afterAll(() => { rmSync(root, { recursive: true, force: true }); });
beforeEach(() => { for (const name of MAIL_VARIABLES) vi.stubEnv(name, undefined); });
afterEach(() => { vi.unstubAllEnvs(); });

async function mailOptions(email: object, env: Record<string, string> = {}): Promise<Record<string, any>> {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const artifactPath = join(root, 'objectstack.json');
  writeFileSync(artifactPath, JSON.stringify({
    manifest: { id: 'com.example.mailer', namespace: 'mailer', version: '1.0.0', type: 'app', name: 'Mailer' },
    objects: [],
    email,
  }), 'utf8');
  const config = await createDefaultHostConfig({ databaseUrl: ':memory:', artifactPath });
  return resolveEmailCapabilityArg(config.email, process.env, config.appName).options;
}

describe('the mail provider of a start from a built artifact alone', () => {
  it('connects as the artifact says when the environment names nothing', async () => {
    expect((await mailOptions(SMTP)).providerOptions).toEqual(SMTP.options);
  });

  it('takes neither TLS nor the port from the artifact for a host the environment names', async () => {
    const { providerOptions } = await mailOptions(SMTP, { OS_EMAIL_SMTP_HOST: 'smtp.ops.example' });
    expect(providerOptions).toEqual({ host: 'smtp.ops.example', user: 'app' });
  });

  it.each(['OS_EMAIL_SMTP_USER', 'OS_EMAIL_SMTP_PASSWORD'])('keeps TLS required when %s comes from the environment', async (name) => {
    const { providerOptions } = await mailOptions(SMTP, { [name]: 'ops' });
    expect(providerOptions).toMatchObject({ host: 'smtp.app.example', port: 2525 });
    // Absent reads as the transport's default: TLS required.
    expect(providerOptions).not.toHaveProperty('secure');
  });

  it('lets OS_EMAIL_SMTP_SECURE decide', async () => {
    const env = { OS_EMAIL_SMTP_HOST: 'smtp.ops.example', OS_EMAIL_SMTP_PASSWORD: 'ops', OS_EMAIL_SMTP_SECURE: 'false' };
    expect((await mailOptions(SMTP, env)).providerOptions).toMatchObject({ host: 'smtp.ops.example', secure: false });
  });

  // Documented in production-readiness.mdx: the key goes to the provider the
  // artifact names until OS_EMAIL_PROVIDER names one.
  it('uses OS_EMAIL_API_KEY with the provider the artifact names, and OS_EMAIL_PROVIDER wins over it', async () => {
    expect(await mailOptions({ provider: 'resend' }, { OS_EMAIL_API_KEY: 'key' })).toMatchObject({ provider: 'resend', apiKey: 'key' });
    expect(await mailOptions({ provider: 'resend' }, { OS_EMAIL_PROVIDER: 'postmark' })).toMatchObject({ provider: 'postmark' });
    expect(await mailOptions({ provider: 'resend' }, { OS_EMAIL_PROVIDER: 'log' })).toMatchObject({ provider: 'log' });
  });
});
