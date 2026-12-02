// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D7, D8] A package artifact built before 19 reads again: its
 * view-held forms arrive as `form` items.
 *
 * A package version published under `^18.6.0` (or built during the 19
 * prerelease, `^19.0.0-next.2`) carries its forms in `views[]`: a container's
 * default `form` and a `formViews` entry with a public link, the shape a CRM's
 * lead view authors for its web-to-lead form. From 19 the strict parse refuses
 * both members (the `view.form` / `view.formViews` tombstones) and no read
 * serves a form out of a `view`, so the stored version was unreadable. The
 * artifact door now replays the form move and its translation companion in
 * its ordinary window, and the artifact reads as the 19 package its migrated
 * source would build:
 *
 *  - the public form arrives as a `forms[]` item under the name it was served
 *    as (`OBJECT.KEY`), its `sharing` block and switch as written;
 *  - the internal record form (the container's default `form`: no link, no
 *    action opens it) is deleted, as the move deletes it over a source;
 *  - the form's `_views` translation tails follow it to `forms`;
 *  - the translation tails of the deleted record form (its title, its
 *    thank-you panel) are deleted with it, one notice each, while a tail whose
 *    form the move left in `views[]` or that this package never served stays
 *    and is still refused;
 *  - a 19 body (no view form) comes back by reference.
 *
 * Each case is read through the entry gate the artifact load path applies to
 * every `packages[i]` (`ArtifactPackageSchema`, the one declaration
 * `resolveArtifactPackageEntries` in `@objectstack/core` parses each entry
 * with; this package does not depend on core, so its declaration is read
 * here) and through `ObjectStackDefinitionSchema`. The same artifact through
 * `resolveArtifactPackageEntries` itself, registered and served at its public
 * address, is pinned in
 * `packages/rest/src/public-form-39101-artifact-replay-withdrawal.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { ArtifactPackageSchema, ObjectStackDefinitionSchema } from '@objectstack/spec';
import {
  applyArtifactForwardConversions,
  resolveInstalledSpecVersion,
  type ArtifactForwardConversionVerdict,
} from './artifact-forward-conversion.js';

type Body = Record<string, unknown>;

const PKG = { id: 'com.example.pre19crm', namespace: 'pcrm', name: 'pre19_crm', version: '6.7.0', type: 'app' };
const engines = (range: string) => ({ engines: { protocol: range } });

const LEAD = {
  name: 'pcrm_lead',
  label: 'Lead',
  fields: {
    name: { type: 'text', label: 'Name' },
    email: { type: 'text', label: 'Email' },
    company: { type: 'text', label: 'Company' },
  },
};

const PUBLIC_SHARING = { enabled: true, allowAnonymous: true, publicLink: '/forms/pcrm-contact-us' };

/** The web-to-lead form as an 18 package authors it under `formViews`. */
const webToLead = (sharing: Body = PUBLIC_SHARING) => ({
  type: 'simple',
  title: 'Contact us',
  data: { provider: 'object', object: 'pcrm_lead' },
  sharing,
  sections: [{ label: 'About you', fields: [{ field: 'name' }, { field: 'email' }, { field: 'company' }] }],
});

/** The lead container: a list, an internal record form in the default slot, and the public form. */
const leadContainer = (sharing?: Body) => ({
  name: 'pcrm_lead',
  object: 'pcrm_lead',
  list: { type: 'grid', columns: [{ field: 'name' }, { field: 'email' }] },
  form: { type: 'simple', sections: [{ label: 'Lead', fields: [{ field: 'name' }, { field: 'company' }] }] },
  formViews: { web_to_lead: webToLead(sharing) },
});

/** The form's tails and a list label, in the bundle shape the 18 extractor wrote. */
const translations = () => [{
  'zh-CN': {
    objects: {
      pcrm_lead: {
        _views: {
          web_to_lead: { title: '联系我们', submitBehavior: { title: '谢谢', message: '我们会尽快联系您。' } },
          all: { label: '全部线索' },
        },
      },
    },
  },
}];

/** The collections an 18 build of the package carries. */
const pre19Collections = (sharing?: Body): Body => ({
  objects: [LEAD],
  views: [leadContainer(sharing)],
  translations: translations(),
});

/** The form item the move writes for {@link webToLead}: binding lifted to `object`, body at the top level. */
const movedWebToLead = (sharing: Body = PUBLIC_SHARING) => ({
  name: 'pcrm_lead.web_to_lead',
  object: 'pcrm_lead',
  type: 'simple',
  title: 'Contact us',
  sharing,
  sections: [{ label: 'About you', fields: [{ field: 'name' }, { field: 'email' }, { field: 'company' }] }],
});

/** What the 19 package its migrated source would build carries. */
const canonicalCollections = (sharing?: Body): Body => ({
  objects: [LEAD],
  views: [{ name: 'pcrm_lead', object: 'pcrm_lead', list: { type: 'grid', columns: [{ field: 'name' }, { field: 'email' }] } }],
  forms: [movedWebToLead(sharing)],
  translations: [{
    'zh-CN': {
      objects: { pcrm_lead: { _views: { all: { label: '全部线索' } } } },
      forms: { 'pcrm_lead.web_to_lead': { title: '联系我们', submitBehavior: { title: '谢谢', message: '我们会尽快联系您。' } } },
    },
  }],
});

/** The three shapes an artifact door is handed, each carrying `collections` under `range`. */
const SHAPES: {
  shape: string;
  wrap: (range: string, collections: Body) => Body;
  read: (definition: Body) => Body;
  prefix: string;
}[] = [
  {
    shape: 'a stack definition (collections beside its `manifest`)',
    wrap: (range, collections) => ({ manifest: { ...PKG, ...engines(range) }, ...collections }),
    read: (definition) => definition,
    prefix: '',
  },
  {
    shape: 'an option-B artifact (`packages[0].manifest`)',
    wrap: (range, collections) => ({
      manifest: { ...PKG, ...engines(range) },
      packages: [{ manifest: { ...PKG, ...engines(range), ...collections } }],
    }),
    read: (definition) => ((definition.packages as { manifest: Body }[])[0]!.manifest),
    prefix: 'packages[0].manifest.',
  },
  {
    shape: 'a flat package body (the `registerApp` and marketplace-ledger shape)',
    wrap: (range, collections) => ({ ...PKG, ...engines(range), ...collections }),
    read: (definition) => definition,
    prefix: '',
  },
];

/** Each declared range and runtime label the card measured, with the verdict the window answers. */
const WINDOWS: { range: string; runtime: string; verdict: ArtifactForwardConversionVerdict }[] = [
  // The HotCRM 6.x shape: an 18 floor below every 19 label.
  { range: '^18.6.0', runtime: '19.0.0-next.3', verdict: 'converted-forward' },
  { range: '^18.6.0', runtime: '19.0.1', verdict: 'converted-forward' },
  // A 19 prerelease build before the tombstone: floor 19.0.0, the major-step half.
  { range: '^19.0.0-next.2', runtime: '19.0.0-next.3', verdict: 'converted-major-step' },
  { range: '^19.0.0-next.2', runtime: '19.0.0', verdict: 'converted-major-step' },
  // From 19.0.1 on, the label half replays the chain for it anyway.
  { range: '^19.0.0-next.2', runtime: '19.0.1', verdict: 'converted-forward' },
];

const definitionIssues = (value: unknown): string[] => {
  const parsed = ObjectStackDefinitionSchema.safeParse(value);
  return parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message.split(' (')[0]}`).sort();
};

