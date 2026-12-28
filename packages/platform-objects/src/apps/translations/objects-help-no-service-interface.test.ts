// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #22093 — object field help is product guidance, in every locale.
//
// Studio renders a field's `help` (its source `description`) in the object
// forms. A service-interface name there (`IEmailService.send`) tells an author
// nothing they can act on; where the field is written from belongs in the code
// comment beside the field. The four `objects` bundles are walked whole, so a
// leaf added later with the same shape is caught too, in the locale it lands in.
//
// #46164 — nor does a Chinese field help carry a column's or an object's machine
// name (`value_enc`, `sys_secret`): it says what the field means, and names
// another field by its label. The few names kept are values the reader types or
// sees in that very field.

import { describe, expect, it } from 'vitest';

import { SysEmail } from '../../audit/sys-email.object.js';
import { enObjects } from './en.objects.generated.js';
import { esESObjects } from './es-ES.objects.generated.js';
import { jaJPObjects } from './ja-JP.objects.generated.js';
import { zhCNObjects } from './zh-CN.objects.generated.js';
import { zhHantObjects } from './zh-Hant.objects.generated.js';

/** The same shape the notify Template help pin uses (service-automation). */
const SERVICE_INTERFACE = /\bI[A-Z]\w*Service\b/;

const BUNDLES = { en: enObjects, 'es-ES': esESObjects, 'ja-JP': jaJPObjects, 'zh-CN': zhCNObjects };

function stringLeaves(node: unknown, path: string, out: Map<string, string>): Map<string, string> {
  if (typeof node === 'string') out.set(path, node);
  else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) stringLeaves(value, path ? `${path}.${key}` : key, out);
  }
  return out;
}

describe('objects bundles: field help names no service interface', () => {
  it('the pattern recognises the interface spelling it exists to keep out', () => {
    expect('Custom headers supplied to IEmailService.send').toMatch(SERVICE_INTERFACE);
  });

  for (const [locale, bundle] of Object.entries(BUNDLES)) {
    it(`${locale}: no string leaf carries a service-interface name`, () => {
      const leaves = stringLeaves(bundle, '', new Map());
      // Positive control: the walk reaches the two leaves this card rewrote.
      expect(leaves.get('sys_email.fields.headers_json.help')).toEqual(expect.any(String));
      expect(leaves.get('sys_email.fields.status.help')).toEqual(expect.any(String));
      const offenders = [...leaves].filter(([, text]) => SERVICE_INTERFACE.test(text)).map(([p]) => p);
      expect(offenders).toEqual([]);
    });
  }

  it('the sys_email source descriptions the en bundle is generated from name none either', () => {
    for (const name of ['headers_json', 'status'] as const) {
      const description = SysEmail.fields[name]?.description;
      expect(description).toEqual(expect.any(String));
      expect(description).not.toMatch(SERVICE_INTERFACE);
    }
  });
});

/** Lower-case words joined by underscores, as the screen walk reads a machine name (ui `screen-language.ts`). */
const MACHINE_NAME = /(?<![A-Za-z0-9])_?[a-z][a-z0-9]*(?:_[a-z0-9]+)+(?![A-Za-z0-9])/g;

/** Field help that may name these values, because the reader types them or sees them in that field. */
const KEPT_VALUES: Readonly<Record<string, readonly string[]>> = {
  // The codes the Revoke Reason column shows, each beside its meaning.
  'sys_session.revoke_reason': [
    'idle_timeout', 'absolute_max', 'concurrent_cap', 'ip_not_allowed', 'user_revoked', 'organization_membership_ended',
    'password_reset', 'admin_password_reset', 'dev_seed_retired', 'sso_provider_deleted', 'sso_sign_in_renewal',
  ],
  // The protocol's own values, each beside its meaning.
  'sys_oauth_application.token_endpoint_auth_method': ['client_secret_basic', 'client_secret_post'],
  // Examples of a name an administrator types.
  'sys_email_template.name': ['password_reset'],
  'sys_work_calendar.code': ['cn_standard'],
};

describe('objects bundles: Chinese field help carries no machine name', () => {
  type FieldCopy = { help?: string };
  type ObjectCopy = { fields?: Record<string, FieldCopy> };
  const CHINESE = { 'zh-CN': zhCNObjects, 'zh-Hant': zhHantObjects } as Record<string, Record<string, ObjectCopy>>;

  const namesIn = (bundle: Record<string, ObjectCopy>): Record<string, string[]> => {
    const found: Record<string, string[]> = {};
    for (const [object, copy] of Object.entries(bundle)) {
      for (const [field, { help }] of Object.entries(copy.fields ?? {})) {
        const names = [...new Set(help?.match(MACHINE_NAME) ?? [])];
        if (names.length > 0) found[`${object}.${field}`] = names;
      }
    }
    return found;
  };

  it('the reader finds a machine name in a sentence', () => {
    expect(namesIn({ sys_x: { fields: { a: { help: '值加密存放在 value_enc 中' }, b: { help: '值加密存放在「加密值」中' } } } }))
      .toEqual({ 'sys_x.a': ['value_enc'] });
  });

  it.each(Object.keys(CHINESE))('%s: the only machine names in field help are the kept values', (locale) => {
    expect(namesIn(CHINESE[locale]!)).toEqual(KEPT_VALUES);
  });
});
