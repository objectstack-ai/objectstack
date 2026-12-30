// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { FileReferenceLogger } from './file-reference-lifecycle.js';

/**
 * What a failing i18n service cost the anonymous-write file refusal: the
 * service itself could not be read, it could not say which locales it holds, or
 * the refused fields' labels could not be translated from what it holds.
 */
export type RefusalI18nFault = 'service' | 'locales' | 'labels';

const FAULT_CONSEQUENCE: Readonly<Record<RefusalI18nFault, string>> = {
  service:
    'the i18n service could not be read, so the refusal names each field by its declared label and takes no deployment override',
  locales:
    'the i18n service could not list its locales, so the sentence is asked for in the requested language as sent',
  labels:
    'the field labels could not be translated from the i18n service, so the refusal names each field by its declared label',
};

export type RefusalI18nFaultLog = (fault: RefusalI18nFault, error: unknown) => void;

/**
 * Reports a failing i18n service behind the anonymous-write file refusal. The
 * refusal is still answered, so without this line nothing says why it came out
 * in the wrong language.
 *
 * `warn`: a functional degradation, no data is lost. Once per fault for each
 * returned log (one per hook installation), because an anonymous caller can
 * repeat the refused write. The line carries the service's error and nothing of
 * the request: no value, no locale tag, no header.
 */
export function refusalI18nFaultLog(logger: Pick<FileReferenceLogger, 'warn'>): RefusalI18nFaultLog {
  const reported = new Set<RefusalI18nFault>();
  return (fault, error) => {
    if (reported.has(fault)) return;
    reported.add(fault);
    logger.warn(
      `[storage] anonymous-write file refusal: ${FAULT_CONSEQUENCE[fault]} ` +
        `(${(error as Error)?.message ?? error}). Reported once.`,
    );
  };
}
