// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42136 — the preview's publish-all words a host's named plan
 * refusal (`MetadataError.reason`) in the user's language, without putting
 * the designer's string tables on the routes that reach this hook.
 *
 * `usePublishAllDrafts` sits on the object list route, which loads no
 * authoring code before it is asked (objectstack#37444). The wording module
 * and the studio catalogue it reads are therefore loaded here, on the
 * refusal itself, and only when the error names a reason at all.
 */
export async function agentSaveRefusalSentenceLazy(error: unknown, language: string | undefined): Promise<string | undefined> {
  if (typeof (error as { reason?: unknown } | null | undefined)?.reason !== 'string') return undefined;
  try {
    const [{ agentSaveRefusalSentence }, { designerLocaleOf }, { loadStudioCatalogue }] = await Promise.all([
      import('../views/metadata-admin/agentSaveRefusal.js'),
      import('../views/metadata-admin/i18n.js'),
      import('@object-ui/i18n/namespaces/studio'),
    ]);
    const locale = designerLocaleOf(language);
    await loadStudioCatalogue(locale).catch(() => undefined);
    return agentSaveRefusalSentence(error, locale);
  } catch {
    // A chunk that did not load leaves the host's own sentence.
    return undefined;
  }
}
