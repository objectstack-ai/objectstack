// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A **background card**: one customer agent that runs by itself after a record
 * is saved (ADR-0165), stated so that code can grade what it wrote. The card
 * names the agent the target environment holds, the record each case creates,
 * and the gold answer the field the agent writes back is graded against.
 *
 * It is a different card from the build cards beside it (`schema.ts`): nothing
 * is built, no persona asks anything, and the model that answers is the target
 * environment's own, run under the agent's AI service account. The runner
 * that reads it is `background.ts` (`run-scenarios background`).
 *
 * Two graders, both deterministic (no model grades a model here):
 *
 * - `label`: the agent classifies. The written value, trimmed, lower-cased and
 *   stripped of surrounding quotes and a final full stop, must equal the case's
 *   `label`, one of the card's closed `labels`.
 * - `summary`: the agent summarises. Every `mustMention` group must be met (any
 *   one of its terms appears, case-insensitive), no `mustNotMention` term may
 *   appear, and the value holds at most `maxChars` characters. The case's score
 *   is the share of those checks met; it passes when all are.
 */

import { z } from 'zod';

const name = z.string().regex(/^[a-z_][a-z0-9_]*$/, 'a machine name (snake_case)');

const nonBlank = z.string().refine((s) => s.trim() !== '', 'must not be blank');

/** The agent a background card grades, as the target environment must hold it. */
export const BackgroundAgentSchema = z.strictObject({
  name: name.describe('The agent\'s name in the target environment'),
  object: name.describe('Its writeBack.object: the object each case creates a record of'),
  field: name.describe('Its writeBack.field: the field graded'),
  on: z.enum(['create', 'update', 'write']).describe('Its trigger.on; a case creates a record, so create or write'),
}).refine((a) => a.on !== 'update', { message: 'a case creates a record, so the agent\'s trigger.on must be create or write', path: ['on'] });

const caseBase = {
  id: name.describe('Case id, unique in the card'),
  record: z.record(name, z.unknown()).refine((r) => Object.keys(r).length > 0, 'a case creates a record with at least one field').describe('The fields of the record the case creates'),
};

const LabelCaseSchema = z.strictObject({ ...caseBase, label: nonBlank.describe('The gold label: one of the card\'s labels') });

const SummaryCaseSchema = z.strictObject({
  ...caseBase,
  mustMention: z.array(z.array(nonBlank).min(1)).min(1).describe('Each group is met when any one of its terms appears in the written value'),
  mustNotMention: z.array(nonBlank).optional().describe('Terms the written value must not contain'),
  maxChars: z.number().int().positive().describe('The written value holds at most this many characters'),
});

const cardBase = {
  id: name,
  title: z.strictObject({ zh: nonBlank, en: nonBlank }),
  origin: z.literal('generic').describe('The open library holds generic cards only (README, Origin)'),
  provenance: nonBlank,
  agent: BackgroundAgentSchema,
};

export const BackgroundCardSchema = z.discriminatedUnion('grader', [
  z.strictObject({ ...cardBase, grader: z.literal('label'), labels: z.array(nonBlank).min(2), cases: z.array(LabelCaseSchema).min(1) }),
  z.strictObject({ ...cardBase, grader: z.literal('summary'), cases: z.array(SummaryCaseSchema).min(1) }),
]).superRefine((card, ctx) => {
  const seen = new Set<string>();
  card.cases.forEach((c, i) => {
    if (seen.has(c.id)) ctx.addIssue({ code: 'custom', path: ['cases', i, 'id'], message: `case id \`${c.id}\` appears twice` });
    seen.add(c.id);
    if (card.agent.field in c.record) ctx.addIssue({ code: 'custom', path: ['cases', i, 'record', card.agent.field], message: `the case sets ${card.agent.field}, the field the agent writes and the grader reads` });
  });
  if (card.grader === 'label') {
    const labels = card.labels.map(normaliseLabel);
    if (new Set(labels).size !== labels.length) ctx.addIssue({ code: 'custom', path: ['labels'], message: 'two labels read the same once normalised' });
    card.cases.forEach((c, i) => {
      if (!labels.includes(normaliseLabel(c.label))) ctx.addIssue({ code: 'custom', path: ['cases', i, 'label'], message: `\`${c.label}\` is not one of the card's labels (${card.labels.join(', ')})` });
    });
  }
});

