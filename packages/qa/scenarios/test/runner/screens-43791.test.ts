// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #43791: every authoring prompt states what the screen checks judge, a
 * `--lang zh` one asks for Chinese on the screens, and the scorecard and the
 * record carry the verdict beside the Build half, never in its figure.
 */

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { loadScenarios, readCapabilityAreas } from '../../src/loader.js';
import { namespacedScenario } from '../../src/runner/namespace.js';
import type { BuildHalf, CardRun, ModeRun } from '../../src/runner/orchestrate.js';
import { buildPrompt, doorBuildPrompt, iteratePrompt, templateIteratePrompt, type PromptChoice } from '../../src/runner/prompts.js';
import { buildTally, cardScorecard, renderScorecard, runRecord, screenFindings, screensTally } from '../../src/runner/scorecard.js';
import { CHINESE_NOT_ASKED, RAW_JSON_PARAM_TYPES, type ScreensScore } from '../../src/score/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCENARIOS_DIR = resolve(HERE, '../../../../../docs/qa/scenarios');
const { cards } = loadScenarios(SCENARIOS_DIR, { areas: readCapabilityAreas(resolve(SCENARIOS_DIR, '../platform-checklist/areas')), library: 'open' });
const card = namespacedScenario(cards.find((c) => c.card.id === 'order_to_cash')!).card;
const SERVER = { baseUrl: 'http://x', adminEmail: 'a@x', adminPassword: 'p' };

const prompts = (choice?: PromptChoice): Record<string, string> => ({
  build: buildPrompt(card, choice),
  door: doorBuildPrompt(card, { packageId: 'com.scenario.demoorder' }, choice),
  iterate: iteratePrompt(card, choice),
  'template iterate': templateIteratePrompt(card, SERVER, choice),
});

describe('the prompts trace the screen checks', () => {
  it.each(Object.keys(prompts()))('the %s prompt states each requirement, in every language', (name) => {
    for (const choice of [undefined, { lang: 'zh' }, { lang: 'en' }] as const) {
      const prompt = prompts(choice)[name]!;
      const rule = /^- An action a person is offered .*$/m.exec(prompt)?.[0] ?? '';
      expect(rule).toContain('never asks for JSON');
      for (const type of RAW_JSON_PARAM_TYPES) expect(rule).toContain(`\`${type}\``);
      expect(prompt).toMatch(/^- Every entry of the app’s menu opens something this app declares/m);
      expect(prompt).toMatch(/^- A person can fill in and save the create form of the app’s main object .* its lines entered as rows on that same form\.$/m);
      expect(prompt).toMatch(/^- Each figure a dashboard shows equals the same figure computed from the rows loaded, and at least one/m);
    }
  });

  it.each(Object.keys(prompts()))('the %s prompt asks for Chinese screens with `--lang zh`, and for no language without it', (name) => {
    expect(prompts({ lang: 'zh' })[name]).toMatch(/^- Language: the people who use this app read Chinese\. Write every text they see.* in Simplified Chinese: /m);
    for (const choice of [undefined, { lang: 'en' }] as const) expect(prompts(choice)[name]).not.toMatch(/Simplified Chinese/);
  });

  it('order_to_cash with `--lang zh`: the lines that led to English labels and a JSON parameter, before and after', () => {
    const lines = buildPrompt(card, { lang: 'zh' }).split('\n');
    // Before: no line named a language, the dataset labels were asked for in English word for word, and a line-taking agent action could go anywhere.
    const before = [
      "- Datasets (analytics datasets: a base object, its measures and dimensions), each declared with exactly the names, labels, synonyms and descriptions shown. A member's synonyms are the words people ask with and its description says what the number means: write both as given, word for word.",
      'Business actions an AI agent may call (expose each to AI; ask before acting where marked, and only there: an unmarked action runs at once, with no confirmation gate):',
    ];
    const after = [
      "- Datasets (analytics datasets: a base object, its measures and dimensions), each declared with exactly the names, synonyms and descriptions shown, and with the label shown written in Chinese. A member's synonyms are the words people ask with and its description says what the number means: write both as given, word for word.",
      'Business actions an AI agent may call (expose each to AI; ask before acting where marked, and only there: an unmarked action runs at once, with no confirmation gate; one that takes a list of lines or any other structure is for the agent alone, `locations: []`):',
    ];
    for (const l of before) expect(lines).not.toContain(l);
    for (const l of after) expect(lines).toContain(l);
    const from = lines.findIndex((l) => l.startsWith('Screens: '));
    expect(lines.slice(from, from + 6)).toMatchInlineSnapshot(`
      [
        "Screens: people use this app in a browser, and its screens are checked too:",
        "- An action a person is offered (it declares a location, or a menu entry, page or view names it) never asks for JSON: no parameter of type \`json\`, \`composite\`, \`record\` or \`repeater\`. An action that needs a structure, such as a list of lines, is for an AI agent alone: declare it with \`locations: []\`. A person enters those lines on the form.",
        "- Every entry of the app’s menu opens something this app declares, and shows it: never an error, never an empty screen.",
        "- A person can fill in and save the create form of the app’s main object (the first object in the menu) and of the first object that has detail lines, its lines entered as rows on that same form.",
        "- Each figure a dashboard shows equals the same figure computed from the rows loaded, and at least one is a metric over all of them, neither following the dashboard’s date range (\`filterBindings: { dateRange: false }\`) nor read off a field computed from today’s date.",
        "- Language: the people who use this app read Chinese. Write every text they see in Simplified Chinese: the labels of the app, its objects, fields, options, views, sections, actions and their parameters, menu entries, pages, dashboards and widgets, reports, datasets, permission sets and docs, and every description, help text, placeholder and message. Write it as the item’s own text, or as its \`zh-CN\` translation. Codes and units (SKU, USD, kg) stay as they are. Machine names, option values, and a dataset’s synonyms and descriptions stay exactly as this prompt shows them.",
      ]
    `);
  });
});

