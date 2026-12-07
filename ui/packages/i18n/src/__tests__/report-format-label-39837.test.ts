/**
 * objectstack#39837 — Studio's report field names the stored format, the
 * report builder's names the analysis kind, and the two read differently.
 *
 * The stored `type` (tabular / summary / matrix / joined) is the report's
 * FORMAT: how the table is laid out. The builder's select names a different
 * axis, the analysis kind (现状分析 / "Current state"). When both screens
 * called their field 报表类型 / "Report type", an admin read 汇总 on one and
 * 现状分析 on the other under one field name and doubted it was one report.
 * Ruling C on the card: both value names stay; Studio's field reads
 * 报表格式 / "Report format", the builder keeps 报表类型.
 */
import { describe, it, expect } from 'vitest';
import { builtInLocales } from '../locales';
import STUDIO_EN from '../namespaces/studio/en';
import STUDIO_ZH from '../namespaces/studio/zh';

const STUDIO_KEY = 'engine.inspector.report.type';

type Pack = { report: { builder: { type: { label: string } } } };
const builderLabel = (pack: unknown) => (pack as Pack).report.builder.type.label;

const CASES = [
  { lang: 'en', studio: STUDIO_EN[STUDIO_KEY], builder: builderLabel(builtInLocales.en), want: 'Report format' },
  { lang: 'zh', studio: STUDIO_ZH[STUDIO_KEY], builder: builderLabel(builtInLocales['zh-Hans']), want: '报表格式' },
] as const;

describe('Studio report format label vs report builder type label (objectstack#39837)', () => {
  for (const c of CASES) {
    it(`${c.lang}: Studio names the stored format "${c.want}"`, () => {
      expect(c.studio).toBe(c.want);
    });

    it(`${c.lang}: Studio's label and the builder's label differ`, () => {
      expect(typeof c.builder).toBe('string');
      expect(c.builder.length).toBeGreaterThan(0);
      expect(c.studio).not.toBe(c.builder);
    });
  }
});
