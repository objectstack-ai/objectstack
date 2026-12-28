// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The sentences a person is shown when a file cannot be previewed, one per
 * preview refusal code, sent as the envelope's `userMessage` beside the
 * diagnostic `message`. Read through the package's one locale reader
 * (`copy-locale.ts`) from the request's `Accept-Language`; a language with no
 * table here is answered in English. None of them names the file, the record
 * or the converter: a refusal answers whoever asked.
 */

import { copyLocaleOf, type CopyLocale } from './copy-locale.js';

/** The preview refusal codes, each registered under `@objectstack/service-storage` (ADR-0112). */
export type PreviewRefusalCode =
  | 'PREVIEW_NOT_CONFIGURED'
  | 'PREVIEW_TYPE_UNSUPPORTED'
  | 'PREVIEW_SOURCE_TOO_LARGE'
  | 'PREVIEW_PASSWORD_PROTECTED'
  | 'PREVIEW_CONVERSION_FAILED'
  | 'PREVIEW_CONVERTER_BUSY'
  | 'PREVIEW_CONVERTER_TIMEOUT'
  | 'PREVIEW_LIMIT_REACHED'
  | 'PREVIEW_CONVERTER_UNREACHABLE'
  /** objectstack#42570 — the redirecting route alone: the copy is being made, so there is no link yet. */
  | 'PREVIEW_GENERATING';

type PreviewCopy = Record<PreviewRefusalCode, string>;

const EN: PreviewCopy = {
  PREVIEW_NOT_CONFIGURED: 'Online preview is not available for this file. Download it to open it.',
  PREVIEW_TYPE_UNSUPPORTED: 'This type of file cannot be previewed. Download it to open it.',
  PREVIEW_SOURCE_TOO_LARGE: 'This file is too large to preview. Download it to open it.',
  PREVIEW_PASSWORD_PROTECTED: 'This file is password-protected and cannot be previewed. Download it to open it.',
  PREVIEW_CONVERSION_FAILED: 'This file could not be converted for preview. Download it to open it.',
  PREVIEW_CONVERTER_BUSY: 'The preview service is busy. Try again in a moment, or download the file.',
  PREVIEW_LIMIT_REACHED: "This month's online previews are used up. Download the file to open it.",
  PREVIEW_CONVERTER_TIMEOUT: 'Preparing the preview took too long. Download the file to open it.',
  PREVIEW_CONVERTER_UNREACHABLE: 'The preview service is not reachable right now. Try again later, or download the file.',
  PREVIEW_GENERATING: 'The preview is being generated. Try again in a few seconds.',
};

const ZH_CN: PreviewCopy = {
  PREVIEW_NOT_CONFIGURED: '此文件暂不支持在线预览，请下载后查看。',
  PREVIEW_TYPE_UNSUPPORTED: '此类型的文件无法预览，请下载后查看。',
  PREVIEW_SOURCE_TOO_LARGE: '文件太大，无法预览，请下载后查看。',
  PREVIEW_PASSWORD_PROTECTED: '此文件受密码保护，无法预览，请下载后查看。',
  PREVIEW_CONVERSION_FAILED: '此文件无法转换为预览，请下载后查看。',
  PREVIEW_CONVERTER_BUSY: '预览服务繁忙，请稍后重试，或下载文件。',
  PREVIEW_LIMIT_REACHED: '本月的在线预览次数已用完，请下载查看。',
  PREVIEW_CONVERTER_TIMEOUT: '生成预览超时，请下载后查看。',
  PREVIEW_CONVERTER_UNREACHABLE: '预览服务暂时无法连接，请稍后重试，或下载文件。',
  PREVIEW_GENERATING: '正在生成预览，请过几秒再试。',
};

const TABLES: Partial<Record<CopyLocale, PreviewCopy>> = { en: EN, 'zh-CN': ZH_CN };

/** The person-facing sentence for a preview refusal, in the caller's language (English when it has no table). */
export function previewRefusalText(code: PreviewRefusalCode, locale: string | undefined): string {
  const key = copyLocaleOf(locale);
  return (key ? TABLES[key] : undefined)?.[code] ?? EN[code];
}
