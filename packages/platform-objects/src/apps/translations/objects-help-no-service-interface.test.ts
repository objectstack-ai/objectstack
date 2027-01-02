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
// #46164, #46347 — nor does help carry a machine name, in any shipped locale: a
// column's or an object's (`value_enc`, `sys_secret`), or a code key's
// (`adminScope`). It says what the field means, and names another field by its
// label. The few names kept are values the reader types or sees in that field.
//
// #47961 — a choice is named by its label too, never by its stored value.

import { describe, expect, it } from 'vitest';

import { SysEmail } from '../../audit/sys-email.object.js';
import { arObjects } from './ar.objects.generated.js';
import { deObjects } from './de.objects.generated.js';
import { enObjects } from './en.objects.generated.js';
import { esESObjects } from './es-ES.objects.generated.js';
import { frObjects } from './fr.objects.generated.js';
import { jaJPObjects } from './ja-JP.objects.generated.js';
import { koObjects } from './ko.objects.generated.js';
import { ptBRObjects } from './pt-BR.objects.generated.js';
import { ruObjects } from './ru.objects.generated.js';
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

/**
 * Lower-case words joined by underscores (as the screen walk reads a machine
 * name, ui `screen-language.ts`), or a lower-case word that runs on into a
 * capital (`adminScope`).
 */
const MACHINE_NAME = /(?<![A-Za-z0-9])(?:_?[a-z][a-z0-9]*(?:_[a-z0-9]+)+|[a-z][a-z0-9]*[A-Z]\w*)(?![A-Za-z0-9])/g;

/** Field help that may name these values, because the reader types them or sees them in that field. */
const KEPT_VALUES: Readonly<Record<string, readonly string[]>> = {
  // The protocol's own values, each beside its meaning.
  'sys_oauth_application.token_endpoint_auth_method': ['client_secret_basic', 'client_secret_post'],
  // Examples of a name an administrator types.
  'sys_email_template.name': ['password_reset'],
  'sys_work_calendar.code': ['cn_standard'],
};

describe('objects bundles: help carries no machine name', () => {
  type FieldCopy = { label?: string; help?: string; options?: Record<string, string> };
  type ObjectCopy = { description?: string; fields?: Record<string, FieldCopy> };
  const LOCALES = {
    en: enObjects, 'zh-CN': zhCNObjects, 'zh-Hant': zhHantObjects, 'ja-JP': jaJPObjects, ko: koObjects, de: deObjects,
    fr: frObjects, 'es-ES': esESObjects, 'pt-BR': ptBRObjects, ru: ruObjects, ar: arObjects,
  } as Record<string, Record<string, ObjectCopy>>;

  const namesIn = (bundle: Record<string, ObjectCopy>): Record<string, string[]> => {
    const found: Record<string, string[]> = {};
    const read = (at: string, text: string | undefined): void => {
      const names = [...new Set(text?.match(MACHINE_NAME) ?? [])];
      if (names.length > 0) found[at] = names;
    };
    for (const [object, copy] of Object.entries(bundle)) {
      read(object, copy.description);
      for (const [field, { help }] of Object.entries(copy.fields ?? {})) read(`${object}.${field}`, help);
    }
    return found;
  };

  it('the reader finds a machine name of either spelling in a sentence', () => {
    expect(namesIn({
      sys_x: {
        description: 'Written by three producers (see managedBy).',
        fields: {
          a: { help: '值加密存放在 value_enc 中' },
          b: { help: '值加密存放在「加密值」中' },
          c: { help: "Must be allowlisted by the issuer's adminScope." },
          d: { help: 'The OIDC settings, as JSON: client ID and scopes.' },
        },
      },
    })).toEqual({ sys_x: ['managedBy'], 'sys_x.a': ['value_enc'], 'sys_x.c': ['adminScope'] });
  });

  it.each(Object.keys(LOCALES))('%s: the only machine names in object and field help are the kept values', (locale) => {
    expect(namesIn(LOCALES[locale]!)).toEqual(KEPT_VALUES);
  });

  /** Each quoted piece of a text, in the quotes of any shipped language. */
  const quoted = (text: string): string[] =>
    [...text.matchAll(/"([^"]+)"|“([^”]+)”|„([^“]+)“|«\s*([^»]+?)\s*»|「([^」]+)」/g)].map((m) => m.slice(1).find(Boolean)!);

  it.each(Object.keys(LOCALES))('%s: help names a choice by its label (#47961)', (locale) => {
    const field = (object: string, name: string): FieldCopy => LOCALES[locale]![object]!.fields![name]!;
    const duty = field('sys_business_unit_member', 'function_in_business_unit');
    expect(quoted(duty.help!).sort()).toEqual(Object.values(duty.options!).sort());
    const key = field('sys_trusted_key', 'status');
    expect(quoted(key.help!)).toEqual([key.options!.active, key.options!.revoked]);
    const scope = field('sys_setting', 'scope');
    expect(quoted(field('sys_setting', 'user_id').help!)).toEqual([scope.label, scope.options!.user]);
    for (const object of ['sys_email', 'sys_identity_email']) {
      for (const name of ['sent_at', 'error']) {
        expect(field(object, name).help, `${object}.${name}`).not.toMatch(/status=|["“„«`]\s*sent\b/);
      }
    }
  });
});
