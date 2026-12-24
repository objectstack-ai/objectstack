/**
 * Class 10 of `check:i18n-keys`: a text written straight into a component
 * (objectstack#44834). The rule and its baseline are in
 * `scripts/i18n-hard-coded-text.mjs`.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as gate from '../i18n-hard-coded-text.mjs';

interface Finding {
  file: string;
  line: number;
  column: number;
  detail: string;
  place: string;
}
type Baseline = Record<string, Record<string, number>>;

const root = mkdtempSync(join(tmpdir(), 'hard-coded-text-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function scan(code: string, file = 'packages/plugin-map/src/Map.tsx'): Finding[] {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, code);
  return gate.analyzeHardCodedText(root, [path]);
}
const texts = (code: string) => scan(code).map((finding) => finding.detail);
const apply = (
  findings: Finding[],
  baseline: Baseline,
  lends?: (file: string) => boolean,
): { unexpected: (Finding & { copies: number; recorded: number })[]; gone: number; carried: number; next: Baseline } =>
  gate.applyHardCodedBaseline(findings, baseline, lends);

describe('what is a hard-coded text', () => {
  it('names the file, the line and the place', () => {
    expect(scan('const M = () => (\n  <Input placeholder="Search things" />\n);')).toMatchObject([
      { file: 'packages/plugin-map/src/Map.tsx', line: 2, detail: 'Search things', place: 'placeholder=' },
    ]);
  });

  it('names the line the words are on, not the line of the tag', () => {
    expect(scan('const M = () => (\n  <p>\n    No results\n    found\n  </p>\n);')).toMatchObject([
      { line: 3, column: 5, detail: 'No results found' },
    ]);
  });

  it.each([
    ['JSX text', '<p>No results found</p>', ['No results found']],
    ['one capitalised word', '<b>Settings</b>', ['Settings']],
    ['a string child', '<b>{"Close panel"}</b>', ['Close panel']],
    ['both arms of a condition', '<b>{busy ? "Saving…" : "Save changes"}</b>', ['Saving…', 'Save changes']],
    ['the fallback behind ??', '<X title={title ?? "Untitled view"} />', ['Untitled view']],
    ['a template with a hole', '<X aria-label={`Remove ${name}`} />', ['Remove ${}']],
    ['a toast and its description', 'toast.error("Delete failed", { description: "Try again later" })', ['Delete failed', 'Try again later']],
    ['both sides of a sum', '<X title={"Delete all " + n + " selected rows"} />', ['Delete all', 'selected rows']],
    ['an error state', 'setGeoError("Unable to retrieve location.")', ['Unable to retrieve location.']],
    ['a variable of a text name', '() => { const label = schema.label || "Add field"; return label }', ['Add field']],
    ['a confirm', 'window.confirm("Discard your changes?")', ['Discard your changes?']],
    ['a default of a text property', 'function F({ placeholder = "Pick a date" }) { return null }', ['Pick a date']],
  ])('%s', (_name, code, expected) => {
    expect(texts(`export const x = ${code.startsWith('function') ? `(${code})` : code};`)).toEqual(expected);
  });

  it.each([
    ['a text read through t()', '<X placeholder={t("map.search")}>{t("map.title", { defaultValue: "Map title" })}</X>'],
    ['an address', '<X placeholder="https://example.com/a" />'],
    ['a machine name', '<X placeholder="sys_user.email" />'],
    ['a color', '<X placeholder="#RRGGBB" />'],
    ['a sample of code', '<X placeholder="// Write your code here" />'],
    ['a comparison', '<X title={mode === "Edit mode" ? a : b}>{kind === "Bar chart" && <Bar />}</X>'],
    ['a prop nobody reads', '<X className="flex items-center" variant="Primary action" />'],
    ['code', '<div><code>npm install it now</code><style>{`.a b { color: red }`}</style></div>'],
    ['a product name', '<b>Google Calendar</b>'],
  ])('is not: %s', (_name, code) => {
    expect(texts(`export const x = ${code};`)).toEqual([]);
  });

  it('leaves a plain literal aria-label to the census that owns it', () => {
    expect(texts('export const x = <X aria-label="Row actions" />;')).toEqual([]);
  });

  it('leaves a diagnostic outside a component file', () => {
    const code = 'const message = "More than one row gives a value"; console.warn(message);';
    expect(scan(code, 'packages/core/src/series.ts')).toEqual([]);
    expect(scan(code)).toHaveLength(1);
  });

  it('reads no demo and no developer page', () => {
    const code = 'export const x = <p>Only developers see this</p>;';
    for (const file of ['packages/plugin-grid/demo/main.tsx', 'apps/console/src/dev/DevModal.tsx', 'apps/console/src/preview-gallery.tsx']) {
      expect(scan(code, file), file).toEqual([]);
    }
    expect(scan(code, 'apps/console/src/pages/DocPage.tsx')).toHaveLength(1);
  });
});

describe('the baseline only shrinks', () => {
  const file = 'packages/plugin-map/src/Map.tsx';
  const baseline: Baseline = { [file]: { 'Search things': 1, 'Your location': 1 } };
  const both = '<p title="Search things">Your location</p>';

  it('passes a recorded text, wherever its line is', () => {
    expect(apply(scan(`\n\n\nexport const x = ${both};`), baseline)).toMatchObject({ unexpected: [], gone: 0 });
  });

  it('refuses a new text, and a second copy of a recorded one', () => {
    const { unexpected } = apply(scan(`export const x = <>${both}<b>Show route</b><i>Your location</i></>;`), baseline);
    expect(unexpected).toMatchObject([
      { detail: 'Show route', copies: 1, recorded: 0 },
      { detail: 'Your location', copies: 2, recorded: 1 },
    ]);
  });

  it('passes a recorded text that was re-wrapped or moved in its file', () => {
    const code = 'export const x = <>\n<i>\n  Your\n  location\n</i>\n<p\n  title={"Search things"}\n/></>;';
    expect(apply(scan(code), baseline)).toMatchObject({ unexpected: [], gone: 0 });
  });

  it('passes a renamed file as it is, and carries its rows', () => {
    const renamed = 'packages/plugin-map/src/MapView.tsx';
    const result = apply(scan(`export const x = <>${both}<b>Show route</b></>;`, renamed), baseline, (from) => from === file);
    expect(result.unexpected.map((finding) => finding.detail)).toEqual(['Show route']);
    expect(result).toMatchObject({ carried: 2, gone: 0, next: { [renamed]: baseline[file] } });
    expect(Object.keys(result.next)).toEqual([renamed]);
  });

  it('refuses a text that moved out of a file that stays, until the row is carried', () => {
    const part = 'packages/plugin-map/src/MapSearch.tsx';
    const findings = [
      ...scan('export const x = <p>Your location</p>;'),
      ...scan('export const y = <p title="Search things" />;', part),
    ];
    expect(apply(findings, baseline).unexpected).toMatchObject([{ file: part, detail: 'Search things' }]);
    expect(apply(findings, baseline, () => true)).toMatchObject({
      unexpected: [], carried: 1, gone: 0, next: { [file]: { 'Your location': 1 }, [part]: { 'Search things': 1 } },
    });
  });

  it('carries one row once: a copy beside the moved text is new', () => {
    const other = 'packages/plugin-map/src/Other.tsx';
    const { unexpected } = apply(scan('export const x = <><p title="Search things" /><b>Search things</b></>;', other), baseline, () => true);
    expect(unexpected).toMatchObject([{ file: other, detail: 'Search things', copies: 2, recorded: 1 }]);
  });

  it('never refuses a removal, and drops the row', () => {
    const { unexpected, gone, next } = apply(scan('export const x = <p title={t("map.search")}>Your location</p>;'), baseline);
    expect({ unexpected, gone, next }).toEqual({ unexpected: [], gone: 1, next: { [file]: { 'Your location': 1 } } });
  });

  it('adds no row for a new text', () => {
    expect(apply(scan(`export const x = <>${both}<b>Show route</b></>;`), baseline).next).toEqual(baseline);
  });

  it('reads back what it writes, sorted', () => {
    const text: string = gate.renderHardCodedBaseline({ b: { Z: 1, A: 2 }, a: { M: 1 } });
    expect(JSON.parse(text)).toEqual({ a: { M: 1 }, b: { A: 2, Z: 1 } });
    expect(text.indexOf('"a"')).toBeLessThan(text.indexOf('"b"'));
    expect(text.indexOf('"A"')).toBeLessThan(text.indexOf('"Z"'));
  });
});
