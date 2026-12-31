// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { translateObject } from '../system/i18n-resolver';
import { OWNER_FIELD_DEF } from './injected-system-column-provenance';
import { ObjectSchema } from './object.zod';
import {
  isTransferEligible,
  resolveUserActionTransfer,
  transferIneligibilityReason,
} from './user-action-transfer';

/**
 * [ruling 7000907189 point 1] Which objects offer the Change Owner action:
 * structural eligibility (derived, never overridable), the object switch
 * `userActions.transfer` with its `sharingModel`-derived default, and the parse
 * refusal of a switch that opens the action on an ineligible object (ADR-0049).
 */

const TITLE = { title: { type: 'text', label: 'Title' } };
const MASTER = { parent: { type: 'master_detail', reference: 'deal', required: true } };
/** An ADR-0015 `external` object on a non-managed datasource: the remote database owns its storage. */
const EXTERNAL = { datasource: 'legacy_crm', external: { remoteName: 'customers' } };

function objectWith(extra: Record<string, unknown>, fields: Record<string, unknown> = TITLE) {
  return { name: 'deal_note', label: 'Probe', fields, ...extra };
}

function transferIssues(result: ReturnType<typeof ObjectSchema.safeParse>) {
  return result.success
    ? []
    : result.error.issues.filter((i) => i.path.join('.') === 'userActions.transfer');
}

describe('isTransferEligible — the structural test', () => {
  it('is eligible on an object whose ownership is user or omitted', () => {
    expect(isTransferEligible(objectWith({}))).toBe(true);
    expect(isTransferEligible(objectWith({ ownership: 'user' }))).toBe(true);
    expect(transferIneligibilityReason(objectWith({}))).toBeUndefined();
  });

  it.each(['business_unit', 'org', 'none'])('is never eligible under ownership: %s', (ownership) => {
    const def = objectWith({ ownership });
    expect(isTransferEligible(def)).toBe(false);
    expect(transferIneligibilityReason(def)).toContain(`ownership: '${ownership}'`);
  });

  it.each(['platform', 'config', 'system-data', 'engine-owned', 'append-only', 'synced', 'better-auth'])(
    'is never eligible on a managedBy: %s object',
    (managedBy) => {
      const def = objectWith({ managedBy });
      expect(isTransferEligible(def)).toBe(false);
      expect(transferIneligibilityReason(def)).toContain(`managedBy: '${managedBy}'`);
    },
  );

  it('is never eligible on a sys_* object', () => {
    const def = { ...objectWith({}), name: 'sys_custom_ledger' };
    expect(isTransferEligible(def)).toBe(false);
    expect(transferIneligibilityReason(def)).toContain("'sys_'");
  });

  it('is never eligible under systemFields: false', () => {
    expect(isTransferEligible(objectWith({ systemFields: false }))).toBe(false);
  });

  it('is not eligible when owner_id is declared readonly, and is when it is declared writable', () => {
    const pinned = objectWith({}, { ...TITLE, owner_id: { type: 'lookup', reference: 'sys_user', readonly: true } });
    expect(isTransferEligible(pinned)).toBe(false);
    expect(transferIneligibilityReason(pinned)).toContain('owner_id readonly');
    const writable = objectWith({}, { ...TITLE, owner_id: { type: 'lookup', reference: 'sys_user', readonly: false } });
    expect(isTransferEligible(writable)).toBe(true);
  });

  it('reads a readonly owner_id in the array fields shape too', () => {
    const pinned = {
      name: 'deal_note',
      label: 'Probe',
      fields: [{ name: 'title', type: 'text' }, { name: 'owner_id', type: 'lookup', reference: 'sys_user', readonly: true }],
    };
    expect(isTransferEligible(pinned)).toBe(false);
    expect(transferIneligibilityReason(pinned)).toContain('owner_id readonly');
    const writable = { ...pinned, fields: [{ name: 'owner_id', type: 'lookup', reference: 'sys_user', readonly: false }] };
    expect(isTransferEligible(writable)).toBe(true);
  });

  it('is not eligible on an external object whose owner is unprovable, and is once the owner is declared or mapped', () => {
    const unmapped = objectWith(EXTERNAL);
    expect(isTransferEligible(unmapped)).toBe(false);
    expect(transferIneligibilityReason(unmapped)).toContain('external object');
    expect(transferIneligibilityReason(unmapped)).toContain('external.columnMap');
    const mapped = objectWith({ ...EXTERNAL, external: { remoteName: 'customers', columnMap: { account_owner: 'owner_id' } } });
    expect(isTransferEligible(mapped)).toBe(true);
    const declared = objectWith(EXTERNAL, { ...TITLE, owner_id: { type: 'lookup', reference: 'sys_user' } });
    expect(isTransferEligible(declared)).toBe(true);
    // The structural arms still answer first: an external object with no owner tier
    // is refused for that, not for an unprovable anchor.
    expect(transferIneligibilityReason(objectWith({ ...EXTERNAL, ownership: 'none' }))).toContain("ownership: 'none'");
  });

  it('answers the same for an external object served in another language, whose injected owner_id carries translated words', () => {
    // What `/meta` serves: the injected column on the document, its words translated.
    const served = (locale: string, extra: Record<string, unknown> = {}, owner: Record<string, unknown> = OWNER_FIELD_DEF) =>
      translateObject(objectWith({ ...EXTERNAL, ...extra }, { ...TITLE, owner_id: { ...owner } }) as never, undefined, { locale });
    const ownerOf = (doc: unknown) => (doc as { fields: Record<string, Record<string, unknown>> }).fields.owner_id;
    expect(isTransferEligible(served('en'))).toBe(false);
    for (const locale of ['zh-CN', 'ja-JP', 'es-ES']) {
      const doc = served(locale);
      expect(ownerOf(doc).label, locale).not.toBe(OWNER_FIELD_DEF.label);
      expect(isTransferEligible(doc), locale).toBe(false);
      expect(transferIneligibilityReason(doc), locale).toContain('external object');
    }
    const arrayShape = objectWith(EXTERNAL, [{ name: 'owner_id', ...ownerOf(served('zh-CN')) }] as never);
    expect(isTransferEligible(arrayShape)).toBe(false);

    // A mapped remote owner column, the author's own owner_id, and an object the platform stores still offer it.
    expect(isTransferEligible(served('zh-CN', { external: { remoteName: 'customers', columnMap: { account_owner: 'owner_id' } } }))).toBe(true);
    expect(isTransferEligible(served('zh-CN', {}, { type: 'lookup', reference: 'sys_user', label: 'Owner' }))).toBe(true);
    expect(isTransferEligible(served('zh-CN', { external: undefined, datasource: undefined }))).toBe(true);
  });

  it('leaves an owner_id the author copied from the platform, words changed, to the author once parsed', () => {
    const copied = objectWith(
      { ...EXTERNAL, userActions: { transfer: true } },
      { ...TITLE, owner_id: { ...OWNER_FIELD_DEF, label: 'Sales Rep', description: 'Who sells to this customer.' } },
    );
    const parsed = ObjectSchema.safeParse(copied);
    expect(transferIssues(parsed)).toEqual([]);
    expect(resolveUserActionTransfer(parsed.data)).toEqual({ enabled: true });
  });

  it('carries each arm\'s own prescription in its reason', () => {
    const pinned = objectWith({}, { ...TITLE, owner_id: { type: 'lookup', reference: 'sys_user', readonly: true } });
    expect(transferIneligibilityReason(pinned)).toContain('drop readonly from owner_id');
    expect(transferIneligibilityReason(objectWith({ ownership: 'none' }))).toContain("set ownership to 'user'");
    expect(transferIneligibilityReason(objectWith(EXTERNAL))).toContain('declare owner_id or map');
    expect(transferIneligibilityReason(objectWith({ managedBy: 'config' }))).not.toContain('to offer it');
  });

  it('answers the same for a parsed schema as for the bare record', () => {
    const parsed = ObjectSchema.parse(objectWith({ ownership: 'none' }));
    expect(isTransferEligible(parsed)).toBe(false);
    expect(isTransferEligible(ObjectSchema.parse(objectWith({})))).toBe(true);
  });

  it('answers false for input that is not an object definition', () => {
    expect(isTransferEligible(null)).toBe(false);
    expect(isTransferEligible('deal')).toBe(false);
  });
});

