/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40303 — a form with no label or title is named by the object it
 * creates records of, never by its first section's heading.
 */
import { describe, it, expect } from 'vitest';
import { publicFormShownName } from './publicFormDesign';

const untitled = {
  name: 'crm_lead.web_to_lead',
  object: 'crm_lead',
  sections: [{ name: 'about', label: 'About you', fields: [] }],
};
const objectLabelOf = (name: string) => (name === 'crm_lead' ? 'Lead' : undefined);

describe('publicFormShownName (objectstack#40303)', () => {
  it('names an untitled form by its object, not its first section', () => {
    expect(publicFormShownName(untitled, objectLabelOf)).toBe('Lead');
  });

  it('falls back to the name without the object prefix when the object has no label to give', () => {
    expect(publicFormShownName(untitled)).toBe('web_to_lead');
    expect(publicFormShownName(untitled, () => undefined)).toBe('web_to_lead');
  });

  it("keeps the author's label, then title, ahead of the object", () => {
    expect(publicFormShownName({ ...untitled, label: 'Contact us', title: 'Get in touch' }, objectLabelOf)).toBe('Contact us');
    expect(publicFormShownName({ ...untitled, title: 'Get in touch' }, objectLabelOf)).toBe('Get in touch');
  });
});
