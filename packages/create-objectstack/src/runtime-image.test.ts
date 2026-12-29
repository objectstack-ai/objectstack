// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// The gate for #9017. `dispatch-gates.mjs` reports "No check family names the
// given paths in its own source" for this surface, so the check farm will not
// catch a regression here — this file is the only thing that will.
//
// Every assertion below therefore runs against SCAFFOLDED OUTPUT, produced with
// the real `copyDir` + `syncObjectStackDeps` + `pinRuntimeImage`, never against
// the template's bytes. Grepping the template for a version string would prove
// nothing about what a user's generated app actually contains — the same class
// of mistake as asserting on a config object instead of what the client
// resolved. The defect being guarded is precisely a disagreement between two
// emitted files, so both have to be read out of a scaffold.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { copyDir } from './template-copy.js';
import { syncObjectStackDeps } from './pkg-utils.js';
import { readResolvedCliVersion, pinRuntimeImage, unpinnedWarning } from './runtime-image.js';

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const blankTemplate = path.join(pkgRoot, 'src', 'templates', 'blank');
const ownVersion = JSON.parse(
  fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8'),
).version;

/** The runtime tag of a scaffolded Dockerfile. */
function runtimeTag(dir: string): string | undefined {
  const line = fs
    .readFileSync(path.join(dir, 'Dockerfile'), 'utf8')
    .split('\n')
    .find((l) => l.startsWith('FROM ghcr.io/objectstack-ai/objectstack:'));
  return line?.split(':').pop()?.trim();
}

/** The `@objectstack/cli` pin of a scaffolded package.json. */
function cliPin(dir: string): string {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  return pkg.devDependencies['@objectstack/cli'];
}

