// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Studio landing's 「新建应用」 door (objectstack#36748): one confirm
 * creates the package AND its app, so the door the landing calls "New app"
 * ends with an app. It used to open the package form unchanged and stop at a
 * package; the author then had to find 「创建应用」 in the top bar, which saved
 * a draft that opened only after a package publish.
 *
 * Built from the two existing doors, nothing new on the server:
 *
 *   1. before anything is written, {@link NewAppStep.reserve} picks a free
 *      app name (the package's namespace, else `NAMESPACE_app`), read with
 *      the same {@link findTakenIdentifier} every Studio create reads, so a
 *      taken name refuses the whole confirm and writes nothing;
 *   2. the package is created by `PackageFormDialog`'s own `POST`;
 *   3. {@link NewAppStep.create} writes the app as the top bar's Create app
 *      does (a draft under the first-write pin, stated as a create with
 *      `createOnly`), then publishes that one item
 *      (`publishSavedItem`, objectstack#36511): a human-created item is live
 *      at once, so the app opens as soon as the dialog closes. A refused
 *      publish takes back the draft it wrote.
 *
 * objectstack#36963 — that publish is a create's ({@link publishCreated},
 * `If-None-Match: *`): an app another writer published under the name between
 * the draft write and the publish is refused `409 METADATA_CONFLICT`, never
 * replaced, and the refusal says the name is taken
 * ({@link appNameTakenRefusal}), as the draft write's own refusal does.
 *
 * The app is the package's one app, so it is addressed by the package id
 * (ADR-0048 option A) and its navigation starts empty: the package has no
 * objects yet.
 */

import type { MetadataClient } from '@object-ui/data-objectstack';
import { createTakenSentence, findTakenIdentifier } from './StudioPillarKit.js';
import { buildAppSkeleton } from './skeletons.js';
import { publishCreated, publishSavedItem } from './studioSaveBar.js';
import { draftReceiptVersion, isDraftVersionConflict } from '../metadata-admin/DraftConflictDialog.js';
import { translateMetadataType } from '../metadata-admin/i18n.js';
import { withHeldSaveAdvisories } from '../../providers/saveAdvisoryToast.js';

/** What `reserve` answers: a free app name, or the app holding the first candidate. */
export type AppNameReservation = { name: string } | { taken: { name: string; label: string } };

/** The app half of the landing's 「新建应用」 door, handed to `PackageFormDialog`. */
export interface NewAppStep {
  /** A free app name for a package of `namespace`; reads only, writes nothing. */
  reserve(namespace: string): Promise<AppNameReservation>;
  /**
   * Create the package's app under `name` and make it live. Throws on refusal.
   * `description` is the package's own, as the author typed it in the same
   * confirm (objectstack#41095): the app carries it, so Studio · 应用 does not
   * list the one app the dialog made with an empty description.
   */
  create(packageId: string, name: string, label: string, description?: string): Promise<void>;
}

/** The app names tried for a package of `namespace`, in order. */
export function appNameCandidates(namespace: string): string[] {
  const ns = namespace.trim();
  return ns ? [ns, `${ns}_app`] : [];
}

/**
 * objectstack#40125, objectstack#36963 — an app create refused `409
 * METADATA_CONFLICT` (`isDraftVersionConflict`: the code, never the prose) is
 * said in the translated taken-name sentence, never the door's wire text; any
 * other refusal answers `null` and is thrown as it came. Read after the
 * refusal: the draft write's (`createOnly`, the first-write pin) or the
 * publish's (`If-None-Match: *`, or the draft pin when another writer wrote
 * the create's draft since), each a same-name item another writer holds. The
 * sentence names the holder's own label, read from that package as `reserve`
 * reads it, or none when it has no label; never the identifier twice. The
 * console's create-app route says it the same way (`ConsoleCreateAppPage`).
 */
export async function appNameTakenRefusal(
  client: Pick<MetadataClient, 'list' | 'listDrafts'>,
  refusal: unknown,
  name: string,
  packageId: string,
  locale: string,
): Promise<Error | null> {
  if (!isDraftVersionConflict(refusal)) return null;
  const held = await findTakenIdentifier(client, 'app', name, locale, { packageId }).catch(() => null);
  return Object.assign(
    new Error(createTakenSentence('app', translateMetadataType('app', locale, 'App'), held ?? { name, label: '' }, locale)),
    { cause: refusal },
  );
}

export function newAppStep(
  client: Pick<MetadataClient, 'list' | 'listDrafts' | 'save' | 'publish' | 'reset' | 'getDraft'>,
  locale: string,
): NewAppStep {
  return {
    async reserve(namespace) {
      let first: { name: string; label: string } | null = null;
      for (const name of appNameCandidates(namespace)) {
        const taken = await findTakenIdentifier(client, 'app', name, locale);
        if (!taken) return { name };
        first ??= taken;
      }
      return { taken: first ?? { name: namespace, label: namespace } };
    },
    // objectstack#43060 — the draft's advisory findings wait for the publish: a
    // refusal (thrown) drops them, never "Saved" beside it.
    create: (packageId, name, label, description) =>
      withHeldSaveAdvisories({ type: 'app', name }, async () => {
        // The first-write pin refuses a draft that landed since `reserve`;
        // objectstack#40125 — and the save states it is a create
        // (`createOnly`), so a name the package holds PUBLISHED is refused too,
        // not overwritten by the skeleton's publish below. Said in the
        // translated taken-name sentence, never the door's wire text.
        let receipt: unknown;
        try {
          const text = description?.trim();
          const body = { ...buildAppSkeleton(name, label), ...(text ? { description: text } : {}) };
          receipt = await client.save('app', name, body, {
            mode: 'draft',
            packageId,
            ifNoneMatch: '*',
            createOnly: true,
            surface: 'studio',
          });
        } catch (err) {
          throw (await appNameTakenRefusal(client, err, name, packageId, locale)) ?? err;
        }
        // objectstack#37440 — the publish is pinned to the draft this create wrote (its receipt);
        // objectstack#36963 — and `If-None-Match: *`, so an app published under the name
        // since the draft write is refused, not replaced. Refused, the create's own
        // draft is taken back (the discard pinned to the same receipt).
        const live = await publishSavedItem(
          client,
          { type: 'app', name, packageId, draftVersion: draftReceiptVersion(receipt) },
          false,
          publishCreated,
        );
        if (!live.ok) {
          const error = 'error' in live ? live.error : new Error(`app/${name}: not published`);
          throw (await appNameTakenRefusal(client, error, name, packageId, locale)) ?? error;
        }
      }, () => true),
  };
}