const SCREENS: ScreensScore = {
  actions: [
    { check: 'screen-action:a', pass: true },
    { check: 'screen-action:b.lines', pass: false, detail: 'action `b` asks for raw JSON in `lines`' },
  ],
  menu: [{ check: 'screen-menu:app.e', pass: true }],
  chinese: [{ check: 'screen-chinese', pass: false, notMeasured: CHINESE_NOT_ASKED }],
};

describe('the screens verdict stands beside the Build half', () => {
  const half = (screens?: ScreensScore): BuildHalf => ({ commands: [], score: null, ...(screens ? { screens } : {}) });
  const run = (build: BuildHalf): CardRun => ({ card: 'order_to_cash', counts: { questions: 0, questionTurns: 0, operations: 0, personas: 0 }, modes: [{ mode: 'scratch', findings: [], build } as ModeRun] }) as unknown as CardRun;
  const meta = { run: 'r', date: '2026-01-01', packages: { source: 'published', versions: ['19.0.0'] }, driver: { driver: 'fake' }, runner: 'x', evidenceDir: '/e' } as unknown as Parameters<typeof runRecord>[0];
  const results = (b: BuildHalf) => runRecord(meta, run(b)).results as Array<{ id: string; verdict: string; notes: string; clauses: unknown[] }>;

  it('counts each part, and a part that was not judged is in neither figure', () => {
    expect(screensTally(SCREENS)).toEqual({
      passed: 2,
      total: 3,
      parts: { actions: { passed: 1, total: 2 }, menu: { passed: 1, total: 1 }, chinese: { passed: 0, total: 0, notMeasured: CHINESE_NOT_ASKED } },
    });
  });

  it('never moves the Build figure or the Build verdict', () => {
    expect(buildTally(half(SCREENS), 1)).toEqual(buildTally(half(), 1));
    const build = (b: BuildHalf) => results(b).find((r) => r.id === 'order_to_cash.scratch.build');
    expect(build(half(SCREENS))).toEqual(build(half()));
  });

  it('has a row, a finding and a record result of its own', () => {
    const text = renderScorecard(cardScorecard(run(half(SCREENS))));
    expect(text).toContain(`| Build · screens | actions 1/2 · menu 1/1 · chinese not measured: ${CHINESE_NOT_ASKED} ⚠ |`);
    expect(text).toContain('- scratch finding: build screens: asked a person for raw JSON (1): action `b` asks for raw JSON in `lines`');
    expect(screenFindings(half(SCREENS), 'build')).toHaveLength(1);
    expect(results(half(SCREENS)).find((r) => r.id === 'order_to_cash.scratch.screens')).toMatchObject({ verdict: 'partial', clauses: [{ evidence: SCREENS.actions[1] }, { evidence: SCREENS.chinese[0] }] });
  });

  it('a build whose screens were not judged shows none of them', () => {
    expect(renderScorecard(cardScorecard(run(half())))).not.toContain('screens');
    expect(results(half()).some((r) => r.id.endsWith('screens'))).toBe(false);
  });
});