/** Scaffold the blank template the way index.ts does, up to the install. */
function scaffold(dir: string, version: string = ownVersion): void {
  copyDir(blankTemplate, dir, []);
  const pkgPath = path.join(dir, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  pkg.name = 'my-app';
  syncObjectStackDeps(pkg, version);
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
}

/** Plant an installed `@objectstack/cli`, i.e. what `npm install` leaves. */
function installCli(dir: string, version: string): void {
  const cliDir = path.join(dir, 'node_modules', '@objectstack', 'cli');
  fs.mkdirSync(cliDir, { recursive: true });
  fs.writeFileSync(
    path.join(cliDir, 'package.json'),
    JSON.stringify({ name: '@objectstack/cli', version }) + '\n',
  );
}

describe('scaffolded Dockerfile runtime image tag (#9017)', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scaffold-runtime-image-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  describe('with dependencies installed (the default path)', () => {
    // The scaffolder pins every @objectstack/* dep to its OWN version, exactly
    // (no `^`/`~`), so the version an install resolves IS that pin — and the
    // agreement predicate between the two emitted files is equality.
    const resolved = ownVersion;

    beforeEach(() => {
      scaffold(dir);
      installCli(dir, resolved);
      const result = pinRuntimeImage(dir, readResolvedCliVersion(dir)!);
      expect(result.pinned, 'pinRuntimeImage refused the scaffolded Dockerfile').toBe(true);
    });

    // A precondition on the fixture: the planted install is what the emitted
    // exact pin resolves to, so a mismatch below names the scaffolder, never
    // the fixture.
    it('pins @objectstack/cli to the scaffolder\'s exact version, which the install resolves', () => {
      expect(cliPin(dir)).toBe(ownVersion);
      expect(cliPin(dir)).not.toMatch(/^[\^~]/);
      expect(resolved).toBe(cliPin(dir));
    });

    it('pins the FROM tag to the @objectstack/cli the project resolved', () => {
      expect(runtimeTag(dir)).toBe(resolved);
    });

    it('emits a tag equal to the emitted package.json pin', () => {
      const pin = cliPin(dir);
      const tag = runtimeTag(dir)!;
      expect(
        tag,
        `scaffolded Dockerfile pins :${tag} but the scaffolded package.json ` +
          `pins "${pin}" — the generated app would run a runtime image ` +
          'that is not the CLI building its artifact (#9017)',
      ).toBe(pin);
    });

    it('never leaves the floating tag behind', () => {
      expect(runtimeTag(dir)).not.toBe('latest');
    });

    // The whole defect was a comment and a line disagreeing. Pinning the line
    // while leaving an instruction to pin by hand would move the contradiction
    // rather than remove it.
    it('stops instructing a manual pin the scaffolder just performed', () => {
      const dockerfile = fs.readFileSync(path.join(dir, 'Dockerfile'), 'utf8');
      expect(dockerfile).not.toMatch(/pin it to that version/i);
      expect(dockerfile).not.toMatch(/left the tag below unpinned/i);
      expect(dockerfile).not.toMatch(/snapshot/i);
      expect(dockerfile).toMatch(/Pinned at scaffold time/);
    });

    it('leaves the rest of the Dockerfile intact', () => {
      const dockerfile = fs.readFileSync(path.join(dir, 'Dockerfile'), 'utf8');
      expect(dockerfile).toContain('FROM node:24-slim AS build');
      expect(dockerfile).toContain(
        'COPY --from=build --chown=node:node /app/dist/objectstack.json /srv/app/objectstack.json',
      );
      expect(dockerfile).toContain('# ── Runtime: the official ObjectStack runtime image');
      // The build stage's FROM must not be touched by the runtime rewrite.
      expect(dockerfile.match(/^FROM /gm)).toHaveLength(2);
    });
  });

  describe('with --skip-install (no resolved version to pin to)', () => {
    beforeEach(() => {
      scaffold(dir);
    });

    it('has no resolved CLI version to read', () => {
      expect(readResolvedCliVersion(dir)).toBeUndefined();
    });

    // Honest fallback: nothing was resolved, so nothing is pinned — and the
    // comment stays, because the user really does have to pin by hand. It also
    // stays after a failed install and for a snapshot, so it may not say WHY the
    // tag is unpinned, and it must say a snapshot moves to a release first.
    it('keeps `latest` and keeps telling the reader to pin it', () => {
      expect(runtimeTag(dir)).toBe('latest');
      const dockerfile = fs.readFileSync(path.join(dir, 'Dockerfile'), 'utf8');
      expect(dockerfile).toMatch(/left the tag below unpinned/);
      expect(dockerfile).toMatch(/pin it to that version/);
      expect(dockerfile).toMatch(/snapshot \(X\.Y\.Z-next\.YYYYMMDD\.N\) has no image/);
      expect(dockerfile).not.toMatch(/dependencies were not installed/i);
      expect(dockerfile).not.toMatch(/Pinned at scaffold time/);
    });

    // The scaffold-e2e workflow scaffolds with --skip-install and builds the
    // generated Dockerfile against a runtime image it tags with the tag it
    // reads out of that very file. A tag it cannot parse would break that leg,
    // so the unpinned shape has to stay machine-readable too.
    it('leaves a FROM line the e2e can read a tag out of', () => {
      const line = fs
        .readFileSync(path.join(dir, 'Dockerfile'), 'utf8')
        .split('\n')
        .find((l) => l.startsWith('FROM ghcr.io/objectstack-ai/objectstack:'));
      expect(line).toBeDefined();
      expect(
        /^FROM ghcr\.io\/objectstack-ai\/objectstack:[A-Za-z0-9_][A-Za-z0-9_.+-]*$/.test(line!),
      ).toBe(true);
    });
  });

  describe('pinRuntimeImage refusals', () => {
    it('refuses a non-version tag instead of writing garbage', () => {
      scaffold(dir);
      const result = pinRuntimeImage(dir, 'latest');
      expect(result.pinned).toBe(false);
      expect(runtimeTag(dir)).toBe('latest');
    });

    it('reports a missing Dockerfile rather than throwing', () => {
      const result = pinRuntimeImage(dir, '17.0.0');
      expect(result.pinned).toBe(false);
      expect(result.pinned === false && result.reason).toMatch(/no Dockerfile/);
    });

    // The anchor is the FROM line. If a future template edit removes or
    // re-spells it, the pin must report that rather than silently no-op.
    it('reports a missing anchor rather than silently doing nothing', () => {
      scaffold(dir);
      const dockerfile = path.join(dir, 'Dockerfile');
      fs.writeFileSync(
        dockerfile,
        fs
          .readFileSync(dockerfile, 'utf8')
          .replace(/^FROM ghcr\.io.*$/m, 'FROM some-other-registry/objectstack:latest'),
      );
      const result = pinRuntimeImage(dir, '17.0.0');
      expect(result.pinned).toBe(false);
      expect(result.pinned === false && result.reason).toMatch(/no `FROM ghcr\.io/);
    });
  });

  // The tests above call pinRuntimeImage directly, so on their own they would
  // stay green if the scaffolder simply stopped calling it — every user would
  // get `latest` and nothing would go red. index.ts cannot be imported to close
  // that behaviourally (it calls program.parse() at module scope), so its TEXT
  // is asserted, the same compromise template-consistency.test.ts already makes
  // for the skills-install command.
  describe('scaffolder wiring', () => {
    const source = fs.readFileSync(path.join(pkgRoot, 'src', 'index.ts'), 'utf8');

    it('resolves and pins after installing', () => {
      expect(
        source,
        'index.ts no longer reads the resolved CLI version — the scaffolded ' +
          'Dockerfile would keep the floating `latest` tag (#9017)',
      ).toContain('readResolvedCliVersion(targetDir)');
      expect(
        source,
        'index.ts no longer pins the runtime image — the scaffolded Dockerfile ' +
          'would keep the floating `latest` tag (#9017)',
      ).toContain('pinRuntimeImage(targetDir, resolved)');
      expect(
        source,
        'index.ts no longer prints unpinnedWarning — a snapshot would be told to ' +
          'pin an image tag that does not exist',
      ).toContain('printWarning(unpinnedWarning(result, resolved))');
    });

    it('pins only when the install actually succeeded', () => {
      // Without node_modules there is no resolved version, so a pin attempted
      // after a FAILED install would silently do nothing while the comment
      // still promised it had happened.
      expect(source).toMatch(/if \(installed\)[\s\S]{0,400}pinRuntimeImage/);
    });
  });

  // The tests above scaffold with the version this checkout carries, so the
  // shape the NEXT version pass produces is exercised nowhere else until that
  // pass lands. A `cut-rc` pass in pre mode is the case: the scaffolder is
  // `X.Y.Z-rc.N`, and that whole string is the pin.
  describe('with a prerelease scaffolder', () => {
    const prerelease = '18.1.0-rc.2';

    it('pins the prerelease exactly and tags the runtime image with it', () => {
      scaffold(dir, prerelease);
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
      const stack = Object.entries({ ...pkg.dependencies, ...pkg.devDependencies }).filter(
        ([name]) => name.startsWith('@objectstack/'),
      );
      expect(stack.length).toBeGreaterThan(0);
      for (const [name, spec] of stack) expect(spec, name).toBe(prerelease);

      installCli(dir, prerelease);
      const result = pinRuntimeImage(dir, readResolvedCliVersion(dir)!);
      expect(result.pinned).toBe(true);
      expect(runtimeTag(dir)).toBe(cliPin(dir));
    });
  });

  // The daily `next` snapshot goes to npm alone, so its version is a valid tag
  // that no registry holds. The dependencies still take it; the image must not.
  describe('with a `next` snapshot scaffolder', () => {
    const snapshot = '19.1.0-next.20261228.1';

    it('pins the packages to the snapshot and leaves the Dockerfile as the template ships it', () => {
      scaffold(dir, snapshot);
      installCli(dir, snapshot);
      const before = fs.readFileSync(path.join(dir, 'Dockerfile'), 'utf8');

      const resolved = readResolvedCliVersion(dir)!;
      expect(resolved).toBe(snapshot);
      const result = pinRuntimeImage(dir, resolved);

      expect(cliPin(dir)).toBe(snapshot);
      expect(result).toMatchObject({ pinned: false, snapshot: true });
      expect(runtimeTag(dir)).toBe('latest');
      expect(fs.readFileSync(path.join(dir, 'Dockerfile'), 'utf8')).toBe(before);
    });

    it('does not tell the author to pin the snapshot, and still tells any other version to', () => {
      const advice = (version: string) => `pin it to ${version}`;
      expect(
        unpinnedWarning({ pinned: false, snapshot: true, reason: 'no image' }, snapshot),
      ).not.toContain(advice(snapshot));
      expect(unpinnedWarning({ pinned: false, reason: 'no FROM line' }, '19.0.0')).toContain(
        advice('19.0.0'),
      );
    });

    // Only the dated form is a snapshot: everything the stable lane releases
    // gets an image, a pre-mode `-next.N` included.
    it.each(['19.1.0', '19.1.0-rc.0', '18.0.0-next.5'])('still pins %s', (version) => {
      scaffold(dir, version);
      installCli(dir, version);
      expect(pinRuntimeImage(dir, readResolvedCliVersion(dir)!)).toEqual({
        pinned: true,
        tag: version,
      });
      expect(runtimeTag(dir)).toBe(version);
    });
  });

  describe('readResolvedCliVersion', () => {
    it('reads the installed CLI version', () => {
      installCli(dir, '17.4.2');
      expect(readResolvedCliVersion(dir)).toBe('17.4.2');
    });

    it('reads a prerelease, which ghcr publishes as its own exact tag', () => {
      installCli(dir, '18.0.0-rc.3');
      expect(readResolvedCliVersion(dir)).toBe('18.0.0-rc.3');
    });

    it('ignores a version it cannot turn into a tag', () => {
      installCli(dir, 'workspace:*');
      expect(readResolvedCliVersion(dir)).toBeUndefined();
    });
  });
});