/** What the load path's entry gate answers for a package body (`[]` = admitted). */
const entryIssues = (body: Body): string[] => {
  const parsed = ArtifactPackageSchema.safeParse({ manifest: body });
  return parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.')).sort();
};

describe('[ADR-0159 D7] a pre-19 package artifact reads again — its view-held forms arrive as form items', () => {
  it('premise: unconverted, the entry gate and the definition parse refuse the view\'s two form members and the form\'s two translation tails', () => {
    const body = { ...PKG, ...engines('^18.6.0'), ...pre19Collections() };
    expect(entryIssues(body)).toEqual([
      'manifest.translations.0.zh-CN.objects.pcrm_lead._views.web_to_lead.submitBehavior',
      'manifest.translations.0.zh-CN.objects.pcrm_lead._views.web_to_lead.title',
      'manifest.views.0.form',
      'manifest.views.0.formViews',
    ]);
    const issues = definitionIssues({ manifest: { ...PKG, ...engines('^18.6.0') }, ...pre19Collections() });
    expect(issues.some((i) => i.startsWith('views.0.form: `view.form` was removed in @objectstack/spec 19.0.0'))).toBe(true);
    expect(issues.some((i) => i.startsWith('views.0.formViews: `view.formViews` was removed in @objectstack/spec 19.0.0'))).toBe(true);
  });

  it('premise: this tree\'s runtime label is a 19 label, so the windows below are the ones a deployment of it opens', () => {
    expect(resolveInstalledSpecVersion()).toMatch(/^19\./);
    const def = SHAPES[1]!.wrap('^18.6.0', pre19Collections());
    expect(applyArtifactForwardConversions(def).verdict).toBe('converted-forward');
  });

  for (const { shape, wrap, read, prefix } of SHAPES) {
    describe(shape, () => {
      for (const { range, runtime, verdict } of WINDOWS) {
        it(`${range} on a runtime labelled ${runtime} (${verdict}): the public form is a \`forms[]\` item under its served name, the record form is gone, its tails follow it, and both gates admit it`, () => {
          const def = wrap(range, pre19Collections());
          const bytes = JSON.stringify(def);
          const result = applyArtifactForwardConversions(def, { runtimeSpecVersion: runtime });
          expect(result.verdict).toBe(verdict);

          const out = read(result.definition as Body);
          const canonical = canonicalCollections();
          for (const key of ['objects', 'views', 'forms', 'translations']) expect(out[key], key).toEqual(canonical[key]);

          expect(result.notices.map((n) => [n.conversionId, n.path, n.to])).toEqual([
            ['view-forms-to-form-items', `${prefix}views[0].formViews.web_to_lead`, 'forms[name=pcrm_lead.web_to_lead]'],
            ['view-forms-to-form-items', `${prefix}views[0].form`, '(removed)'],
            ['translation-view-form-tails-to-forms', `${prefix}translations[0].zh-CN.objects.pcrm_lead._views.web_to_lead.title`, "translations[0].zh-CN.forms['pcrm_lead.web_to_lead'].title"],
            ['translation-view-form-tails-to-forms', `${prefix}translations[0].zh-CN.objects.pcrm_lead._views.web_to_lead.submitBehavior`, "translations[0].zh-CN.forms['pcrm_lead.web_to_lead'].submitBehavior"],
          ]);

          // Whatever shape it arrived in, the converted collections pass both gates.
          const collections = Object.fromEntries(['objects', 'views', 'forms', 'translations'].map((k) => [k, out[k]]));
          expect(definitionIssues({ manifest: { ...PKG, ...engines(range) }, ...collections })).toEqual([]);
          expect(entryIssues({ ...PKG, ...engines(range), ...collections })).toEqual([]);
          if (prefix !== '') expect(definitionIssues(result.definition)).toEqual([]);
          // Copy-on-write: the stored artifact itself is never rewritten.
          expect(JSON.stringify(def)).toBe(bytes);
        });
      }

      it('a 19 body — the package its migrated source builds — comes back by reference under every window', () => {
        for (const { range, runtime } of WINDOWS) {
          const def = wrap(range, canonicalCollections());
          const result = applyArtifactForwardConversions(def, { runtimeSpecVersion: runtime });
          expect(result.notices, `${range} on ${runtime}`).toEqual([]);
          expect(result.definition, `${range} on ${runtime}`).toBe(def);
        }
      });
    });
  }

  it('a form the package itself switched off keeps its link and its switch: it arrives as a `form` item that is still off', () => {
    const off = { enabled: false, allowAnonymous: true, publicLink: '/forms/pcrm-contact-us' };
    const def = SHAPES[1]!.wrap('^18.6.0', pre19Collections(off));
    const out = SHAPES[1]!.read(applyArtifactForwardConversions(def, { runtimeSpecVersion: '19.0.0-next.3' }).definition as Body);
    expect(out.forms).toEqual([movedWebToLead(off)]);
    expect(entryIssues(out)).toEqual([]);
  });

  it('a form the move cannot take (a binding to another object) stays in `views[]`, and the gate still refuses it there — the loud direction', () => {
    const container = leadContainer();
    const crossBound = {
      ...container,
      formViews: { web_to_lead: { ...webToLead(), data: { provider: 'object', object: 'pcrm_account' } } },
    };
    const def = SHAPES[1]!.wrap('^18.6.0', { objects: [LEAD], views: [crossBound] });
    const result = applyArtifactForwardConversions(def, { runtimeSpecVersion: '19.0.0-next.3' });
    const out = SHAPES[1]!.read(result.definition as Body);
    expect(result.notices.map((n) => [n.conversionId, n.path])).toEqual([
      ['view-forms-to-form-items', 'packages[0].manifest.views[0].form'],
    ]);
    // The record form left; the cross-bound form did not arrive as an item.
    expect(out.forms).toEqual([]);
    expect(entryIssues(out)).toEqual(['manifest.views.0.formViews']);
  });

  describe('the translation tails of the record form the replay deleted are deleted with it', () => {
    /** Tails the 18 extractor wrote for the container's default form (`pcrm_lead.form`, key `form`). */
    const recordFormTails = { title: '新建线索', submitBehavior: { title: '已保存', message: '线索已创建。' } };
    const withRecordFormTails = (extra: Body = {}): Body[] => {
      const [bundle] = translations();
      const zh = bundle!['zh-CN'] as { objects: { pcrm_lead: { _views: Body } } };
      return [{ 'zh-CN': { ...zh, objects: { pcrm_lead: { _views: { ...zh.objects.pcrm_lead._views, form: recordFormTails, ...extra } } } } }];
    };

    for (const { shape, wrap, read, prefix } of SHAPES) {
      it(`${shape}: a ^18.6.0 artifact whose default form has a translated title and a thank-you panel resolves through both gates, the tails gone, a notice naming each`, () => {
        const collections = { ...pre19Collections(), translations: withRecordFormTails() };
        // Premise: unconverted, the gate refuses the record form's two tails too.
        expect(entryIssues({ ...PKG, ...engines('^18.6.0'), ...collections })).toEqual(expect.arrayContaining([
          'manifest.translations.0.zh-CN.objects.pcrm_lead._views.form.submitBehavior',
          'manifest.translations.0.zh-CN.objects.pcrm_lead._views.form.title',
        ]));

        const def = wrap('^18.6.0', collections);
        const result = applyArtifactForwardConversions(def, { runtimeSpecVersion: '19.0.0-next.3' });
        const out = read(result.definition as Body);
        // The deleted form's entry is gone whole; the rest is the canonical 19 package.
        expect(out.translations).toEqual(canonicalCollections().translations);

        const at = `${prefix}translations[0].zh-CN.objects.pcrm_lead._views.form`;
        expect(result.notices.filter((n) => n.path.startsWith(at)).map((n) => [n.conversionId, n.path, n.to])).toEqual([
          ['translation-view-form-tails-to-forms', `${at}.title`, '(removed)'],
          ['translation-view-form-tails-to-forms', `${at}.submitBehavior`, '(removed)'],
        ]);
        for (const n of result.notices.filter((x) => x.path.startsWith(at))) expect(n.message).toContain(` at ${n.path}: `);

        const converted = Object.fromEntries(['objects', 'views', 'forms', 'translations'].map((k) => [k, out[k]]));
        expect(definitionIssues({ manifest: { ...PKG, ...engines('^18.6.0') }, ...converted })).toEqual([]);
        expect(entryIssues({ ...PKG, ...engines('^18.6.0'), ...converted })).toEqual([]);
      });
    }

    it('control: a tail whose form the move left in `views[]`, and a tail of a form this package never served, stay and are still refused', () => {
      const crossBound = {
        ...leadContainer(),
        formViews: { web_to_lead: { ...webToLead(), data: { provider: 'object', object: 'pcrm_account' } } },
      };
      const collections = {
        objects: [LEAD],
        views: [crossBound],
        // `partner_intake` names no form of this package (another package's).
        translations: withRecordFormTails({ partner_intake: { title: '合作伙伴登记' } }),
      };
      const def = SHAPES[1]!.wrap('^18.6.0', collections);
      const result = applyArtifactForwardConversions(def, { runtimeSpecVersion: '19.0.0-next.3' });
      const out = SHAPES[1]!.read(result.definition as Body);

      const views = ((out.translations as Body[])[0]!['zh-CN'] as { objects: { pcrm_lead: { _views: Body } } }).objects.pcrm_lead._views;
      // The deleted record form's tails went; the other two are as written.
      expect(views).toEqual({
        web_to_lead: { title: '联系我们', submitBehavior: { title: '谢谢', message: '我们会尽快联系您。' } },
        all: { label: '全部线索' },
        partner_intake: { title: '合作伙伴登记' },
      });
      expect(result.notices.filter((n) => n.to === '(removed)').map((n) => n.path)).toEqual([
        'packages[0].manifest.views[0].form',
        'packages[0].manifest.translations[0].zh-CN.objects.pcrm_lead._views.form.title',
        'packages[0].manifest.translations[0].zh-CN.objects.pcrm_lead._views.form.submitBehavior',
      ]);
      expect(entryIssues(out)).toEqual([
        'manifest.translations.0.zh-CN.objects.pcrm_lead._views.partner_intake.title',
        'manifest.translations.0.zh-CN.objects.pcrm_lead._views.web_to_lead.submitBehavior',
        'manifest.translations.0.zh-CN.objects.pcrm_lead._views.web_to_lead.title',
        'manifest.views.0.formViews',
      ]);
    });
  });

  it('a root whose views hold no form is not walked by the move: a definition carrying a live, self-referencing plugin graph converts at once', () => {
    // The boot's own definition (`{ ...manifest, ...collections }`) can carry
    // plugin instances: an object graph that refers back to itself on more
    // than one key.
    const plugin: Record<string, unknown> = { name: 'live-driver' };
    plugin.connection = plugin;
    plugin.logger = { target: plugin, config: plugin };
    const def = {
      manifest: { ...PKG },
      objects: [LEAD],
      views: [{ name: 'pcrm_lead', object: 'pcrm_lead', list: { type: 'grid', columns: [{ field: 'name' }] } }],
      plugins: [plugin],
    };
    const result = applyArtifactForwardConversions(def, { runtimeSpecVersion: '19.0.0-next.3' });
    expect(result.verdict).toBe('converted-undeclared');
    expect(result.notices).toEqual([]);
    expect(result.definition).toBe(def);
  });

  it('a ^18.6.0 root that holds a public form AND carries a self-referencing plugin graph converts at once: the form moves, the graph comes back as it was', () => {
    const plugin: Record<string, unknown> = { name: 'live-driver' };
    plugin.connection = plugin;
    plugin.logger = { target: plugin, config: plugin, owner: plugin };
    const plugins = [plugin, plugin];
    const def = { manifest: { ...PKG, ...engines('^18.6.0') }, ...pre19Collections(), plugins };
    const result = applyArtifactForwardConversions(def, { runtimeSpecVersion: '19.0.0-next.3' });
    expect(result.verdict).toBe('converted-forward');
    const out = result.definition as Body;
    expect(out.forms).toEqual([movedWebToLead()]);
    expect(out.views).toEqual(canonicalCollections().views);
    expect(out.plugins).toBe(plugins);
    expect(plugin.connection).toBe(plugin);
    expect(Object.keys(plugin)).toEqual(['name', 'connection', 'logger']);
  });
});
