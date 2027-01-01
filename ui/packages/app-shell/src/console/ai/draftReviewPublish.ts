// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The chat draft review card's Publish (`DraftReviewCard`'s `onPublishDraft`):
 * one listed draft made live by the person who clicked, through the same item
 * publish Studio's Save takes (`publishDetailSave`), pinned to the version the
 * turn saved.
 *
 * Invariants:
 *  - The publish names the draft's package (`?package=`) and sends the row's
 *    `version` as the body's `draftVersion`
 *    (`PublishMetaItemRequestSchema.draftVersion`): a draft another writer
 *    changed after the turn is refused `409 METADATA_CONFLICT` and nothing is
 *    published on that writer's behalf. A row with no `version` is never sent:
 *    an unpinned publish would promote whatever draft is pending, not the one
 *    the card shows.
 *  - The draft is the assistant's, pending before the click, so a refusal
 *    never takes it back (`hadDraft` true): it stays listed under Changes.
 *  - A form draft whose publish opens a public address asks first
 *    (objectstack#47493); answered no, nothing is sent and the row offers
 *    Publish again (`cancelled`).
 *  - The refusal is the platform's, carried to the card with its code and
 *    sentence (a member who may not publish sees `PERMISSION_DENIED`), never
 *    replaced or hidden.
 */

import { useCallback, type ReactElement } from 'react';
import type { DraftReviewItemParsed } from '@objectstack/spec/ai';
import type { MetadataClient } from '@object-ui/data-objectstack';
import type { DraftReviewPublishResult } from '@object-ui/plugin-chatbot';
import { usePublicFormLiveQuestion } from '../../preview/PublicFormLiveQuestion.js';
import { publishDetailSave } from '../../views/metadata-admin/detailSaveAtOnce.js';
import { isDraftVersionConflict } from '../../views/metadata-admin/draftVersionGuard.js';
import { useMetadataClient } from '../../views/metadata-admin/useMetadata.js';

/** The refusal as the card shows it: the platform's code and sentence, when it stated them. */
function refusalOf(error: unknown): DraftReviewPublishResult {
  const raw = error as { code?: unknown; message?: unknown } | null | undefined;
  return {
    kind: 'refused',
    ...(typeof raw?.code === 'string' && raw.code ? { code: raw.code } : {}),
    ...(typeof raw?.message === 'string' && raw.message ? { message: raw.message } : {}),
  };
}

/** Publish one row of the review card, pinned to its saved version (see the module docblock). */
export async function publishReviewedDraft(
  client: Pick<MetadataClient, 'publish' | 'reset' | 'getDraft'>,
  draft: DraftReviewItemParsed,
): Promise<DraftReviewPublishResult> {
  if (!draft.version) {
    // Never sent unpinned; the card offers no Publish on such a row.
    return { kind: 'refused' };
  }
  const outcome = await publishDetailSave(
    client,
    { type: draft.type, name: draft.name, packageId: draft.package, draftVersion: draft.version },
    true,
  );
  if (outcome.kind === 'published') return { kind: 'published' };
  if (outcome.kind === 'refused' && isDraftVersionConflict(outcome.error)) return { kind: 'conflict' };
  return outcome.kind === 'refused' ? refusalOf(outcome.error) : { kind: 'refused' };
}

/** The review card's `onPublishDraft`, on the app's metadata client, and the question it asks: the caller draws `dialog`. */
export function useDraftReviewPublish(): {
  publish: (draft: DraftReviewItemParsed) => Promise<DraftReviewPublishResult>;
  dialog: ReactElement;
} {
  const client = useMetadataClient();
  const { confirm, dialog } = usePublicFormLiveQuestion();
  const publish = useCallback(
    async (draft: DraftReviewItemParsed): Promise<DraftReviewPublishResult> => {
      const agreed = await confirm(client, [{ type: draft.type, name: draft.name, packageId: draft.package }]);
      return agreed ? publishReviewedDraft(client, draft) : { kind: 'cancelled' };
    },
    [client, confirm],
  );
  return { publish, dialog };
}
