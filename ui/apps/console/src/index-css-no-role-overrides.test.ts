/**
 * The console's stylesheet carries no overrides of the component library
 * (objectstack-ai/objectstack#40006).
 *
 * It used to hold an "iOS theme layer": tokens that had become the product's
 * baseline, beside patches keyed on roles, on Radix's popper wrapper and on
 * Tailwind class lists, forced with `!important`, outside the library. A
 * surface that rendered the library without this sheet looked different, and
 * each patch broke silently when the markup or the classes it matched moved
 * (#35411, #35986 and #40001 were all that class). The tokens now live in the
 * library's own sheet and in this sheet's base token block; the patches are
 * the components' own classes. This test keeps the class from coming back: a
 * look that a component should have goes into the component.
 *
 * Comments are taken out first, so prose that names a selector is not read as
 * a rule.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { stripComments } from '../../../scripts/js-comment-mask.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RULES = stripComments(fs.readFileSync(path.resolve(HERE, 'index.css'), 'utf8'));

describe('apps/console/src/index.css overrides no component (#40006)', () => {
  it('has no !important', () => {
    expect(RULES.match(/!important/g) ?? []).toEqual([]);
  });

  it('has no selector keyed on a role', () => {
    expect(RULES.match(/\[role\s*=[^\]]*\]/g) ?? []).toEqual([]);
  });

  it('has no selector keyed on a Radix attribute', () => {
    expect(RULES.match(/\[data-radix-[^\]]*\]/g) ?? []).toEqual([]);
  });

  it('is not vacuous: the reader sees the rules the sheet does carry', () => {
    // The nav rule above the old theme layer is the console's own, keyed on
    // the sidebar's data attribute; the reader must see it, or the three
    // absences above would pass on an empty string.
    expect(RULES).toContain('[data-sidebar="menu-button"][data-active="true"]');
    expect(RULES).toContain('@layer base');
  });
});