export type BackgroundCard = z.infer<typeof BackgroundCardSchema>;
export type BackgroundCase = BackgroundCard['cases'][number];

/** One check of a graded value. */
export interface BackgroundCheck {
  name: string;
  pass: boolean;
  detail?: string;
}

/** A written value graded against its case's gold answer: `score` is the share of `checks` met. */
export interface BackgroundGrade {
  pass: boolean;
  score: number;
  checks: BackgroundCheck[];
}

/** A label as the `label` grader compares it: trimmed, lower-cased, one pair of surrounding quotes and a final full stop dropped. */
export function normaliseLabel(value: string): string {
  let v = value.trim().toLowerCase();
  v = v.replace(/^["'`“‘「](.*)["'`”’」]$/su, '$1').trim();
  v = v.replace(/[.。]$/u, '').trim();
  return v;
}

/** Grade the value the agent wrote back against the case's gold answer. */
export function gradeBackgroundValue(card: BackgroundCard, caseId: string, value: string): BackgroundGrade {
  const c = card.cases.find((x) => x.id === caseId);
  if (!c) throw new Error(`card ${card.id} has no case \`${caseId}\``);
  const checks: BackgroundCheck[] = [];
  if (card.grader === 'label') {
    const gold = normaliseLabel((c as Extract<BackgroundCase, { label: string }>).label);
    const got = normaliseLabel(value);
    checks.push({ name: 'label', pass: got === gold, ...(got === gold ? {} : { detail: `wrote \`${value.trim().slice(0, 80)}\`, the gold label is \`${gold}\`` }) });
  } else {
    const s = c as Extract<BackgroundCase, { mustMention: string[][] }>;
    const lower = value.toLowerCase();
    s.mustMention.forEach((group, i) => {
      const hit = group.find((t) => lower.includes(t.toLowerCase()));
      checks.push({ name: `mentions:${i + 1}`, pass: hit !== undefined, ...(hit === undefined ? { detail: `none of ${group.map((t) => `\`${t}\``).join(', ')}` } : {}) });
    });
    for (const t of s.mustNotMention ?? []) {
      const hit = lower.includes(t.toLowerCase());
      checks.push({ name: `omits:${t}`, pass: !hit, ...(hit ? { detail: `contains \`${t}\`` } : {}) });
    }
    const length = [...value].length;
    checks.push({ name: 'length', pass: length <= s.maxChars, ...(length > s.maxChars ? { detail: `${length} characters, at most ${s.maxChars}` } : {}) });
  }
  const met = checks.filter((x) => x.pass).length;
  return { pass: met === checks.length, score: met / checks.length, checks };
}

/** A card file that does not parse, located: `FILE: PATH: message`. */
export interface BackgroundCardRefusal {
  file: string;
  path: string;
  message: string;
}

/** Parse one card file's text; the card's id must be its file's basename. */
export function parseBackgroundCard(file: string, text: string): { card?: BackgroundCard; refusals: BackgroundCardRefusal[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { refusals: [{ file, path: '', message: `not JSON: ${e instanceof Error ? e.message : String(e)}` }] };
  }
  const parsed = BackgroundCardSchema.safeParse(raw);
  if (!parsed.success) return { refusals: parsed.error.issues.map((i) => ({ file, path: i.path.join('.'), message: i.message })) };
  const base = file.replace(/^.*[\\/]/, '').replace(/\.json$/, '');
  if (parsed.data.id !== base) return { refusals: [{ file, path: 'id', message: `the card id \`${parsed.data.id}\` is not the file's basename \`${base}\`` }] };
  return { card: parsed.data, refusals: [] };
}
