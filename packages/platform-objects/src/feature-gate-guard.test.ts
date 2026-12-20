// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Completeness guard (#2874 P2): the PUBLIC_AUTH_FEATURES registry
 * (`@objectstack/spec/kernel`) and the feature gates actually carried by the
 * platform objects must stay in lockstep, in BOTH directions:
 *
 * 1. Forward (registry → objects): every `gatedInputs` path must resolve to a
 *    real action/param whose lowered `visible` predicate carries the flag's
 *    gate as one top-level `&&` conjunct (see {@link carriesGateConjunct}).
 *    Removing a `requiresFeature` annotation (or the whole input) without
 *    updating the registry turns this red.
 * 2. Reverse (objects → registry): every `features.<name>` reference inside
 *    any action/param `visible` predicate must name a registry flag AND be
 *    booked in that flag's `gatedInputs`. Adding a gate without registry
 *    bookkeeping turns this red.
 *
 * One booked path can stand for two params (#28280):
 * `sys_user.actions.create_user.params.email` in `phoneNumber.gatedInputs`
 * books BOTH Email params of Create User, because a param's `required` is
 * static and the field is required only while phone sign-in is off. The first,
 * optional param carries the canonical opt-in gate, and the forward guard
 * resolves the path to that first param. The second, required param is
 * NEGATIVELY gated (`has(features.phoneNumber) && features.phoneNumber !=
 * true`); the registry does not model a negated gate, so the reverse guard
 * only checks it is booked, and its verdicts are pinned in
 * `identity/sys-user-create-user-email-required.test.ts`.
 *
 * A field group's `visibleWhen` is the third site (#30692): a group declaring
 * `requiresFeature` is lowered there, booked as `<object>.fieldGroups.<key>`,
 * and walked in both directions like an action.
 *
 * An action notice's `visible` is the fourth site (#39045): a notice gates
 * nothing, so a flag its condition reads is booked in the flag's
 * `noticePaths`, not `gatedInputs`, and walked in both directions (every
 * booked path is a declared notice reading the flag; every `features.*` read
 * in a notice condition is booked). The invite actions' mail notice also pins
 * its exact condition, since "reads the flag" alone would pass an inverted one.
 *
 * Scope notes: objects that moved to capability plugins per ADR-0029 K2
 * (plugin-security / plugin-sharing / plugin-audit / service-realtime /
 * plugin-webhooks) are outside this package and this guard; none of them
 * reference `features.*` today. Object FIELDS (`visibleWhen`) carry no
 * feature gates today and are not walked. Per the issue's explicit non-goal,
 * this guard cannot catch a brand-new capability-dependent input that was
 * never annotated at all — that ground truth lives in plugin runtime
 * behavior.
 */

import { describe, expect, it } from 'vitest';
import {
  PUBLIC_AUTH_FEATURES,
  featureGatePredicate,
  type PublicAuthFeatureName,
} from '@objectstack/spec/kernel';
import * as identity from './identity/index.js';
import * as metadata from './metadata/index.js';
import * as system from './system/index.js';

type AnyParam = { name?: string; field?: string; visible?: { source?: string } };
type AnyNotice = { visible?: { source?: string } | boolean };
type AnyAction = { name?: string; visible?: { source?: string }; params?: AnyParam[]; notices?: Record<string, AnyNotice> };
type AnyGroup = { key?: string; visibleWhen?: { source?: string } };
type AnyObject = { name?: string; actions?: AnyAction[]; fieldGroups?: AnyGroup[] };

// Every exported platform object, keyed by machine name (object.name).
const objectsByName = new Map<string, AnyObject>();
for (const mod of [identity, metadata, system]) {
  for (const value of Object.values(mod)) {
    const obj = value as AnyObject;
    if (obj && typeof obj === 'object' && typeof obj.name === 'string' && obj.name.startsWith('sys_')) {
      objectsByName.set(obj.name, obj);
    }
  }
}

const flagEntries = Object.entries(PUBLIC_AUTH_FEATURES) as Array<
  [PublicAuthFeatureName, (typeof PUBLIC_AUTH_FEATURES)[PublicAuthFeatureName]]
>;

/**
 * Split `source` at the given depth-0 operator — outside parentheses, brackets
 * and string literals. One part means the operator does not occur there.
 */
function splitTopLevel(source: string, op: '&&' | '||' | '?'): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (depth === 0 && source.startsWith(op, i)) {
      parts.push(source.slice(start, i));
      start = i + op.length;
      i += op.length - 1;
    }
  }
  parts.push(source.slice(start));
  return parts.map((part) => part.trim());
}

