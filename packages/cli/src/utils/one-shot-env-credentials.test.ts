// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #41907 — a one-shot command reads `OS_DATASOURCE_<NAME>_PASSWORD` for the
 * declared datasources it connects only while the operator set the host
 * switch, and only for a name the host registers from code.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '@objectstack/service-datasource';
import { oneShotEnvCredentials } from './one-shot-env-credentials.js';

const SWITCH = 'OS_DATASOURCE_ENV_CREDENTIALS';
const VARIABLE = 'OS_DATASOURCE_QA_MAIN_PASSWORD';

/** A context whose code-datasource set holds `names`, or none at all. */
const ctx = (names?: string[]) => ({
  getService: (name: string) => {
    if (name === 'code-datasource-names' && names) return new Set(names);
    throw new Error(`no ${name}`);
  },
});

describe('oneShotEnvCredentials', () => {
  it('is absent while the switch is unset or off: nothing is read', async () => {
    expect(await oneShotEnvCredentials(ctx(['qa_main']), { [VARIABLE]: 'x' })).toBeUndefined();
    expect(await oneShotEnvCredentials(ctx(['qa_main']), { [SWITCH]: 'off', [VARIABLE]: 'x' })).toBeUndefined();
  });

  it('with the switch on, serves the names the host registers from code', async () => {
    const slot = await oneShotEnvCredentials(ctx(['qa_main']), { [SWITCH]: 'on', [VARIABLE]: 'x' });
    expect(slot?.read(VARIABLE)).toBe('x');
    expect(slot?.isCodeDatasource('qa_main')).toBe(true);
    expect(slot?.isCodeDatasource('made_in_setup')).toBe(false);
  });

  it('a kernel with no code-datasource set names nothing as code', async () => {
    const slot = await oneShotEnvCredentials(ctx(), { [SWITCH]: 'on' });
    expect(slot?.isCodeDatasource('qa_main')).toBe(false);
  });

  it('is what the schema-migration boot connects declared datasources with', () => {
    const source = readFileSync(new URL('./schema-migrate.ts', import.meta.url), 'utf8');
    expect(source).toContain('const envCredentials = await oneShotEnvCredentials(ctx);');
    expect(source).toContain('...(envCredentials ? { envCredentials } : {}),');
  });
});
