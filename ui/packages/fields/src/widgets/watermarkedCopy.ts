/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The watermarked copy of a stored file (objectstack#46319), read from its door
 * (`GET …/storage/files/:id/watermarked`) and saved.
 *
 * The door answers the marked bytes, not a link, so they are read in the page
 * and handed to the browser's download, or to the mobile shell. While the PDF
 * copy of an Office file is being made it answers "generating", and it is asked
 * again as the preview door is. A refusal carries the server's own sentence, in
 * the language the console states; it is shown as it is. ⛔ Nothing here falls
 * back to the original file.
 */

import { getNativeHost, NATIVE_FILE_MAX_BYTES, nativeFileFromBlob, nativeHostCan, nativeOpenFile } from '@object-ui/mobile';

/** A marked copy, read into the page. */
export interface WatermarkedCopy {
  blob: Blob;
  /** The name the server gave it; absent where the browser may not read it (another origin). */
  name?: string;
  /** What a copy made from an Office file's preview leaves out; absent on a whole copy. */
  incomplete?: { pages?: number; sheetRows?: number };
}

/** A refusal. Its message is the server's sentence for the person, empty when it sent none. */
export class WatermarkedCopyRefusal extends Error {}

/** The file name of a `Content-Disposition`, its UTF-8 form first. */
function nameIn(disposition: string | null): string | undefined {
  if (!disposition) return undefined;
  const encoded = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded.trim());
    } catch {
      /* the plain form below */
    }
  }
  return /filename\s*=\s*"([^"]+)"/i.exec(disposition)?.[1];
}

/** `pages=50; sheet-rows=1000` */
function incompleteIn(header: string | null): WatermarkedCopy['incomplete'] {
  if (!header) return undefined;
  const numberOf = (key: string) => {
    const value = new RegExp(`(?:^|;)\\s*${key}=(\\d+)`).exec(header)?.[1];
    return value ? Number(value) : undefined;
  };
  return { pages: numberOf('pages'), sheetRows: numberOf('sheet-rows') };
}

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const stop = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });

/** Read the marked copy at `route`. Rejects with {@link WatermarkedCopyRefusal} when there is none. */
export async function fetchWatermarkedCopy(
  route: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<WatermarkedCopy> {
  const askedAt = Date.now();
  // The console's language, for the sentences and the file name. The console's
  // authenticated fetch states the same; a bare one would state the browser's.
  const language = typeof document === 'undefined' ? '' : document.documentElement.lang;
  for (;;) {
    let res: Response;
    try {
      res = await fetchImpl(route, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal,
        ...(language ? { headers: { 'Accept-Language': language } } : {}),
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw new WatermarkedCopyRefusal('');
    }
    if (res.status === 200) {
      return {
        blob: await res.blob(),
        name: nameIn(res.headers.get('content-disposition')),
        incomplete: incompleteIn(res.headers.get('x-objectstack-incomplete-copy')),
      };
    }
    const body = (await res.json().catch(() => null)) as {
      error?: { userMessage?: string };
      data?: { status?: string; retryAfterSeconds?: number; giveUpAfterSeconds?: number };
    } | null;
    const data = body?.data;
    if (res.status !== 202 || data?.status !== 'generating') throw new WatermarkedCopyRefusal(body?.error?.userMessage ?? '');
    const left = (data.giveUpAfterSeconds ?? 0) * 1000 - (Date.now() - askedAt);
    if (left <= 0) throw new WatermarkedCopyRefusal('');
    await wait(Math.min((data.retryAfterSeconds ?? 2) * 1000, left), signal);
  }
}

/** How long the page keeps the bytes for a download that has begun. */
const KEEP_BYTES_MS = 60_000;

/** Hand the copy to the mobile shell where there is one, else to the browser's download. */
export async function saveWatermarkedCopy(copy: WatermarkedCopy, originalName: string): Promise<void> {
  const name = copy.name ?? originalNameAs(originalName, copy.blob.type);
  if (nativeHostCan(getNativeHost(), 'openFile') && copy.blob.size <= NATIVE_FILE_MAX_BYTES) {
    try {
      if ((await nativeOpenFile(await nativeFileFromBlob(copy.blob, name))).status === 'ok') return;
    } catch {
      /* the browser's way, below */
    }
  }
  const url = URL.createObjectURL(copy.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), KEEP_BYTES_MS);
}

/** The original's name, ending as the copy's type does: an Office file's copy is a PDF. */
function originalNameAs(name: string, type: string): string {
  if (!/^application\/pdf\b/i.test(type) || /\.pdf$/i.test(name)) return name;
  return `${name}.pdf`;
}