describe('resolveUserActionTransfer — the switch and its derived default', () => {
  it.each([
    ['private', true],
    ['public_read', true],
    ['public_read_write', true],
    ['controlled_by_parent', false],
  ])('defaults to %s → %s when the switch is omitted', (sharingModel, enabled) => {
    expect(resolveUserActionTransfer(objectWith({ sharingModel }))).toEqual({ enabled });
  });

  it('defaults to on when sharingModel is omitted (a custom object resolves to private)', () => {
    expect(resolveUserActionTransfer(objectWith({}))).toEqual({ enabled: true });
  });

  it('turns the action on for a controlled_by_parent detail that opts in', () => {
    const def = objectWith({ sharingModel: 'controlled_by_parent', userActions: { transfer: true } }, MASTER);
    expect(resolveUserActionTransfer(def)).toEqual({ enabled: true });
    expect(resolveUserActionTransfer({ ...def, userActions: { transfer: { enabled: true } } })).toEqual({ enabled: true });
  });

  it('turns the action off for a private object that opts out', () => {
    expect(resolveUserActionTransfer(objectWith({ sharingModel: 'private', userActions: { transfer: false } })))
      .toEqual({ enabled: false });
    expect(resolveUserActionTransfer(objectWith({ userActions: { transfer: { enabled: false } } })))
      .toEqual({ enabled: false });
  });

  it('carries the predicates of the object form, and a predicate-only form keeps the default', () => {
    const def = objectWith({ userActions: { transfer: { visibleWhen: "record.status != 'converted'" } } });
    expect(resolveUserActionTransfer(def)).toEqual({
      enabled: true,
      predicates: { visibleWhen: "record.status != 'converted'" },
    });
    const detail = objectWith(
      { sharingModel: 'controlled_by_parent', userActions: { transfer: { disabledWhen: 'record.locked' } } },
      MASTER,
    );
    expect(resolveUserActionTransfer(detail)).toEqual({ enabled: false, predicates: { disabledWhen: 'record.locked' } });
  });

  it('keeps an ineligible object off whatever the switch says (a document that skipped the parse)', () => {
    expect(resolveUserActionTransfer({ name: 'stock_item', ownership: 'none', userActions: { transfer: true } }))
      .toEqual({ enabled: false });
    expect(resolveUserActionTransfer({
      name: 'stock_item',
      managedBy: 'config',
      userActions: { transfer: { enabled: true, visibleWhen: 'true' } },
    })).toEqual({ enabled: false });
  });

  it('reads the parsed schema the same way', () => {
    const parsed = ObjectSchema.parse(objectWith({ sharingModel: 'controlled_by_parent' }, MASTER));
    expect(resolveUserActionTransfer(parsed)).toEqual({ enabled: false });
  });
});

