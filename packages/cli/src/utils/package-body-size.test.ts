// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { MAX_INSTALL_BODY_BYTES } from '@objectstack/cloud-connection';
import { DEFAULT_MAX_REQUEST_BODY_BYTES } from '@objectstack/plugin-hono-server';
import {
  SERVER_DEFAULT_BODY_LIMIT, SERVER_INSTALL_BODY_LIMIT, builtSizeNotices, describePackageBody, installSizeNotice, publishSizeNotice,
} from './package-body-size.js';

const MIB = 1024 * 1024;
const sized = (mib: number) => ({ id: 'com.acme.big', hooks: ['x'.repeat(mib * MIB)], docs: ['y'.repeat(MIB)], apps: [] });

describe('[#47976] the size of a package, said before the upload', () => {
  it('names the limits the servers hold', () => {
    expect(SERVER_DEFAULT_BODY_LIMIT).toBe(DEFAULT_MAX_REQUEST_BODY_BYTES);
    expect(SERVER_INSTALL_BODY_LIMIT).toBe(MAX_INSTALL_BODY_BYTES);
  });

  it('gives the size and the largest parts, largest first', () => {
    expect(describePackageBody(sized(3))).toBe('4.0 MiB (hooks 3.0, docs 1.0)');
  });

  it('says nothing of a package every server takes', () => {
    expect(builtSizeNotices(sized(5))).toEqual([]);
  });

  it('install: an older server over 10 MiB, every server over 32 MiB', () => {
    expect(installSizeNotice(sized(12))).toMatch(/^The package to install is 13\.0 MiB \(hooks 12\.0, docs 1\.0\)\. A server older than this CLI may take only 10 MiB/);
    expect(installSizeNotice(sized(33))).toMatch(/A server takes up to 32 MiB/);
  });

  it('publish: over 16 MiB', () => {
    expect(publishSizeNotice(sized(12))).toBeUndefined();
    expect(publishSizeNotice(sized(17))).toBe('The package to publish is 18.0 MiB (hooks 17.0, docs 1.0). ObjectOS Cloud takes up to 16 MiB for one version.');
  });

  it('a build judges each body as its command sends it: a bound action counts once for an install', () => {
    const action = { name: 'big', objectName: 'acme_thing', body: { language: 'js', source: 'x'.repeat(9 * MIB) } };
    const notices = builtSizeNotices({ manifest: { id: 'com.acme.big' }, objects: [{ name: 'acme_thing', actions: [action] }], actions: [action] });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatch(/^The package to publish is 18\.0 MiB/);
  });
});
