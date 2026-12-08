/**
 * The reads behind the audit browser's Record-column words (objectstack#40300;
 * the rule is `auditRecordWords.ts`). For one page of rows, at most:
 *
 *  - one settings manifest list (`GET /api/settings`), when a row is about a
 *    setting, read once per page mount;
 *  - one `find` per object for the target records a row's words need
 *    (`needsRecordRead`), as the viewer, by id;
 *  - one catalog list per registry type (`permission`, `position`) a grant row
 *    names, read once per page mount.
 *
 * A read that fails leaves its rows on the pointer cell. The effect keys on
 * the rows' ids, never on a memoised identity (ui/AGENTS.md #10).
 */

import { useEffect, useMemo, useState } from 'react';
import { extractRecords } from '@object-ui/core';
import { useObjectTranslation } from '@object-ui/i18n';
import { listSettingsManifests } from '../settings/api';
import { resolveSettingsText } from '../settings/useSettingsLabel';
import type { SettingsManifest } from '../settings/types';
import {
  MEMBER_OBJECT,
  NAMED_GRANT_OBJECTS,
  SETTINGS_SUBJECT_OBJECTS,
  auditSubjectWords,
  needsRecordRead,
  recordKey,
  type AuditSubjectRow,
} from './auditRecordWords';

interface WordsSource {
  find?: (objectName: string, params?: Record<string, unknown>) => Promise<unknown>;
  listMetadataItems?: (type: string) => Promise<Array<{ name: string; label?: string }>>;
}

type Row = AuditSubjectRow & { id?: string };

/** The words for each row id, `null` where the pointer cell stays. */
export function useAuditSubjectWords(
  rows: readonly Row[],
  source: WordsSource | null | undefined,
  objectDefOf: (name: string) => unknown,
): ReadonlyMap<string, string> {
  const { t, i18n } = useObjectTranslation();
  const [manifests, setManifests] = useState<readonly SettingsManifest[] | undefined>(undefined);
  const [records, setRecords] = useState<ReadonlyMap<string, Record<string, unknown>>>(new Map());
  const [catalogLabels, setCatalogLabels] = useState<Record<string, ReadonlyMap<string, string>>>({});

  // The primitives the reads depend on: which rows, and which reads they need.
  const rowsKey = rows.map((r) => `${r.id}:${r.object_name}:${r.record_id}`).join('|');
  const wantsSettings = rows.some((r) => SETTINGS_SUBJECT_OBJECTS.has(r.object_name ?? ''));
  const registries = [...new Set(rows.map((r) => NAMED_GRANT_OBJECTS[r.object_name ?? '']?.registry).filter(Boolean))]
    .sort()
    .join(',');

  useEffect(() => {
    if (!wantsSettings || manifests !== undefined) return;
    let live = true;
    listSettingsManifests().then(
      (answer) => live && setManifests(Array.isArray(answer?.manifests) ? answer.manifests : []),
      () => live && setManifests([]),
    );
    return () => {
      live = false;
    };
  }, [wantsSettings, manifests]);

  useEffect(() => {
    if (!registries || typeof source?.listMetadataItems !== 'function') return;
    let live = true;
    for (const type of registries.split(',')) {
      if (catalogLabels[type]) continue;
      source.listMetadataItems(type).then(
        (items) => {
          if (!live) return;
          const labels = new Map<string, string>();
          for (const item of items ?? []) if (item?.name && item.label) labels.set(item.name, item.label);
          setCatalogLabels((prev) => ({ ...prev, [type]: labels }));
        },
        () => live && setCatalogLabels((prev) => ({ ...prev, [type]: new Map() })),
      );
    }
    return () => {
      live = false;
    };
    // `catalogLabels` is read for "already loaded" only; the effect keys on the types.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registries, source]);

  useEffect(() => {
    if (typeof source?.find !== 'function') return;
    const byObject = new Map<string, Set<string>>();
    for (const r of rows) {
      if (!needsRecordRead(r) || !r.object_name || !r.record_id) continue;
      const ids = byObject.get(r.object_name) ?? new Set<string>();
      ids.add(r.record_id);
      byObject.set(r.object_name, ids);
    }
    if (byObject.size === 0) return;
    let live = true;
    Promise.all(
      [...byObject].map(async ([object, ids]) => {
        try {
          const answer = await source.find!(object, { $filter: { id: { $in: [...ids] } }, $top: ids.size });
          return (extractRecords(answer) as Array<Record<string, unknown>>).map((row) => [object, row] as const);
        } catch {
          return [];
        }
      }),
    ).then((lists) => {
      if (!live) return;
      const next = new Map<string, Record<string, unknown>>();
      for (const [object, row] of lists.flat()) if (row?.id != null) next.set(recordKey(object, String(row.id)), row);
      setRecords(next);
    });
    return () => {
      live = false;
    };
    // Keyed on the rows' ids (`rowsKey`), never on the array's identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowsKey, source]);

  return useMemo(() => {
    const out = new Map<string, string>();
    const translateSetting = (namespace: string, suffix: string, fallback: string): string =>
      resolveSettingsText(i18n, t, namespace, suffix, fallback) ?? fallback;
    for (const r of rows) {
      if (!r.id) continue;
      const words = auditSubjectWords(r, { manifests, translateSetting, records, catalogLabels, objectDefOf });
      if (words) out.set(r.id, words);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowsKey, manifests, records, catalogLabels, i18n?.language, objectDefOf(MEMBER_OBJECT)]);
}
