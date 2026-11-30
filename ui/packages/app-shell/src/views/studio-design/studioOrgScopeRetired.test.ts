// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38150 — the one mapping of the retired package-less scope's
 * addresses: every `/studio/~org/…` lands on the Loose list of flows.
 *
 * Three shapes of old address are pinned here against the one function: the
 * scope's list, an item of it, and an address carrying other query keys. The
 * callers that read an address before a page mounts (`StudioDesignSurface`,
 * `studioPillarRedirect`, `areaLocationRedirect`, the console's routes) are
 * pinned in their own suites against the same target.
 *
 * The segment pins are against the package-id rules this app and the spec
 * enforce, read from their owners, so a widened alphabet that let a package id
 * equal the segment fails here: the redirect would then shadow a package.
 */

import { describe, expect, it } from 'vitest';
import { MANIFEST_ID_PATTERN } from '@objectstack/spec/kernel';
// `looseListPath`'s module reaches `celAuthoring`'s dynamic `@objectstack/lint` import; its
// first load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/lint';
import { looseListPath } from '../metadata-admin/LooseItemsBanner';
import { decodeListState } from '../metadata-admin/metadataListState';
import { isSpecPackageId, sanitizePackageId } from './packages-io';
import { areaLocationRedirect } from './metadataArea';
import { studioPillarRedirect } from './studioPillarRedirectModel';
import {
  RETIRED_ORG_SCOPE_KEPT_PARAMS,
  RETIRED_ORG_SCOPE_SEGMENT,
  isRetiredOrgScope,
  retiredOrgScopeTarget,
} from './studioOrgScopeRetired';

const LOOSE_FLOWS = '/studio/~all/metadata/flow?source=loose';

describe('the retired segment stays reserved: it can name no package', () => {
  it('is refused by the spec manifest-id rule and by the predicate this app judges ids by', () => {
    expect(RETIRED_ORG_SCOPE_SEGMENT).toBe('~org');
    expect(MANIFEST_ID_PATTERN.test(RETIRED_ORG_SCOPE_SEGMENT)).toBe(false);
    expect(isSpecPackageId(RETIRED_ORG_SCOPE_SEGMENT)).toBe(false);
    // Control: both accept a real reverse-domain id.
    expect(MANIFEST_ID_PATTERN.test('com.example.showcase')).toBe(true);
    expect(isSpecPackageId('com.example.showcase')).toBe(true);
  });

  it('cannot be typed into a package id: the sanitizer drops its first character', () => {
    expect(sanitizePackageId(RETIRED_ORG_SCOPE_SEGMENT)).toEqual({ value: 'org', stripped: true });
  });

  it('is told apart from a package segment', () => {
    expect(isRetiredOrgScope(RETIRED_ORG_SCOPE_SEGMENT)).toBe(true);
    expect(isRetiredOrgScope('com.example.showcase')).toBe(false);
    expect(isRetiredOrgScope('org')).toBe(false);
    expect(isRetiredOrgScope('~all')).toBe(false);
    expect(isRetiredOrgScope(undefined)).toBe(false);
    expect(isRetiredOrgScope(null)).toBe(false);
  });
});

describe('retiredOrgScopeTarget: where every address of the scope lands', () => {
  it('is the Loose list of flows, the address the Setup → Packages banner links to', () => {
    expect(retiredOrgScopeTarget()).toBe(LOOSE_FLOWS);
    expect(retiredOrgScopeTarget('')).toBe(LOOSE_FLOWS);
    // One address, two builders: the banner's link and this redirect cannot drift apart.
    expect(retiredOrgScopeTarget()).toBe(looseListPath('flow'));
  });

  it('is an address the list reads as its Loose source value', () => {
    const url = new URL(retiredOrgScopeTarget(), 'http://x');
    expect(url.pathname).toBe('/studio/~all/metadata/flow');
    expect(decodeListState(url.searchParams).source).toBe('loose');
  });

  it('drops the scope’s own source value: `source=runtime` does not survive', () => {
    expect(retiredOrgScopeTarget('?source=runtime')).toBe(LOOSE_FLOWS);
    expect(retiredOrgScopeTarget('source=runtime')).toBe(LOOSE_FLOWS);
  });

  it('keeps the list’s search and its sort, and nothing else', () => {
    expect(RETIRED_ORG_SCOPE_KEPT_PARAMS).toEqual(['q', 'sort']);
    const target = retiredOrgScopeTarget(
      '?source=runtime&q=digest&sort=label.desc&package=~org&scope=package&flow=nightly&surface=flow:nightly&changes=review&page=3',
    );
    const url = new URL(target, 'http://x');
    expect(url.pathname).toBe('/studio/~all/metadata/flow');
    expect([...url.searchParams.keys()].sort()).toEqual(['q', 'sort', 'source']);
    expect(url.searchParams.get('source')).toBe('loose');
    expect(url.searchParams.get('q')).toBe('digest');
    expect(url.searchParams.get('sort')).toBe('label.desc');
  });

  it('drops an empty search or sort instead of carrying an empty key', () => {
    expect(retiredOrgScopeTarget('?q=&sort=')).toBe(LOOSE_FLOWS);
  });
});

describe('the old addresses, read by the redirects that answer them', () => {
  /** A retired pillar address of the scope, as `studioPillarRedirect` reads it. */
  const pillar = (name: string | undefined, search = '') =>
    studioPillarRedirect(RETIRED_ORG_SCOPE_SEGMENT, name, search);

  it('the scope’s root, and its old Automations deep links, land on the Loose list', () => {
    expect(pillar(undefined)).toEqual({ kind: 'navigate', to: LOOSE_FLOWS });
    expect(pillar('automations')).toEqual({ kind: 'navigate', to: LOOSE_FLOWS });
    expect(pillar('automations', '?flow=nightly_digest')).toEqual({ kind: 'navigate', to: LOOSE_FLOWS });
    expect(pillar('automations', '?surface=flow:nightly_digest')).toEqual({ kind: 'navigate', to: LOOSE_FLOWS });
    // A pillar the scope never had (`/studio/~org/data` used to bounce to Automations).
    expect(pillar('data')).toEqual({ kind: 'navigate', to: LOOSE_FLOWS });
  });

  it('the scope’s leg of the area lands on the Loose list: its list, a flow, and a flow’s history', () => {
    const area = (rest: string, search = '') => areaLocationRedirect(RETIRED_ORG_SCOPE_SEGMENT, rest, search);
    expect(area('', '')).toBe(LOOSE_FLOWS);
    expect(area('flow', '?source=runtime')).toBe(LOOSE_FLOWS);
    // An item's address lands on the list, not on the item.
    expect(area('flow/nightly_digest', '?source=runtime')).toBe(LOOSE_FLOWS);
    expect(area('flow/nightly_digest/history', '')).toBe(LOOSE_FLOWS);
    // A type the scope never listed has no other place either.
    expect(area('object/account', '')).toBe(LOOSE_FLOWS);
    // The list's search survives the move.
    expect(area('flow', '?source=runtime&q=digest')).toBe('/studio/~all/metadata/flow?source=loose&q=digest');
  });

  it('a `?package=~org` link on another leg lands there too', () => {
    expect(areaLocationRedirect('~all', 'flow', '?package=~org')).toBe(LOOSE_FLOWS);
    expect(areaLocationRedirect('com.example.showcase', 'flow/nightly_digest', '?package=~org')).toBe(LOOSE_FLOWS);
    // Control: a `?package=` that names a real package is not this redirect.
    expect(areaLocationRedirect('~all', 'flow', '?package=com.example.showcase')).not.toBe(LOOSE_FLOWS);
  });
});