/** Whether `source` is one parenthesised group from its first to its last character. */
function isWrappedInParens(source: string): boolean {
  if (!source.startsWith('(') || !source.endsWith(')')) return false;
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0 && i < source.length - 1) return false;
  }
  return true;
}

/**
 * The `&&` conjuncts of a CEL predicate, flattened through the parentheses
 * that only group conjuncts. A disjunction (`||`) or a conditional (`?:`) at
 * some level is one opaque conjunct there, so a gate under it is not a gate:
 * `a || gate` shows nothing, and neither does `!(gate)`.
 */
function conjuncts(source: string): string[] {
  let expr = source.trim();
  while (isWrappedInParens(expr)) expr = expr.slice(1, -1).trim();
  if (splitTopLevel(expr, '||').length > 1 || splitTopLevel(expr, '?').length > 1) return [expr];
  const parts = splitTopLevel(expr, '&&');
  return parts.length === 1 ? [expr] : parts.flatMap(conjuncts);
}

/**
 * Whether `gate` is one of `source`'s `&&` conjuncts — the whole predicate,
 * its final `&& gate`, or a conjunct inside a parenthesised group of
 * conjuncts, which is where a second flag's gate lands when an input is
 * gated on two flags (one through `requiresFeature`, which names one flag,
 * the other written in `visible`). Never a substring match.
 */
function carriesGateConjunct(source: string, gate: string): boolean {
  return conjuncts(source).some((conjunct) => conjunct === gate);
}

/**
 * Resolve `<object>.actions.<action>[.params.<name|field>]` to its `visible`,
 * or `<object>.fieldGroups.<key>` to that group's `visibleWhen`.
 */
function resolveGatedInput(path: string): { visibleSource: string | undefined } {
  const groupMatch = /^([a-z0-9_]+)\.fieldGroups\.([a-z0-9_]+)$/.exec(path);
  if (groupMatch) {
    const [, objectName, groupKey] = groupMatch;
    const object = objectsByName.get(objectName);
    expect(object, `object exists: ${path}`).toBeDefined();
    const group = (object!.fieldGroups ?? []).find((g) => g.key === groupKey);
    expect(group, `field group exists: ${path}`).toBeDefined();
    return { visibleSource: group!.visibleWhen?.source };
  }
  const match = /^([a-z0-9_]+)\.actions\.([a-z0-9_]+)(?:\.params\.([A-Za-z0-9_]+))?$/.exec(path);
  expect(match, `path grammar: ${path}`).not.toBeNull();
  const [, objectName, actionName, paramName] = match!;
  const object = objectsByName.get(objectName);
  expect(object, `object exists: ${path}`).toBeDefined();
  const action = (object!.actions ?? []).find((a) => a.name === actionName);
  expect(action, `action exists: ${path}`).toBeDefined();
  if (!paramName) return { visibleSource: action!.visible?.source };
  const param = (action!.params ?? []).find((p) => (p.name ?? p.field) === paramName);
  expect(param, `param exists: ${path}`).toBeDefined();
  return { visibleSource: param!.visible?.source };
}

/**
 * Inputs a `hide-when-on` flag SHOWS while it is on — the one polarity the
 * registry does not model. `PUBLIC_AUTH_FEATURES` books each flag's inputs
 * under ONE predicate (`featureGatePredicate`, `features.cloudManaged != true`
 * for this flag), and the forward rows hold every booked input to it, so an
 * input gated the other way cannot be booked there. These are: Setup → Users'
 * managed counterparts of `create_user` and the invitation mirrors, whose
 * doors (`admin/add-sso-user`, `admin/import-sso-users`) answer only on a
 * cloud-managed environment, and the managed lifecycle actions (#41302). Each must carry the flag's INVERSE as `&&`
 * conjuncts — `has(features.F)` (so a console holding no flag hides it rather
 * than faulting, and a faulting action predicate SHOWS) and
 * `features.F == true` — and its verdicts are pinned in
 * `identity/cloud-managed-visibility.test.ts`. Kept here, beside the reverse
 * walk that reads it, rather than as a registry member no runtime reads.
 */
