/**
 * objectstack#44399 — in a right-to-left page an arrow points the way the
 * person moves.
 *
 * One rule in the shared stylesheets turns the chevrons and arrows, so no call
 * site has to. happy-dom does not resolve `:dir()`, so this holds what the rule
 * rests on: both sheets carry the same one, it stays in the base layer (an
 * icon's own `rotate-90` must win), and no icon is mirrored on top of it. The
 * drawn result was read in a real browser and is on the pull request.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const UI = path.resolve(import.meta.dirname, '../../../..');
const SHEETS = ['packages/app-shell/src/styles.css', 'packages/components/src/index.css'];

/** The one `@layer base` block of a sheet that names a chevron. */
const ruleOf = (file: string) =>
  /@layer base \{\n {2}:where\(:dir\(rtl\)\)[\s\S]*?\n\}/.exec(readFileSync(path.join(UI, file), 'utf-8'))?.[0];

const shipped = (dir: string): string[] =>
  readdirSync(path.join(UI, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return /^(node_modules|dist|__tests__)$/.test(entry.name) ? [] : shipped(file);
    return /\.tsx$/.test(entry.name) && !/\.(test|stories)\./.test(entry.name) ? [file] : [];
  });

describe('the arrows of a right-to-left page (objectstack#44399)', () => {
  it('both sheets turn the same icons, in the base layer', () => {
    const [shell, components] = SHEETS.map(ruleOf);
    expect(shell).toBeDefined();
    expect(components).toBe(shell);
    expect(shell?.match(/\.lucide-[a-z-]+/g)).toEqual([
      '.lucide-chevron-left',
      '.lucide-chevron-right',
      '.lucide-chevrons-left',
      '.lucide-chevrons-right',
      '.lucide-arrow-left',
      '.lucide-arrow-right',
    ]);
    expect(shell).toContain('rotate: 180deg;');
  });

  it('no arrow is mirrored as well: that would turn it back', () => {
    const packages = readdirSync(path.join(UI, 'packages')).map((name) => `packages/${name}`);
    const mirrored = [...packages, 'apps/console']
      .flatMap((dir) => {
        try {
          return shipped(`${dir}/src`);
        } catch {
          return []; // A package without a source folder.
        }
      })
      .filter((file) => /<(?:Chevrons?|Arrow)(?:Left|Right)(?:Icon)?\b[^>]*scale-x/.test(readFileSync(path.join(UI, file), 'utf-8')));
    expect(mirrored).toEqual([]);
  });

  // objectstack#44676 — an arrow written as text is out of the rule's reach: the element
  // that holds it turns it. In a line of text that element is a box of its own, because
  // a browser does not transform an inline one.
  it.each([
    ['apps/console/src/pages/DocPage.tsx', 2],
    ['packages/app-shell/src/console/marketplace/UpdateAvailableBadge.tsx', 1],
    ['packages/app-shell/src/views/metadata-admin/DraftReviewPanel.tsx', 1],
    ['packages/app-shell/src/views/metadata-admin/external/SchemaBrowser.tsx', 1],
    ['packages/app-shell/src/views/metadata-admin/previews/FieldStub.tsx', 1],
    ['packages/app-shell/src/views/studio-design/TransitionsField.tsx', 1],
    ['packages/auth/src/ForgotPasswordForm.tsx', 2],
    ['packages/plugin-chatbot/src/chat/toolDetail.tsx', 2],
    ['packages/plugin-list/src/ListViewCompact.tsx', 1],
    ['packages/plugin-timeline/src/renderer.tsx', 1],
  ])('%s: %i text arrows turn', (file, count) => {
    const src = readFileSync(path.join(UI, file), 'utf-8');
    expect(src.match(/rtl:-scale-x-100">[→←]</g)).toHaveLength(count);
    expect(src).not.toMatch(/>\s*(?:\{' '\})?[→←] \{|\} [→←]</);
  });
});
