// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which of the drafts about to be published open a public form
 * (objectstack#47493). Every door that publishes a draft form asks through
 * this one reading (`usePublicFormLiveQuestion`), before it publishes.
 *
 * Invariants:
 *  - A form is asked about only when the publish opens an address that is
 *    closed now: a first publish, a new address, or a form switched off that
 *    the draft switches on. A change to a form already live at the same
 *    address is not asked about.
 *  - Open is the server's own rule (`anonymousFormIntakeSlug`), on the draft
 *    and on the form as served now. Read from the layered read, which a draft
 *    preview (`?preview=draft`) does not overlay with drafts.
 *  - A form its app ships switched off stays closed whatever is published over
 *    it (`formExplicitlyWithdraws`, ADR-0159 D6 rule 6), so it is not asked about.
 *  - A form that cannot be read is asked about, as not checked (`slug: null`):
 *    a failed read never passes for a form that opens nothing.
 */

import {
  anonymousFormIntakeSlug,
  customizationBasePackageId,
  formExplicitlyWithdraws,
} from '@objectstack/spec/browser-safe';
import type { MetadataClient } from '@object-ui/data-objectstack';

type FormDoc = Record<string, unknown>;

const isDoc = (v: unknown): v is FormDoc => !!v && typeof v === 'object' && !Array.isArray(v);

/** One draft a door is about to publish. */
export interface DraftToPublish {
  readonly type: string;
  readonly name: string;
  readonly packageId?: string | null;
  /**
   * The switches the door writes over the draft's own before it publishes
   * (Studio's form editor keeps them as Setup stored them); absent, the
   * draft's own.
   */
  readonly switches?: { readonly enabled: boolean; readonly allowAnonymous: boolean };
}

/** A form the publish opens to anyone, or one that could not be read. */
export interface FormGoingLive {
  readonly name: string;
  /** The form's own label or title, as stored (it may be a language map); absent when it has none. */
  readonly label?: unknown;
  /** The slug of the address it opens (`/f/<slug>`); `null` when the form could not be read. */
  readonly slug: string | null;
}

export type FormLayersClient = Pick<MetadataClient, 'layered'>;

async function goingLive(client: FormLayersClient, form: DraftToPublish): Promise<FormGoingLive | null> {
  const unread: FormGoingLive = { name: form.name, slug: null };
  try {
    const layers = await client.layered<FormDoc>('form', form.name, form.packageId ? { packageId: form.packageId } : {});
    const draft = (layers as { draft?: unknown }).draft;
    if (!isDoc(draft)) return unread;
    const sharing = isDoc(draft.sharing) ? { ...draft.sharing, ...form.switches } : undefined;
    const slug = anonymousFormIntakeSlug(sharing);
    if (slug === null) return null;
    let { effective, code } = layers as { effective?: unknown; code?: unknown };
    const base = form.packageId ? customizationBasePackageId(form.packageId) : null;
    if (base) {
      // A customization package that holds no published row of the form: the app's own is served.
      if (!isDoc(effective) || !isDoc(code)) {
        const own = await client.layered<FormDoc>('form', form.name, { packageId: base });
        if (!isDoc(effective)) effective = own.effective;
        if (!isDoc(code)) code = own.code;
      }
      if (formExplicitlyWithdraws(code) !== undefined) return null;
    }
    if (isDoc(effective) && anonymousFormIntakeSlug(effective.sharing) === slug) return null;
    const label = draft.label ?? draft.title;
    return { name: form.name, slug, ...(label !== undefined ? { label } : {}) };
  } catch {
    return unread;
  }
}

/** The forms among `drafts` whose publish opens a closed address, or that could not be read, in their order. */
export async function formsGoingLive(
  client: FormLayersClient,
  drafts: readonly DraftToPublish[],
): Promise<FormGoingLive[]> {
  const read = await Promise.all(drafts.filter((d) => d.type === 'form').map((d) => goingLive(client, d)));
  return read.filter((f): f is FormGoingLive => f !== null);
}