const SHOWN_WHEN_ON: ReadonlyArray<[string, PublicAuthFeatureName]> = [
  ['sys_user.actions.add_sso_user', 'cloudManaged'],
  ['sys_user.actions.import_sso_users', 'cloudManaged'],
  ['sys_user.actions.remove_sso_user', 'cloudManaged'],
  // [#41302] the managed lifecycle actions, whose words name the hosting
  // organization; pinned in `identity/managed-user-lifecycle-visibility.test.ts`.
  ['sys_user.actions.deactivate_managed_user', 'cloudManaged'],
  ['sys_user.actions.reactivate_managed_user', 'cloudManaged'],
  ['sys_user.actions.resend_sso_invitation', 'cloudManaged'],
];

/**
 * Inputs that read a flag only to hide the ROWS their door refuses while it is
 * on, never the input as a whole — the other polarity the registry does not
 * model (its gates are whole-input conjuncts). These are: Set Password, whose
 * door refuses an IdP-provisioned user under SSO-only mode unless the caller
 * names themselves (#34225); and the plain Ban / Unban pair, which a
 * cloud-managed environment keeps only on an AI service account's row (#41302). Each must carry, as one `&&` conjunct, the
 * negation of a group that starts `has(features.F) && features.F == true`, so
 * a console holding no flag keeps the input offered (a faulting action
 * predicate SHOWS anyway), and the flag on hides only the rows the rest of the
 * group names. Its verdicts are pinned in
 * `identity/sso-only-set-password-visibility.test.ts`.
 */
const ROW_SCOPED_HIDES: ReadonlyArray<[string, PublicAuthFeatureName]> = [
  ['sys_user.actions.set_user_password', 'ssoEnforced'],
  // [#41302] the plain Ban / Unban pair: hidden on a person's row on a
  // cloud-managed environment (the managed pair replaces it there), Ban kept
  // on an AI service account's row; pinned in
  // `identity/managed-user-lifecycle-visibility.test.ts`.
  ['sys_user.actions.ban_user', 'cloudManaged'],
  ['sys_user.actions.unban_user', 'cloudManaged'],
];