describe('ObjectSchema — userActions.transfer at parse', () => {
  it('accepts the switch both ways, and the object form, on an eligible object', () => {
    for (const transfer of [true, false, { enabled: true, visibleWhen: 'record.amount > 0' }, { disabledWhen: 'record.locked' }]) {
      const result = ObjectSchema.safeParse(objectWith({ userActions: { transfer } }));
      expect(result.success, JSON.stringify(transfer)).toBe(true);
    }
  });

  it('accepts transfer: true on a controlled_by_parent detail (an author opting a real owner in)', () => {
    const result = ObjectSchema.safeParse(
      objectWith({ sharingModel: 'controlled_by_parent', userActions: { transfer: true } }, MASTER),
    );
    expect(result.success).toBe(true);
  });

  it.each([
    ['ownership: none', { ownership: 'none' }, "ownership: 'none'"],
    ['ownership: business_unit', { ownership: 'business_unit' }, "ownership: 'business_unit'"],
    ['managedBy: config', { managedBy: 'config' }, "managedBy: 'config'"],
  ])('refuses transfer: true on an %s object, at userActions.transfer, naming the structural reason', (_label, extra, reason) => {
    for (const transfer of [true, { enabled: true }]) {
      const issues = transferIssues(ObjectSchema.safeParse(objectWith({ ...extra, userActions: { transfer } })));
      expect(issues).toHaveLength(1);
      expect(issues[0]!.code).toBe('custom');
      expect(issues[0]!.message).toContain(reason);
    }
  });

  it('refuses transfer: true on a sys_* object and where owner_id is declared readonly', () => {
    const sys = ObjectSchema.safeParse({ ...objectWith({ userActions: { transfer: true } }), name: 'sys_custom_ledger' });
    expect(transferIssues(sys)).toHaveLength(1);
    const pinned = ObjectSchema.safeParse(objectWith(
      { userActions: { transfer: true } },
      { ...TITLE, owner_id: { type: 'lookup', reference: 'sys_user', readonly: true } },
    ));
    expect(transferIssues(pinned)).toHaveLength(1);
    expect(transferIssues(pinned)[0]!.message).toContain('owner_id readonly');
    expect(transferIssues(pinned)[0]!.message).toContain('drop readonly from owner_id');
  });

  it('refuses transfer: true on an external object with no provable owner, and accepts it once mapped', () => {
    for (const transfer of [true, { enabled: true }]) {
      const issues = transferIssues(ObjectSchema.safeParse(objectWith({ ...EXTERNAL, userActions: { transfer } })));
      expect(issues).toHaveLength(1);
      expect(issues[0]!.code).toBe('custom');
      expect(issues[0]!.message).toContain('no owner is provable');
    }
    const mapped = ObjectSchema.safeParse(objectWith({
      ...EXTERNAL,
      external: { remoteName: 'customers', columnMap: { account_owner: 'owner_id' } },
      userActions: { transfer: true },
    }));
    expect(mapped.success, mapped.success ? '' : JSON.stringify(mapped.error.issues)).toBe(true);
  });

  it('accepts closing the switch, or a predicate-only form, on an ineligible object', () => {
    for (const transfer of [false, { enabled: false }, { visibleWhen: 'record.amount > 0' }]) {
      const result = ObjectSchema.safeParse(objectWith({ ownership: 'none', userActions: { transfer } }));
      expect(result.success, JSON.stringify(transfer)).toBe(true);
    }
  });

  it('refuses the near-miss spelling changeOwner with a pointer to transfer', () => {
    const result = ObjectSchema.safeParse(objectWith({ userActions: { changeOwner: true } }));
    expect(result.success).toBe(false);
    const messages = result.success ? [] : result.error.issues.map((i) => i.message).join('\n');
    expect(messages).toContain('transfer');
  });
});
