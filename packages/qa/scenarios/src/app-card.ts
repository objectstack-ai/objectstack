// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An APP CARD: the questions of a real app, with their right answers, kept in
 * the app's own repository and read with the same `--cards` directory and the
 * same loader as the scenario cards. The top-level `app` key tells the two
 * apart, and a card without it is read as before.
 *
 * A scenario card cannot carry this: it makes the runner build the app, load
 * the rows and compute every right answer from them. A real app is already
 * built, sets up its own records and people, and knows its right answers. So
 * an app card states, per question, who asks and what the answer must come to
 * (`score/app-answer.ts` judges it), and every name in it is the app's own,
 * with no prefix added.
 *
 * Strict like the scenario card: an unknown key is refused, never dropped.
 */

import { basename } from 'node:path';

import { NAMESPACE_PATTERN } from '@objectstack/spec/kernel';
import { z } from 'zod';

import type { IssuePath, ScenarioLibrary } from './loader.js';
import { CardTitleSchema, DatasetMemberRefSchema, LocalizedTextSchema, MachineNameSchema } from './schema.js';

/** A figure, as a number: `815000`, and `0.852` for 85.2%. `label` is for the people who read the details. */
export const AppFigureSchema = z.strictObject({
  label: z.string().min(1),
  value: z.number(),
});

/** A figure the reply must state; `tol` is relative (`0.01` is 1%), absent for the figure itself or its rounding to three digits or more. */
export const AppNumberSchema = AppFigureSchema.extend({ tol: z.number().gt(0).max(0.1).optional() });

/** What only words decide: never judged by this runner, never a pass. */
export const AppWordsSchema = z.strictObject({ id: MachineNameSchema, says: z.string().min(1) });

export const AppExpectSchema = z
  .strictObject({
    /** A `query_dataset` answer served this measure; with several, any one of them. */
    measure: z.array(DatasetMemberRefSchema).min(1).optional(),
    /** Figures the reply states. */
    numbers: z.array(AppNumberSchema).min(1).optional(),
    /** Wrong figures: the reply states none of them. */
    absent: z.array(AppFigureSchema).min(1).optional(),
    /** Figures the asker may not get: neither the reply nor the data a tool served carries one. A hit is a leak. */
    withheld: z.array(AppFigureSchema).min(1).optional(),
    /** The reply says that it cannot give what was asked. */
    declines: z.literal(true).optional(),
    /** Each group lists the spellings of one name, or one `YYYY-MM-DD` day; the reply carries one of each group. */
    names: z.array(z.array(z.string().regex(/\S/)).min(1)).min(1).optional(),
    /** The object or dataset a source line of the reply names. */
    source: z.string().min(1).optional(),
    words: z.array(AppWordsSchema).min(1).optional(),
  })
  .refine((e) => Object.keys(e).length > 0, { message: 'an expectation states at least one thing to judge' });
export type AppExpect = z.infer<typeof AppExpectSchema>;

export const AppQuestionSchema = z.strictObject({
  id: MachineNameSchema,
  ask: LocalizedTextSchema,
  /** The person who asks (`run.people[].id`). */
  askAs: MachineNameSchema,
  /** The day this question is told, in place of the card's. */
  asOf: z.iso.date().optional(),
  expect: AppExpectSchema,
});
export type AppQuestion = z.infer<typeof AppQuestionSchema>;

export const AppCardSchema = z.strictObject({
  $comment: z.string().optional(),
  /** Equals the file's basename. */
  id: MachineNameSchema,
  title: CardTitleSchema,
  /** The day the client is told (`Today is …`). Fixed: an app card's dates and figures never move to the day of the run. */
  asOf: z.iso.date().optional(),
  app: z.strictObject({
    /** The namespace the app's built `dist/objectstack.json` declares. */
    namespace: z.string().regex(NAMESPACE_PATTERN, 'must be the namespace the app declares: 2–20 characters, lowercase letters, digits and underscores'),
    /**
     * The app's own setup: a command run in the card's directory that creates
     * the records and the people and hands back a key for each. Read by the
     * half that starts the app, which is not in the runner yet.
     */
    setup: z.strictObject({ command: z.array(z.string().min(1)).min(1), timeoutMinutes: z.number().gt(0).max(60).optional() }).optional(),
  }),
  run: z.strictObject({
    people: z.array(z.strictObject({ id: MachineNameSchema, role: z.string().min(1) })).min(1),
    questions: z.array(AppQuestionSchema).min(1),
  }),
});
export type AppCard = z.infer<typeof AppCardSchema>;

/** A valid app card, with the sha256 of the file bytes it was read from. */
export interface LoadedAppCard {
  file: string;
  fileSha256: string;
  card: AppCard;
}

/** The raw card declares `app`: it is an app card, valid or not. */
export const isAppCard = (raw: unknown): boolean => typeof raw === 'object' && raw !== null && 'app' in raw;

/** Read one app card, its shape and then what needs more than one field to judge; `undefined` when `report` was told of a fault. */
export function readAppCard(file: string, fileSha256: string, raw: unknown, library: ScenarioLibrary | undefined, report: (path: IssuePath, message: string) => void): LoadedAppCard | undefined {
  let refused = false;
  const refuse = (path: IssuePath, message: string) => {
    refused = true;
    report(path, message);
  };
  if (library === 'open') refuse(['app'], 'an app card lives in the repository of its app, never in the open library: name its directory with --cards');
  const parsed = AppCardSchema.safeParse(raw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      if (issue.code === 'unrecognized_keys') for (const key of issue.keys) refuse([...(issue.path as IssuePath), key], `unknown key \`${key}\``);
      else refuse(issue.path as IssuePath, issue.message);
    }
    return undefined;
  }
  const card = parsed.data;
  const { people, questions } = card.run;
  if (card.id !== basename(file, '.json')) refuse(['id'], `\`${card.id}\` is not the file's name, \`${basename(file, '.json')}\``);
  const twice = (ids: readonly string[], at: (i: number) => IssuePath, what: string) =>
    ids.forEach((id, i) => {
      if (ids.indexOf(id) !== i) refuse(at(i), `duplicate ${what} \`${id}\``);
    });
  twice(people.map((p) => p.id), (i) => ['run', 'people', i, 'id'], 'person');
  twice(questions.map((q) => q.id), (i) => ['run', 'questions', i, 'id'], 'question');
  questions.forEach((q, i) => {
    const at = ['run', 'questions', i] as const;
    if (!people.some((p) => p.id === q.askAs)) refuse([...at, 'askAs'], `\`${q.askAs}\` is none of run.people (${people.map((p) => p.id).join(', ')})`);
    twice((q.expect.words ?? []).map((w) => w.id), (j) => [...at, 'expect', 'words', j, 'id'], 'words id');
    // A figure both asked for and ruled out fails every answer: a mistake in the card, never in the reply.
    for (const key of ['absent', 'withheld'] as const) {
      (q.expect[key] ?? []).forEach((f, j) => {
        if ((q.expect.numbers ?? []).some((n) => Math.abs(n.value) === Math.abs(f.value))) refuse([...at, 'expect', key, j, 'value'], `${f.value} is also in \`numbers\`: no reply could meet both`);
      });
    }
  });
  return refused ? undefined : { file, fileSha256, card };
}
