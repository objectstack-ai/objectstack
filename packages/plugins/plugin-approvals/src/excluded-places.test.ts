// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46497] The count of a step that `excludeUsersInFields` took somebody off
 * (`approval-service/excluded-places.ts`): what it goes on asking, which places
 * are open, and who fills them. The doors that use it are pinned on a real
 * engine in `exclude-users-in-fields.integration.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { handedOnSnapshot, type SlotSnapshot } from './approval-service/approver-groups.js';
import { approvalsAskedAfter, fillPlaces, groupNeeds, openPlacesOf, quorumNeed } from './approval-service/excluded-places.js';

const TWO_IN_ONE = { u_eng: ['engineering'], u_eng2: ['engineering'], u_bob: ['finance'] };

describe('approvalsAskedAfter: counted with the people who are taken off', () => {
  it.each([
    ['quorum, a number', { behavior: 'quorum', minApprovals: 2 }, { total: 2 }],
    ['quorum, more than there are places', { behavior: 'quorum', minApprovals: 9 }, { total: 3 }],
    ['quorum, no number: everyone who may approve', { behavior: 'quorum' }, undefined],
    ['unanimous', { behavior: 'unanimous' }, undefined],
    ['first_response', { behavior: 'first_response' }, undefined],
    ['per_group, only the group they were in', { behavior: 'per_group' }, { groups: { engineering: 1 } }],
    ['per_group, a number', { behavior: 'per_group', minApprovals: 2 }, { groups: { engineering: 2 } }],
    ['per_group, more than the group has', { behavior: 'per_group', minApprovals: 5 }, { groups: { engineering: 2 } }],
  ])('%s', (_name, step, asked) => {
    expect(approvalsAskedAfter(step, TWO_IN_ONE, ['u_eng'])).toEqual(asked);
  });

  it('keeps every group of a slate that is replaced as a whole', () => {
    expect(approvalsAskedAfter({ behavior: 'per_group' }, TWO_IN_ONE, ['u_eng'], { everyGroup: true }))
      .toEqual({ groups: { engineering: 1, finance: 1 } });
  });

  it('never lowers what the request asks already, and keeps it where nobody is taken off', () => {
    const kept = { groups: { engineering: 2 } };
    expect(approvalsAskedAfter({ behavior: 'per_group' }, TWO_IN_ONE, ['u_eng'], { kept })).toEqual(kept);
    expect(approvalsAskedAfter({ behavior: 'per_group' }, TWO_IN_ONE, ['u_nobody'], { kept })).toBe(kept);
    expect(approvalsAskedAfter({ behavior: 'quorum', minApprovals: 1 }, TWO_IN_ONE, ['u_eng'], { kept: { total: 2 } })).toEqual({ total: 2 });
  });
});

describe('openPlacesOf and fillPlaces', () => {
  it('a request that keeps no number has no open place', () => {
    expect(openPlacesOf({ __approverGroups: {} })).toBeUndefined();
  });

  it('counts people, not slots: one person in two slots leaves a place open', () => {
    const snapshot: SlotSnapshot = {
      __approverGroups: { u_a: ['#0'], 'u_b#1': ['#1'] }, __handedSlots: { 'u_b#1': 'u_a' }, __approvalsAsked: { total: 2 },
    };
    expect(openPlacesOf(snapshot)).toEqual({ total: true, groups: [] });
  });

  it('a group held only by an address that names nobody is open', () => {
    expect(openPlacesOf({ __approverGroups: { 'position:legal': ['legal'] }, __approvalsAsked: { groups: { legal: 1 } } }))
      .toEqual({ total: false, groups: ['legal'] });
  });

  it('a stand-in takes the open groups beside the ones they have, and nothing is lowered', () => {
    const snapshot: SlotSnapshot = { __approverGroups: { u_bob: ['finance'] }, __approvalsAsked: { groups: { engineering: 1 } } };
    expect(groupNeeds({ behavior: 'per_group', ...snapshot }, snapshot.__approverGroups!)).toEqual({ engineering: 1, finance: 1 });
    fillPlaces(snapshot, openPlacesOf(snapshot)!, ['u_bob', 'u_carol']);
    expect(snapshot.__approverGroups).toEqual({ u_bob: ['finance', 'engineering'], u_carol: ['engineering'] });
    expect(openPlacesOf(snapshot)).toBeUndefined();
  });

  it('asks what the request keeps, and what the step says where it keeps nothing', () => {
    expect(quorumNeed({ minApprovals: 2, __approvalsAsked: { total: 2 } }, 1)).toBe(2);
    expect(quorumNeed({ minApprovals: 2 }, 1)).toBe(1);
    expect(quorumNeed({}, 3)).toBe(3);
  });
});

describe('a hand-on and the open places', () => {
  const stored = JSON.stringify({ __approverGroups: { u_bob: ['finance'] }, __approvalsAsked: { groups: { engineering: 1 } } });
  const groupsAfter = (options: { withOpenPlaces?: boolean }) =>
    JSON.parse(handedOnSnapshot(stored, ['u_bob'], ['u_carol'], options).node_config_json!).__approverGroups;

  it('of the whole request hands them on', () => {
    expect(groupsAfter({ withOpenPlaces: true })).toEqual({ u_carol: ['finance', 'engineering'] });
  });

  it('to several people, some left off: counted with them, whatever the step asked before', () => {
    const handOn = (step: object, leftOff: string[]) => JSON.parse(handedOnSnapshot(
      JSON.stringify({ ...step, __approverGroups: { u_bob: ['#0'] } }), ['u_bob'], ['u_alice'], { withOpenPlaces: true, leftOff },
    ).node_config_json!);
    expect(handOn({ behavior: 'quorum', minApprovals: 2 }, ['u_eng']).__approvalsAsked).toEqual({ total: 2 });
    expect(handOn({ behavior: 'per_group', minApprovals: 2 }, ['u_eng']).__approvalsAsked).toEqual({ groups: { '#0': 2 } });
    expect(handOn({ behavior: 'quorum', minApprovals: 2 }, [])).not.toHaveProperty('__approvalsAsked');
    expect(handOn({ behavior: 'unanimous' }, ['u_eng'])).not.toHaveProperty('__approvalsAsked');
  });

  it('of one slot does not', () => {
    expect(groupsAfter({})).toEqual({ u_carol: ['finance'] });
  });
});