describe('feature-gate completeness guard (#2874)', () => {
  it('sanity: the walker actually sees the platform objects', () => {
    for (const name of ['sys_user', 'sys_organization', 'sys_oauth_application', 'sys_two_factor']) {
      expect(objectsByName.has(name), name).toBe(true);
    }
  });

  describe('forward: every registered gated input carries the matching predicate', () => {
    const rows = flagEntries.flatMap(([flag, entry]) =>
      (entry.gatedInputs ?? []).map((path): [string, PublicAuthFeatureName] => [path, flag]),
    );

    it.each(rows)('%s is gated on %s', (path, flag) => {
      const gate = featureGatePredicate(flag);
      const { visibleSource } = resolveGatedInput(path);
      expect(visibleSource, `${path} has a visible predicate`).toBeDefined();
      expect(
        carriesGateConjunct(visibleSource!, gate),
        `${path}: "${visibleSource}" must carry "${gate}" as one of its && conjuncts`,
      ).toBe(true);
    });
  });

  // A notice (`ActionSchema.notices`) gates nothing, so a flag its condition
  // reads is booked in the flag's `noticePaths`, not `gatedInputs`. Both
  // directions, as for inputs: every booked path is a declared notice whose
  // condition reads the flag, and every `features.*` read in a notice
  // condition is booked.
  describe('notices: noticePaths and notice conditions agree', () => {
    const noticeSource = (path: string): string | undefined => {
      const match = /^([a-z0-9_]+)\.actions\.([a-z0-9_]+)\.notices\.([a-z0-9_]+)$/.exec(path);
      expect(match, `path grammar: ${path}`).not.toBeNull();
      const [, objectName, actionName, noticeName] = match!;
      const action = (objectsByName.get(objectName)?.actions ?? []).find((a) => a.name === actionName);
      expect(action, `action exists: ${path}`).toBeDefined();
      const notice = action!.notices?.[noticeName];
      expect(notice, `notice exists: ${path}`).toBeDefined();
      return typeof notice!.visible === 'object' ? notice!.visible.source : undefined;
    };
    const booked = flagEntries.flatMap(([flag, entry]) =>
      ((entry as { noticePaths?: readonly string[] }).noticePaths ?? []).map((path): [string, string] => [path, flag]),
    );
    const read: Array<[string, string]> = [];
    for (const [objectName, object] of objectsByName) {
      for (const action of object.actions ?? []) {
        for (const [noticeName, notice] of Object.entries(action.notices ?? {})) {
          const source = typeof notice.visible === 'object' ? notice.visible.source : undefined;
          // One row per (notice, flag): `has(features.x) && features.x != true` reads x twice.
          const flags = new Set([...(source ?? '').matchAll(/features\.([A-Za-z0-9_]+)/g)].map((m) => m[1]));
          for (const flag of flags) {
            read.push([`${objectName}.actions.${action.name}.notices.${noticeName}`, flag]);
          }
        }
      }
    }

    it('finds the booked notices and the notice reads (guards the walker itself)', () => {
      expect(booked.length).toBeGreaterThan(0);
      expect(read.length).toBeGreaterThan(0);
    });

    it.each(booked)('%s reads features.%s', (path, flag) => {
      const source = noticeSource(path);
      expect(source, `${path} has a visible condition`).toBeDefined();
      expect(source!, `${path}: "${source}" reads features.${flag}`).toMatch(new RegExp(`features\\.${flag}\\b`));
    });

    // "Reads the flag" would pass an inverted condition or a dropped `has()`:
    // the mail notice is drawn only while the host HAS the flag and it is not
    // true (absent flag: not drawn, and not a fail-closed fault either).
    it.each((PUBLIC_AUTH_FEATURES.emailDelivery as { noticePaths?: readonly string[] }).noticePaths ?? [])(
      '%s is drawn exactly while the received emailDelivery flag is not true',
      (path) => {
        expect(noticeSource(path)).toBe('has(features.emailDelivery) && features.emailDelivery != true');
      },
    );

    it.each(read)('%s reads registered flag %s and is booked in its noticePaths', (path, flag) => {
      const entry = (PUBLIC_AUTH_FEATURES as Record<string, { noticePaths?: readonly string[] }>)[flag];
      expect(entry, `features.${flag} is a registry flag`).toBeDefined();
      expect(entry.noticePaths ?? [], `${path} is booked in ${flag}.noticePaths`).toContain(path);
    });
  });

  describe('the conjunct matcher the forward rows use', () => {
    const gate = 'features.cloudManaged != true';
    it.each([
      [gate],
      [`(current_user.isPlatformAdmin == true) && ${gate}`],
      [`(current_user.isPlatformAdmin == true && ${gate}) && features.admin == true`],
      [`((${gate}) && ('org_owner' in current_user.positions || 'org_admin' in current_user.positions)) && features.organization != false`],
    ])('finds the gate in %s', (source) => {
      expect(carriesGateConjunct(source, gate)).toBe(true);
    });
    it.each([
      [`current_user.isPlatformAdmin == true || ${gate}`],
      [`a == 1 || b == 2 && ${gate}`],
      [`!(${gate})`],
      [`a == 1 ? ${gate} : true`],
      [`a == 1 && ${gate}x`],
      [`a == "x && ${gate}"`],
    ])('refuses %s', (source) => {
      expect(carriesGateConjunct(source, gate)).toBe(false);
    });
  });

  describe('reverse: every features.* gate in the objects is booked in the registry', () => {
    const inputsByFlag = new Map<string, Set<string>>(
      flagEntries.map(([flag, entry]) => [flag as string, new Set(entry.gatedInputs ?? [])]),
    );

    const referencedInputs: Array<[string, string]> = [];
    for (const [objectName, object] of objectsByName) {
      for (const action of object.actions ?? []) {
        const sites: Array<[string, string | undefined]> = [
          [`${objectName}.actions.${action.name}`, action.visible?.source],
          ...(action.params ?? []).map((p): [string, string | undefined] => [
            `${objectName}.actions.${action.name}.params.${p.name ?? p.field}`,
            p.visible?.source,
          ]),
        ];
        for (const [path, source] of sites) {
          for (const m of (source ?? '').matchAll(/features\.([A-Za-z0-9_]+)/g)) {
            referencedInputs.push([path, m[1]]);
          }
        }
      }
      for (const group of object.fieldGroups ?? []) {
        for (const m of (group.visibleWhen?.source ?? '').matchAll(/features\.([A-Za-z0-9_]+)/g)) {
          referencedInputs.push([`${objectName}.fieldGroups.${group.key}`, m[1]]);
        }
      }
    }

    it('finds the gated surface (guards the walker itself)', () => {
      // 44 booked inputs exist today (37 before the seven membership actions
      // were hidden while cloud-managed; 38 before #9968
      // retired sys_user.actions.set_user_role); if the walker ever goes
      // blind and finds none, the it.each below would vacuously pass — pin a
      // floor instead.
      expect(referencedInputs.length).toBeGreaterThanOrEqual(44);
    });

    it.each(referencedInputs)('%s references registered flag %s and is booked', (path, flag) => {
      const booked = inputsByFlag.get(flag);
      expect(booked, `features.${flag} is a registry flag`).toBeDefined();
      const shown = SHOWN_WHEN_ON.some(([p, f]) => p === path && f === flag);
      const rowScoped = ROW_SCOPED_HIDES.some(([p, f]) => p === path && f === flag);
      expect(
        booked!.has(path) || shown || rowScoped,
        `${path} is booked in ${flag}.gatedInputs (or in SHOWN_WHEN_ON / ROW_SCOPED_HIDES)`,
      ).toBe(true);
    });
  });

  describe('the inputs a hide-when-on flag shows while on (SHOWN_WHEN_ON)', () => {
    it.each(SHOWN_WHEN_ON)('%s carries the inverse of %s as && conjuncts', (path, flag) => {
      expect(PUBLIC_AUTH_FEATURES[flag].semantics, `${flag} is hide-when-on, or the input belongs in gatedInputs`).toBe('hide-when-on');
      const booked = (PUBLIC_AUTH_FEATURES[flag] as { gatedInputs?: readonly string[] }).gatedInputs ?? [];
      expect(booked, `${path} is not also booked the other way`).not.toContain(path);
      const { visibleSource } = resolveGatedInput(path);
      expect(visibleSource, `${path} has a visible predicate`).toBeDefined();
      for (const term of [`has(features.${flag})`, `features.${flag} == true`]) {
        expect(carriesGateConjunct(visibleSource!, term), `${path}: "${visibleSource}" must carry "${term}"`).toBe(true);
      }
    });
  });

  describe('the inputs a flag hides only on some rows (ROW_SCOPED_HIDES)', () => {
    it.each(ROW_SCOPED_HIDES)('%s carries a negated row group opened by %s', (path, flag) => {
      const booked = (PUBLIC_AUTH_FEATURES[flag] as { gatedInputs?: readonly string[] }).gatedInputs ?? [];
      expect(booked, `${path} is not also booked as a whole-input gate`).not.toContain(path);
      const { visibleSource } = resolveGatedInput(path);
      expect(visibleSource, `${path} has a visible predicate`).toBeDefined();
      const negated = conjuncts(visibleSource!).filter((c) => c.startsWith('!(') && isWrappedInParens(c.slice(1)));
      const opened = negated.some((c) => {
        const inner = conjuncts(c.slice(2, -1));
        return inner[0] === `has(features.${flag})` && inner[1] === `features.${flag} == true` && inner.length > 2;
      });
      expect(opened, `${path}: "${visibleSource}" must carry !(has(features.${flag}) && features.${flag} == true && <row terms>)`).toBe(true);
    });
  });
});
