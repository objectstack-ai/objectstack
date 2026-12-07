// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39536 (ruling 7406020670, term 3) — the write behind the picklist
 * page's 「添加选项」: the request it sends, and what it does with a refusal.
 *
 * The doors are fakes recording each call; the shapes they answer are the
 * `/meta` doors' (a save receipt carrying `version`, a refusal carrying
 * `status` and `code`).
 */

import { describe, expect, it, vi } from 'vitest';
import {
  PICKLIST_EXTENSION_TYPE,
  addOptionInputProblem,
  addPicklistExtensionOption,
  storedExtensionOf,
  type PicklistOptionDoors,
} from './picklistOptionSave';

const BASE = 'com.acme.crm';
const PAIR = 'com.acme.crm.custom';
const LIST = 'crm_lead_source';
const TEXTS = { notWritable: 'NOT-WRITABLE', pendingDraft: 'PENDING-DRAFT' };

function refusal(status: number, code: string, message: string) {
  return Object.assign(new Error(message), { status, code });
}

function rig(over: Partial<PicklistOptionDoors['client']> = {}, writable = true) {
  const client = {
    get: vi.fn(async () => null as unknown),
    save: vi.fn(async () => ({ success: true, version: 'd1' }) as unknown),
    publish: vi.fn(async () => ({ success: true }) as unknown),
    reset: vi.fn(async () => ({ success: true }) as unknown),
    ...over,
  };
  const ensureCustomization = vi.fn(async () => ({ packageId: PAIR, writable }));
  return { doors: { ensureCustomization, client }, client, ensureCustomization };
}

const add = (doors: PicklistOptionDoors, value = 'trade_show__c') =>
  addPicklistExtensionOption({ picklist: LIST, basePackageId: BASE, option: { label: ' Trade show ', value } }, TEXTS, doors);

describe('[#39536] the 「添加选项」 write', () => {
  it('drafts the pair\'s item of the list with the first-write pin, then publishes it pinned to that draft', async () => {
    const { doors, client, ensureCustomization } = rig();
    const added = await add(doors);

    expect(ensureCustomization).toHaveBeenCalledWith(BASE);
    expect(client.get).toHaveBeenCalledWith(PICKLIST_EXTENSION_TYPE, LIST, { packageId: PAIR });
    expect(client.save).toHaveBeenCalledTimes(1);
    expect(client.save).toHaveBeenCalledWith(
      PICKLIST_EXTENSION_TYPE,
      LIST,
      { extend: LIST, options: [{ label: 'Trade show', value: 'trade_show__c' }] },
      { mode: 'draft', packageId: PAIR, ifNoneMatch: '*' },
    );
    expect(client.publish).toHaveBeenCalledWith(PICKLIST_EXTENSION_TYPE, LIST, { packageId: PAIR, draftVersion: 'd1' });
    expect(client.reset).not.toHaveBeenCalled();
    expect(added).toEqual({ packageId: PAIR, extension: { extend: LIST, options: [{ label: 'Trade show', value: 'trade_show__c' }] } });
  });

  it('keeps the values the pair already added: a re-publish replaces the package\'s whole contribution', async () => {
    const { doors, client } = rig({
      get: vi.fn(async () => ({
        extend: LIST,
        options: [{ label: 'Webinar', value: 'webinar__c', color: '#00f' }],
        _packageId: PAIR,
        _provenance: 'package',
      })),
    });
    await add(doors);
    expect(vi.mocked(client.save).mock.calls[0][2]).toEqual({
      extend: LIST,
      options: [
        { label: 'Webinar', value: 'webinar__c', color: '#00f' },
        { label: 'Trade show', value: 'trade_show__c' },
      ],
    });
  });

  it('a publish the server refuses discards the draft it wrote and rejects with the server\'s refusal, as sent', async () => {
    const served = refusal(400, 'VALIDATION_ERROR', "Picklist extension 'crm_lead_source': the value is already offered");
    const { doors, client } = rig({ publish: vi.fn(async () => { throw served; }) });
    await expect(add(doors)).rejects.toBe(served);
    expect(client.reset).toHaveBeenCalledWith(PICKLIST_EXTENSION_TYPE, LIST, { state: 'draft', packageId: PAIR, ifMatch: 'd1' });
  });

  it('a save the server refuses rejects with its refusal, as sent, and publishes nothing', async () => {
    const served = refusal(400, 'VALIDATION_ERROR', 'every value a picklist_extension item adds ends in `__c`');
    const { doors, client } = rig({ save: vi.fn(async () => { throw served; }) });
    await expect(add(doors, 'trade_show')).rejects.toBe(served);
    expect(client.publish).not.toHaveBeenCalled();
  });

  it('a draft somebody left pending is refused, never overwritten or published', async () => {
    const { doors, client } = rig({
      save: vi.fn(async () => { throw refusal(409, 'METADATA_CONFLICT', 'a draft exists'); }),
    });
    await expect(add(doors)).rejects.toThrow('PENDING-DRAFT');
    expect(client.publish).not.toHaveBeenCalled();
  });

  it('a pair the ensure door answers read-only is refused before anything is written', async () => {
    const { doors, client } = rig({}, false);
    await expect(add(doors)).rejects.toThrow('NOT-WRITABLE');
    expect(client.save).not.toHaveBeenCalled();
  });
});

describe('[#39536] the form\'s own question, asked before any request', () => {
  it.each([
    [{ label: '', value: 'x__c' }, 'labelRequired'],
    [{ label: 'X', value: '  ' }, 'valueRequired'],
    [{ label: 'X', value: 'trade_show' }, 'valueSuffix'],
    [{ label: 'X', value: '__c' }, 'valueSuffix'],
    [{ label: '展会', value: 'trade_show__c' }, null],
  ] as const)('%j → %s', (option, problem) => {
    expect(addOptionInputProblem(option)).toBe(problem);
  });

  it('a stored read of another list is not this list\'s extension', () => {
    expect(storedExtensionOf({ extend: 'other_list', options: [] }, LIST)).toBeNull();
    expect(storedExtensionOf(null, LIST)).toBeNull();
  });
});
