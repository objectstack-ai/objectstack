// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ReportConfigPanel — the runtime ReportView's right-rail "report editor",
 * for a joined or pre-dataset report (the shapes the report builder does not
 * draw, `opensInBuilder`).
 *
 * MIGRATED: this panel hosts the studio's spec-driven
 * {@link ReportDefaultInspector} instead of the legacy
 * `buildReportSchema` / `ConfigPanelRenderer` engine in `plugin-report`, so the
 * runtime and the metadata studio share ONE report-editing surface. The
 * inspector renders the report config fields straight from `@objectstack/spec`
 * (`reportForm` / `ReportSchema`) plus a curated type / dataset / values /
 * rows layer (ADR-0021 single-form).
 *
 * It lives in `app-shell` (next to the studio inspector) rather than in
 * `plugin-report`: `app-shell` depends on `plugin-report`, so hosting the
 * inspector here avoids the circular import a plugin-side panel would need.
 *
 * The Report document is FLAT (label / dataset / type / values / rows / … at
 * the top level), so — unlike the View migration — no shape adapter is
 * required: the report config IS the inspector draft.
 *
 * objectstack#39374 — the panel is drawn only inside the shell's design mode,
 * over the report as staged there (`useReportInPageEdit`): every edit is
 * staged with the mode, and the panel has no Save, Cancel, Close or draft bar
 * of its own. The mode's bar is the one Save/Cancel; its 「Cancel」 ends the
 * edit and the panel with it.
 */

import * as React from 'react';
import { useObjectTranslation } from '@object-ui/i18n';
import { ReportDefaultInspector } from './metadata-admin/inspectors/ReportDefaultInspector.js';
import { useLabelLanguage } from './metadata-admin/inspectors/servedLabel.js';
import { useMetadataLocale } from './metadata-admin/i18n.js';
import { shownReportTexts, useServedReportText, writtenReportTexts } from './studio-design/servedReportText.js';

export interface ReportConfigPanelProps {
  /** Whether the panel is drawn. */
  open: boolean;
  /** The report as staged with the design mode (flat spec Report document). */
  draft: Record<string, any> | null;
  /** An inspector edit: the host stages it with the mode, and the page's preview follows. */
  onPatch: (patch: Record<string, unknown>) => void;
  /** No edit is taken (the mode is saving). */
  readOnly?: boolean;
  /** objectstack#43802 — in which language a name typed here shows, said under the panel's heading. */
  languageNote?: string | null;
  /**
   * objectstack#43802 — the Save writes a name typed outside the source language
   * as its translation: the description and a joined report's block names are
   * then shown and edited in the session's language, as the name is.
   */
  namesTranslated?: boolean;
}

export function ReportConfigPanel({ open, draft, onPatch, readOnly = false, languageNote = null, namesTranslated = false }: ReportConfigPanelProps) {
  const { t } = useObjectTranslation();
  const locale = useMetadataLocale();
  const language = useLabelLanguage(locale);
  const served = useServedReportText();
  // The name box pairs its text itself (the inspector); the form below it draws the rest as it is handed.
  const shown = React.useMemo(
    () => (draft && namesTranslated ? shownReportTexts(draft, served, language) : draft),
    [draft, namesTranslated, served, language],
  );
  const patch = (next: Record<string, unknown>) =>
    onPatch(draft && namesTranslated ? writtenReportTexts(draft, next, served, language) : next);

  if (!open || !shown) return null;

  // The panel's name — its visible heading and the accessible name of the
  // `role="complementary"` landmark — is `report.editor.panelTitle`. It was
  // once `report.editor.title`, the label of the report's Title *field*, which
  // titled the panel "Title" and announced the landmark as "Title"
  // (objectui#4118). That key no longer exists: `report.editor` was cut to this
  // one key when the hand-rolled editor form it labelled was replaced by the
  // spec-driven inspector below (objectui#4145), so the wrong-slot borrow is
  // now unavailable rather than merely discouraged. Both slots keep the same
  // string on purpose, so the landmark's spoken name matches the heading a
  // sighted user reads.
  return (
    <aside
      className="hidden sm:flex w-[440px] shrink-0 flex-col border-l bg-background h-full"
      data-testid="report-config-panel"
      role="complementary"
      aria-label={t('report.editor.panelTitle', { defaultValue: 'Edit report' })}
    >
      <div className="shrink-0 border-b px-4 py-2.5">
        <div className="text-sm font-medium truncate">
          {t('report.editor.panelTitle', { defaultValue: 'Edit report' })}
        </div>
        {/* In the header, so it stays in sight beside the blocks further down. */}
        {languageNote && (
          <p role="note" className="mt-1 text-2xs leading-snug text-muted-foreground" data-testid="report-edit-language-note">
            {languageNote}
          </p>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <ReportDefaultInspector
          type="report"
          name={typeof shown.name === 'string' ? shown.name : ''}
          draft={shown}
          readOnly={readOnly}
          locale={locale}
          onPatch={patch}
        />
      </div>
    </aside>
  );
}
