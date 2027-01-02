// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The scaffolded docker-compose.yml, held to what a server needs from it: the
// address people sign in at, and a volume for uploads that the image's user
// can write. The two halves of the volume sit in two files (the mount here, the
// directory that gives it its owner in the Dockerfile), so neither file shows
// that the other still agrees.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { parse as parseYaml } from 'yaml';

const BLANK = path.join(path.dirname(fileURLToPath(import.meta.url)), 'templates', 'blank');
const read = (file: string) => fs.readFileSync(path.join(BLANK, file), 'utf8');

const compose = parseYaml(read('docker-compose.yml')) as {
  services: { app: { environment: Record<string, string>; volumes?: string[] } };
  volumes: Record<string, unknown>;
};
const { app } = compose.services;

/** The runtime stage: everything from the Dockerfile's last `FROM`. */
const runtimeStage = read('Dockerfile').split(/^(?=FROM )/m).at(-1)!;

describe('the scaffolded docker-compose.yml', () => {
  it('requires OS_BASE_URL and names .env when it is missing', () => {
    expect(app.environment.OS_BASE_URL).toMatch(/^\$\{OS_BASE_URL:\?[^}]*\.env[^}]*\}$/);
  });

  it('the README block that writes .env sets OS_BASE_URL', () => {
    const block = /cat > \.env <<EOF\n([\s\S]*?)\nEOF/.exec(read('README.md'));
    expect(block?.[1]).toMatch(/^OS_BASE_URL=http/m);
  });

  it('mounts a named volume over the uploads directory, which the Dockerfile creates as the image user', () => {
    // Local storage writes `./.objectstack/data/uploads` under the image's
    // working directory, /srv/app.
    const mounts = (app.volumes ?? []).map((entry) => entry.split(':'));
    const mount = mounts.find(([, target]) => `/srv/app/.objectstack/data/uploads/`.startsWith(`${target}/`));
    expect(mount, 'no volume covers the uploads directory').toBeDefined();
    const [volume, target] = mount!;
    expect(Object.keys(compose.volumes)).toContain(volume);
    expect(runtimeStage.split('\n')).toContain(`RUN mkdir -p ${target}`);
    // Run as root, the same line would hand the volume to root.
    expect(runtimeStage).not.toMatch(/^USER /m);
  });
});
