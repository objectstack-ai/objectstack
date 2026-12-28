// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44083 — the company column is no field a person fills in, so a
 * second company does not move an object from the side panel to a full page.
 */
import { afterEach, expect, it } from 'vitest';
import { injectedSystemColumnDefs } from '@objectstack/spec/data';
import { applyOwningCompanyOffer, setSeveralCompanies } from '@object-ui/core';
import {
  countAuthorableFields,
  deriveOverlaySize,
  deriveRecordFlowSurface,
  deriveRecordSurface,
  RECORD_SURFACE_PAGE_THRESHOLD,
} from '../recordSurface';

/** An object whose own count is one under the threshold with one company. */
function served(): any {
  const def: any = { name: 'deal', fields: structuredClone(injectedSystemColumnDefs({ name: 'deal', fields: {} })) };
  for (let i = 0; countAuthorableFields(def) < RECORD_SURFACE_PAGE_THRESHOLD - 1; i++) def.fields[`f${i}`] = { type: 'text' };
  return applyOwningCompanyOffer(def);
}
const answers = (def: any) => ({
  count: countAuthorableFields(def),
  surface: deriveRecordSurface(def),
  view: deriveRecordFlowSurface(def, 'view'),
  create: deriveRecordFlowSurface(def, 'create'),
  phone: deriveRecordSurface(def, { viewport: 'mobile' }),
  size: deriveOverlaySize(def),
});

afterEach(() => setSeveralCompanies(undefined));

it('[objectstack#44083] a second company changes no surface and no count', () => {
  const one = answers(served());
  expect(one).toMatchObject({ count: RECORD_SURFACE_PAGE_THRESHOLD - 1, surface: 'drawer', phone: 'page' });
  setSeveralCompanies(true);
  const def = served();
  expect(def.fields.owning_company_id.hidden).toBe(false);
  expect(answers(def)).toEqual(one);
});
