// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { Command, Flags } from '@oclif/core';
import chalk, { chalkStderr } from 'chalk';
import { spawn, spawnSync } from 'child_process';
import crypto from 'crypto';
import dotenvFlow from 'dotenv-flow';
import fs from 'fs';
import path from 'path';
import { printHeader, printKV, printStep, printError } from '../utils/format.js';
import { makeDirectorySync } from '../utils/make-directory.js';
import { redirectStdoutToStderr } from '../utils/json-stdout.js';
import { redactConnectionUrl } from '../utils/connection-display.js';
import {
  describeDeclaredDefaultSource,
  describeLocalFileOf,
  printDatabaseRows,
  readDeclaredDefaultOfArtifact,
  type DeclaredDefault,
} from '../utils/declared-default-database.js';
import { databaseDriverFlag } from '../utils/database-driver-flag.js';
import { childEnvWithResolvedArtifact } from '../utils/internal-artifact-channel.js';
// THE artifact precedence, written once (#21501) — shared with `dev`, and with
// the `serve` child this command spawns. ⛔ No rung of it is restated here.
import {
  CONVENTIONAL_ARTIFACT_RELATIVE_PATH,
  cwdConfigJoinsBoot,
  resolveArtifactBootSource,
} from '../utils/artifact-precedence.js';
import { replaceWithSmallSupervisor, superviseServe } from '../utils/start-supervisor.js';
import { readEnvWithDeprecation } from '@objectstack/types';
import { writeAuthSecretFileChannel } from '../utils/internal-auth-secret-channel.js';
import {
  ceremonyDatabaseUrl,
  writeCeremonyConnectionChannel,
  writeCeremonyDatabaseChannel,
} from '../utils/internal-ceremony-database-channel.js';
import { writeDefaultDatasourceChannel, writeProjectDatabaseChannel } from '../utils/internal-default-datasource-channel.js';
import { applyCryptoKeyFileChannel } from '../utils/internal-crypto-key-file-channel.js';
import { resolveStartHome } from '../utils/start-home.js';
// The ONE port contract, shared with `dev` and with the `serve` child this
// command spawns (#12673). ⛔ Nothing about ports is declared in this file —
// no range, no reader, no wording; a second copy of the bound is exactly what
// #12620 and #12662 protected against.
import { describePortSource, parseRequestedPort, formatInvalidPortNotice, portFlagEnv } from '../utils/port-contract.js';
import type { ResolvedProjectDatabaseUrl } from '@objectstack/runtime';

/**
 * `objectstack start` — zero-config quick boot.
 *
 * Four escalating modes, picked automatically:
 *
 *   1. **Empty boot** (no artifact, no config in cwd)
 *      Boots a bare kernel with the Console mounted at `/_console/`. The
 *      user can then browse the marketplace and install apps into the
 *      home directory at runtime. Perfect for "I just want to try it".
 *
 *   2. **Project boot** (`objectstack.config.ts` in cwd)
 *      Auto-compiles the project config to `./dist/objectstack.json`
 *      (if no fresher artifact exists) and boots from it. The home
 *      directory defaults to **`<cwd>/.objectstack`** so the project's
 *      sqlite database, uploads and runtime cache stay alongside the
 *      project source rather than in `~/.objectstack`.
 *
 *   3. **Artifact boot** (an `objectstack.json` is reachable)
 *      Boots from the compiled artifact, same as today.
 *
 *   4. **Explicit overrides** (`--artifact`, `--database`, ...)
 *      Highest precedence — the user is in control.
 *
 * The HOME directory layout:
 *   - With a project config in cwd → `<cwd>/.objectstack` (project-local).
 *   - Without a project config     → `~/.objectstack` (global, shared
 *     across `os start` invocations from any directory).
 *   - Always overridable with `--home` or `$OS_HOME`.
 */
export default class Start extends Command {
  static override description = 'Quick-start an ObjectStack server (auto-falls back to an empty kernel with the Console + marketplace when no artifact is present)';

  static override examples = [
    '<%= config.bin %> start',
    '<%= config.bin %> start --home ~/my-objectstack',
    '<%= config.bin %> start --artifact ./build/myapp.json',
    '<%= config.bin %> start --artifact https://cdn.example.com/app.json --port 8080',
    {
      // #8368: artifact-pinned boot. One env var names the app; the integrity
      // pin is SRI-style INSIDE the fragment (a fragment is client-side by
      // standard and never sent to the artifact host), so there is no second
      // variable to keep in sync with the first.
      command: 'OS_ARTIFACT_URL="https://cdn.example.com/hotcrm-2.2.2.json#sha256=<64 hex chars>" <%= config.bin %> start',
      description: 'Boot a published artifact by reference, content-hash verified before boot',
    },
    '<%= config.bin %> start --database file:./data/prod.db',
    '<%= config.bin %> start --database postgres://user:pass@host:5432/mydb',
    {
      // #5602: `libsql://` IS inferred and built — through the OPTIONAL package
      // `@objectstack/driver-turso`, which the CLI does not bundle (it drags
      // `@libsql/client`). Without it installed the boot fails loudly with this
      // exact install command; it never degrades to SQLite. The note belongs in
      // the example because copy-pasting this line is precisely how an operator
      // meets the requirement.
      command: '<%= config.bin %> start --database libsql://my-db.turso.io --database-auth-token $TURSO_TOKEN',
      description: 'Turso / libSQL — requires the optional driver package: npm install @objectstack/driver-turso',
    },
    '<%= config.bin %> start --no-ui',
  ];

  static override flags = {
    // Server
    port: Flags.integer({ char: 'p', description: 'Port to listen on, default 3000 (overrides $OS_PORT; $PORT is the legacy alias)' }),
    ui: Flags.boolean({
      description: 'Mount the Console portal at /_console/ (default: true so you can install marketplace apps)',
      default: true,
      allowNo: true,
    }),
    verbose: Flags.boolean({ char: 'v', description: 'Verbose output (shortcut for --log-level debug)' }),
    'log-level': Flags.string({
      description: 'Kernel logger level forwarded to `serve` (overrides $OS_LOG_LEVEL / $LOG_LEVEL; default `warn`). One of: debug | info | warn | error | fatal | silent.',
      options: ['debug', 'info', 'warn', 'error', 'fatal', 'silent'],
    }),

    // Home directory — where persistent runtime state lives.
    home: Flags.string({
      description: 'Home directory for persistent state (default <cwd>/.objectstack when an objectstack.config.ts is present, otherwise ~/.objectstack; overrides $OS_HOME)',
    }),

    // Artifact source
    artifact: Flags.string({
      char: 'a',
      description: 'Path or http(s):// URL to the compiled objectstack.json (overrides $OS_ARTIFACT_URL and $OS_ARTIFACT_PATH; auto-detected from ./dist/objectstack.json or <home>/dist/objectstack.json; when an objectstack.config.ts is present and no artifact exists, it is compiled automatically)',
    }),

    compile: Flags.boolean({
      description: 'Force-compile objectstack.config.ts → dist/objectstack.json before booting (auto when artifact is missing). Ignored when --artifact is set.',
      default: false,
      allowNo: true,
    }),

    // Project identity
    'environment-id': Flags.string({
      description: 'Environment identifier (overrides $OS_ENVIRONMENT_ID, default env_local)',
    }),

    // Storage
    database: Flags.string({
      char: 'd',
      description: 'Database URL: file:./db.sqlite | :memory: | libsql://... | postgres://... | mongodb://... (overrides $OS_DATABASE_URL; defaults to file:<home>/data/objectstack.db)',
    }),
    // Choices AND the enumerated list in the description come from the shared
    // driver table in `@objectstack/spec` (#6969) — this command states no driver
    // vocabulary of its own. See `utils/database-driver-flag.ts` for which column
    // is read and why the contract-only spellings must not be offered;
    // `database-driver-allowlist.pin.test.ts` (#6860) pins the agreement with
    // `resolveStorageDefinition`.
    'database-driver': databaseDriverFlag('Force driver kind when URL is ambiguous'),
    'database-auth-token': Flags.string({
      description: 'Auth token for libsql/Turso connections (overrides $OS_DATABASE_AUTH_TOKEN / $TURSO_AUTH_TOKEN)',
    }),

    // Authentication
    'auth-secret': Flags.string({
      description: 'Secret for @objectstack/plugin-auth — required to mount /api/v1/auth/* (overrides $AUTH_SECRET; without it auth is silently skipped)',
    }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(Start);

    // ── stdout belongs to the protocol, never to diagnostics (#7915) ──
    // `start` is a supervisor: it prints a header, a few resolved values and a
    // progress line, then spawns `serve` with INHERITED stdio. So its own
    // stdout is the same fd the child's stdio MCP transport writes JSON-RPC
    // frames to — and this is the invocation the stdio docs name
    // (`OS_MCP_STDIO_ENABLED=true OS_MCP_STDIO_API_KEY=osk_… os start`).
    // Everything on that fd from this process is a diagnostic, so it goes to
    // stderr, unconditionally, for the same reasons spelled out at the top of
    // `serve.run()`. The child installs the same policy for itself.
    redirectStdoutToStderr();
    // Colour follows the destination stream — see the same line in `serve`.
    chalk.level = chalkStderr.level;

    // Load .env files following Vite/Next.js convention (mirrors `serve`).
    // Loaded BEFORE any env lookups so OS_DATABASE_URL/OS_HOME/AUTH_SECRET
    // from `.env`, `.env.production`, `.env.local`, etc. are picked up.
    const mode = process.env.NODE_ENV === 'test' ? 'test'
      : (process.env.NODE_ENV || 'production');
    dotenvFlow.config({ node_env: mode, silent: true });

    printHeader('ObjectStack');

    // ── Project mode detection ─────────────────────────────────────
    // If the cwd contains an `objectstack.config.ts`, treat the cwd as
    // the project root: the home directory defaults to project-local
    // (./.objectstack) and the config is compiled to ./dist/objectstack.json
    // automatically when no artifact is available.
    const cwd = process.cwd();
    const projectConfigPath = path.resolve(cwd, 'objectstack.config.ts');
    const hasProjectConfig = fs.existsSync(projectConfigPath);

    // ── Home directory ──────────────────────────────────────────────
    // Priority: --home > $OS_HOME > <cwd>/.objectstack (project mode)
    //         > ~/.objectstack (global mode)
    const homeDir = resolveStartHome(flags.home, { hasProjectConfig, cwd });
    try {
      // Bounded (#23858): a home that can never be made — a name under
      // `/proc` — is refused here, at once, with the OS's code and the path.
      // Node's recursive mkdir looped on it in this process, printing nothing.
      makeDirectorySync(path.join(homeDir, 'data'));
    } catch (err: any) {
      printError(`Cannot create home directory at ${homeDir}: ${err?.message ?? err}`);
      process.exit(1);
    }

    // ── Artifact resolution ────────────────────────────────────────
    // Through THE precedence (`utils/artifact-precedence.ts`, #21501) — the
    // one `dev` resolves through too. This command prints exactly its answer
    // and hands exactly its answer down, and the `serve` child boots exactly
    // that: an explicitly named artifact outranks a cwd `objectstack.config.ts`
    // there as well as here.
    //
    // The answer travels on the CLI's own `OS_INTERNAL_ARTIFACT_PATH` channel,
    // never on `OS_ARTIFACT_PATH`, so an `OS_ARTIFACT_PATH` visible to a
    // downstream `objectstack.config.ts` means an operator set it. See
    // `utils/internal-artifact-channel.ts`. Every read of the operator's
    // variables here is a read of the PARENT's environment: this command never
    // mutates `process.env`, it composes a separate child env.
    //
    // ── Artifact-pinned boot (#8368) ────────────────────────────────
    // `OS_ARTIFACT_URL` names a published artifact by reference. `start` does
    // NOT resolve it — `serve` does, once, and owns the fetch, the `#sha256=`
    // verification, the protocol handshake and the migration gate. All `start`
    // does is get out of the way: no local lookup, no auto-compile, and no
    // resolved-artifact channel or OS_BOOT_EMPTY in the child env that would
    // contradict the reference. The variable itself is inherited by the child.
    // An explicit `--artifact` outranks the reference, and the channel helper
    // REMOVES the variable from the child env when it sends that answer —
    // leaving both set would hand `serve` two answers and let it pick.
    const bootSource = resolveArtifactBootSource({ flag: flags.artifact, env: process.env, cwd, homeDir });
    const artifactUrl = bootSource.kind === 'reference' ? bootSource.url : undefined;
    let artifactSource: { path: string; display: string } | undefined =
      bootSource.kind === 'resolved' ? { path: bootSource.path, display: bootSource.display } : undefined;

    // The last rung: no artifact rung answered, so the cwd config IS the
    // source — compiled to its conventional path so `os start` works on a fresh
    // clone without a separate `os build`. `--compile` forces that rebuild over
    // a conventionally located artifact too, never over a NAMED one
    // (`--artifact`, `OS_ARTIFACT_URL`, `OS_ARTIFACT_PATH`).
    const artifactNamed = bootSource.kind === 'reference'
      || (bootSource.kind === 'resolved' && (bootSource.rung === 'flag' || bootSource.rung === 'env-path'));
    const shouldAutoCompile = hasProjectConfig
      && !artifactNamed
      && (flags.compile || bootSource.kind === 'unresolved');

    if (shouldAutoCompile) {
      const outputPath = path.resolve(cwd, CONVENTIONAL_ARTIFACT_RELATIVE_PATH);
      printStep('Compiling objectstack.config.ts → dist/objectstack.json...');
      const binPath = process.argv[1];
      // ── stdin belongs to the protocol, never to the compile step (#24002) ──
      // This command's stdin is the stdio MCP transport's input once the
      // `serve` child below starts it, and an MCP client writes `initialize`
      // the moment it spawns `os start` — before this one-shot child runs.
      // Inherited, the child's argument parser read that pending line as its
      // missing `config` positional (oclif's `tryStdin`), so the compile failed
      // on "Config file not found: …/{"jsonrpc":"2.0",…}" and `initialize` was
      // consumed before any transport existed. The compile reads no input, so
      // it gets none: `'ignore'` keeps every byte in the pipe for `serve`.
      //
      // ── stdout belongs to the protocol, the compile step included (#24192) ──
      // `redirectStdoutToStderr()` above patches `process.stdout.write` in
      // THIS process only; a child handed `'inherit'` writes to the raw fd 1,
      // the fd the `serve` child's stdio transport writes JSON-RPC frames to.
      // Measured on a first run with the transport enabled: the compile's 24
      // progress lines (`◆ Compile`, `✓ Build complete`, `Artifact: …`) reached
      // the client ahead of the `initialize` answer. So the child's stdout is
      // this process's stderr (fd 2), where the header above already goes —
      // unconditionally, for the reason the top of `run()` gives: everything
      // this supervisor prints is a diagnostic, stdio transport or not.
      // Pinned by `test/start-stdio-stdout-purity.integration.test.ts`.
      const compileResult = spawnSync(
        process.execPath,
        [binPath, 'compile', '--output', outputPath],
        { stdio: ['ignore', 2, 'inherit'], env: process.env },
      );
      if (compileResult.status !== 0) {
        // Neutral wording, never a classification (ruling record 6998194814).
        printError('objectstack.config did not load or compile — the reason is printed above; fix it before starting the server');
        console.error(chalk.yellow('  Hint: run `objectstack start --artifact <path>` to skip the compile step.'));
        process.exit(1);
      }
      artifactSource = {
        path: outputPath,
        display: path.relative(cwd, outputPath),
      };
    }

    // ── Database resolution ─────────────────────────────────────────
    // The ONE shared resolution (#6469) — `os dev` / `os start` / `os migrate`
    // land on the same URL for the same project directory. Priority:
    // --database > $OS_DATABASE_URL / $DATABASE_URL / $TURSO_DATABASE_URL >
    // config-declared default datasource > file:<home>/data/objectstack.db
    // (legacy dev.db / standalone.db still compat-read, with a loud notice).
    // A spelling of the retired in-memory engine in $OS_DATABASE_DRIVER is
    // refused by the resolution itself, before any of these rungs, so this
    // command never prints a Database row for a store its child would refuse.
    const resolvedDb = await resolveStartDatabase({
      databaseFlag: flags.database,
      databaseDriverFlag: flags['database-driver'],
      env: process.env,
      homeDir,
      projectRoot: cwd,
      artifactPath: artifactSource?.path,
    });
    if (resolvedDb.notice) {
      console.log(chalk.yellow(`  ⚠ ${resolvedDb.notice}`));
    }
    const databaseUrl = resolvedDb.url;

    const environmentId = flags['environment-id']
      ?? process.env.OS_ENVIRONMENT_ID
      ?? 'env_local';

    // ── Auth secret ─────────────────────────────────────────────────
    // Priority: --auth-secret > $AUTH_SECRET > $OS_AUTH_SECRET > persisted
    // <home>/auth-secret (auto-generated on first run).
    //
    // Without this, `serve` runs in production mode and silently skips
    // AuthPlugin when no secret is set — which makes /api/v1/auth/*
    // return 404 and breaks the Console's login flow.
    // Quick-start should "just work" without the user having to
    // export AUTH_SECRET.
    //
    // Where the secret came from travels to the child too: a persisted secret
    // is not in the operator's shell, so a command the child prints for them
    // to run (the v18 ownership refusal) has to export it from its file
    // (`utils/internal-auth-secret-channel.ts`).
    const operatorAuthSecret = flags['auth-secret']
      ?? readEnvWithDeprecation('OS_AUTH_SECRET', ['AUTH_SECRET', 'BETTER_AUTH_SECRET'], { silent: true });

    // ── The official image's durability check (ruling A3, record 6634240777) ──
    // The image (`docker/Dockerfile`) sets `OS_DEPLOYMENT_DURABILITY_CHECK_ENABLED`,
    // because a container's disk is the thing that gets replaced: a SQLite file
    // in its writable layer and secrets minted there are lost with it. Under the
    // signal this command refuses unless the database and both secrets are set
    // explicitly, and names the missing ones. Asked HERE, after the database is
    // resolved and before anything is generated: the refusal writes no secret
    // and opens no database. ⛔ Not keyed on `NODE_ENV`: this command forces
    // `production` when it is unset (below), so the zero-config trial is itself
    // production mode and a mode-keyed refusal would end it.
    const durabilityCheck = readDurabilityCheckSignal(process.env);
    if (durabilityCheck === 'invalid') {
      printError(
        `${DURABILITY_CHECK_ENV}="${process.env[DURABILITY_CHECK_ENV]}" is not a switch value — set it to true or false.`,
      );
      process.exit(1);
    }
    if (durabilityCheck === 'on') {
      const missing = missingDurableVariables({
        databaseSource: resolvedDb.source,
        authSecretSet: operatorAuthSecret !== undefined && operatorAuthSecret.trim().length > 0,
        secretKeySet: (process.env.OS_SECRET_KEY ?? '').trim().length > 0,
      });
      if (missing.length > 0) {
        const keyFile = await persistedDataKeyFile({
          env: process.env, cwd, hasProjectConfig, homeFlag: flags.home,
        });
        process.stderr.write(`${formatDurabilityRefusal(missing, {
          authSecretFile: path.join(homeDir, 'auth-secret'),
          dataKeyFile: keyFile,
          defaultDatabaseFile: sqliteFileOf(resolvedDb.url),
          exists: (p) => fs.existsSync(p),
        })}\n`);
        process.exit(1);
      }
    }

    // ── A declared multi-replica deployment shares ONE sign-in secret ──────
    // Minting one below is right for a single node and wrong for replicas:
    // each mints its own into its own home, and a session signed on one is
    // refused on the others. Asked only when the operator set none, and before
    // anything is generated, so the refusal writes no secret.
    if (
      (operatorAuthSecret === undefined || operatorAuthSecret.trim().length === 0)
      && await declaresReplicasSharingState(process.env)
    ) {
      process.stderr.write(`${MULTI_REPLICA_AUTH_SECRET_REFUSAL}\n`);
      process.exit(1);
    }

    const persistedAuthSecret = operatorAuthSecret === undefined ? readOrCreateAuthSecret(homeDir) : undefined;
    const authSecret = persistedAuthSecret ? persistedAuthSecret.secret : operatorAuthSecret;

    // ── Banner ──────────────────────────────────────────────────────
    // `Config:` only when the cwd config takes part in this boot — the same
    // predicate the `serve` child loads it by, so the two cannot disagree. A
    // config beside an explicitly named artifact is NOT loaded (#21501), and a
    // row naming it would say it was.
    const configJoins = cwdConfigJoinsBoot({
      configExists: hasProjectConfig,
      configPath: projectConfigPath,
      artifact: artifactUrl ? { kind: 'reference' }
        : artifactSource ? { kind: 'path', path: artifactSource.path }
          : { kind: 'none' },
    });
    if (configJoins) {
      printKV('Config', path.relative(cwd, projectConfigPath) || 'objectstack.config.ts', '📂');
    }
    printKV('Home', homeDir, '🏠');
    if (artifactUrl) {
      // Redacted: the reference may be a pre-signed URL whose query string IS
      // the credential (#8368 acceptance #6). The banner prints scheme, host
      // and path only — enough to recognise which artifact was named.
      const { redactArtifactUrl } = await import('@objectstack/runtime');
      printKV('Artifact', `${redactArtifactUrl(artifactUrl)} (OS_ARTIFACT_URL)`, '📦');
    } else if (artifactSource) {
      printKV('Artifact', artifactSource.display, '📦');
    } else {
      printKV('Artifact', 'none (empty kernel — install apps via the Console marketplace)', '📦');
    }
    // [#47139] The database the objects are in, not only the one opened first.
    const declaredDefault = await readDeclaredDefaultOfArtifact(resolvedDb, artifactSource?.path);
    printDatabaseRows(redactConnectionUrl(databaseUrl), declaredDefault);
    printKV('Environment', environmentId, '🎯');
    // The port TEXT this command was given, for the refusal door below —
    // ⛔ never for a URL. Nothing in this parent may print a port: see
    // `portFlagEnv` (`utils/port-contract.ts`) for the channel, and the spawn below for why the
    // address this command used to advertise is now the child's to state.
    const envPort = readEnvWithDeprecation('OS_PORT', 'PORT', { silent: true });

    // ── start's own door on the ONE port contract (#12673) ────────────────
    // The same module `dev` and the `serve` child call, so the range exists
    // once in the repository and all three doors enforce one set. What this
    // repairs, measured on `origin/main` before the door existed:
    // `os start --port 99999` was refused a process later as `PORT="99999"`,
    // because the spawn below hands `flags.port` to the child as `PORT` — the
    // operator typed `--port` and was told about an environment variable they
    // had never set.
    //
    // ⛔ NOT `Flags.integer({ min, max })` on the flag, though this is the one
    // command where that would have looked sufficient. Two measured reasons.
    // (1) It is inert on the environment: oclif runs neither a flag `parse`
    // nor an integer `min`/`max` over a value supplied by a `default`, and
    // `$PORT`/`$OS_PORT` reach the child through exactly such a default on
    // `serve`'s flag — so a bound declared here would guard `--port` and leave
    // both env spellings behaving as before. (2) The bound would be a SECOND
    // copy of the range, which is what #12620 and #12662 both declined to
    // create and what this card's ruling names as the thing to protect.
    //
    // ⚠️ The text validated is the text FORWARDED. `Flags.integer` has already
    // normalised argv by this point (`--port 08080` parses to `8080`), and
    // `portFlagEnv` (`utils/port-contract.ts`) writes `String(flags.port)` — so `String(flags.port)`
    // is literally what the child will read, not a reconstruction of it. The env
    // branch needs no such care: when no flag is given `start` writes neither
    // port variable, the child inherits `$PORT`/`$OS_PORT` under their own
    // names, and this door refuses them under those same names one process
    // earlier.
    const portText = flags.port !== undefined ? String(flags.port) : envPort;
    if (portText !== undefined) {
      const portSource = describePortSource(flags.port === undefined);
      if (parseRequestedPort(portText) === null) {
        // stderr — `redirectStdoutToStderr()` above already routes this
        // command's stdout there; writing the refusal to stderr directly
        // states the channel instead of depending on that redirection.
        process.stderr.write(`${formatInvalidPortNotice(portText, portSource)}\n`);
        process.exit(1);
      }
    }

    // ── ⛔ NO `Console:` row here, and no other address either (#12992) ──────
    // This command used to print `http://localhost:${flags.port ?? envPort ??
    // 3000}/_console/` at exactly this point, and the line was wrong in TWO
    // independent ways at once — both measured on a real boot of
    // `OS_PORT=41077 os start --port 41078`:
    //
    //  1. The PORT. It was a SECOND resolution of a question the child answers
    //     for itself, and the two answers disagreed: this one ranked the flag
    //     first, the child ranks `$OS_PORT` first, so the banner said 41078
    //     while `curl` found the server on 41077.
    //  2. The MOUNT. `/_console/` was advertised unconditionally under
    //     `flags.ui`, but whether a Console is actually served depends on the
    //     `ConsoleUI` plugin loading in the CHILD. On the same boot that path
    //     answered **404** — the row promised a page that was never mounted.
    //
    // ⭐ Both facts belong to the child and neither is knowable here. `serve`
    // already states them together, AFTER its `listen()`, from the port it
    // really bound and gated on the plugin really loading: `printServerReady`
    // prints the `API:` row always and the `Console:` row when
    // `loadedPlugins.includes('ConsoleUI')`, addressing both through the
    // external-base resolver so they stay right behind a proxy too.
    //
    // ⛔ Do not reintroduce an address here fed from the child's `ipc`
    // `objectstack:listening` message (the channel `dev` opens, and which
    // `serve` publishes on unconditionally — so it IS available). It was
    // measured and declined: the message carries `{ port, url }` and NOT the
    // mount fact, so a row rebuilt from it would fix defect 1 and keep defect
    // 2, and on a healthy boot it would restate — two lines later, in a second
    // spelling — a row the child had already printed correctly. One process
    // knows both facts; that process prints them.
    printStep('Starting server...');

    // ── Child env ───────────────────────────────────────────────────
    // Flags win over inherited env. When no artifact was located, signal
    // serve.ts to boot an empty kernel via OS_BOOT_EMPTY=1.
    // #8368: with OS_ARTIFACT_URL in play, neither the resolved-artifact
    // channel nor OS_BOOT_EMPTY is set — the child resolves the reference
    // itself. OS_BOOT_EMPTY in particular must NOT be set there: it would tell
    // `serve` that booting an app-less kernel is an acceptable outcome, turning
    // an unreachable artifact host into a silently empty platform instead of
    // the loud refusal acceptance #2 asks for.
    //
    // The resolved path travels on `OS_INTERNAL_ARTIFACT_PATH`, so an
    // `OS_ARTIFACT_PATH` the child sees is the operator's own, inherited
    // verbatim and never written by this command. A `resolved` answer also
    // removes an outranked `OS_ARTIFACT_URL` (flags over env) — see
    // `childEnvWithResolvedArtifact`.
    const localEnv: NodeJS.ProcessEnv = {
      ...childEnvWithResolvedArtifact(
        process.env,
        artifactUrl
          ? { kind: 'reference' }
          : artifactSource
            ? { kind: 'resolved', path: artifactSource.path }
            : { kind: 'empty' },
      ),
      OS_HOME: homeDir,
      OS_ENVIRONMENT_ID: environmentId,
      OS_DATABASE_URL: databaseUrl,
      ...portFlagEnv(flags.port),
      ...(flags['database-driver'] ? { OS_DATABASE_DRIVER: flags['database-driver'] } : {}),
      ...(flags['database-auth-token'] ? { OS_DATABASE_AUTH_TOKEN: flags['database-auth-token'] } : {}),
      AUTH_SECRET: authSecret,
    };
    writeAuthSecretFileChannel(localEnv, persistedAuthSecret?.file);
    // [#31488] A database reached through `-d` or a `--home` home is one the
    // ceremony the ownership refusal names does not find on its own: the
    // child names it in both commands, read from the resolution above — the
    // one this boot serves — never re-resolved.
    writeCeremonyDatabaseChannel(localEnv, ceremonyDatabaseUrl(resolvedDb, { homeFlag: flags.home }));
    // [#41907] …and whether that URL is the project's declared default
    // datasource, whose password the child reads from its own variable.
    writeDefaultDatasourceChannel(localEnv, resolvedDb);
    // [#46604] …and whether the project or an operator named it.
    writeProjectDatabaseChannel(localEnv, resolvedDb);
    // [#31547] The driver and the token the two flags above put in the child's
    // environment only: the commands set them in front, the token by reference.
    writeCeremonyConnectionChannel(localEnv, {
      databaseDriver: flags['database-driver'],
      databaseAuthToken: flags['database-auth-token'],
    });
    // NODE_ENV is only forced to production when the user has not set it.
    // Allows `NODE_ENV=development objectstack start` to work for debugging.
    //
    // ⚠️ That second sentence was a FALSE ADVERTISEMENT for as long as #12271
    // was open, and it is worth recording which half was wrong. This line was
    // always correct: the operator's value does reach the child. What did not
    // work was the invocation the sentence names — measured at
    // `examples/app-crm`, `NODE_ENV=development objectstack start` exited 1 on
    // `Cannot find module './registry'`, because the ambient value made
    // @oclif/core resolve the CLI's OWN commands from `src/` in this process,
    // before `localEnv` was ever built. It is honoured again because
    // `bin/run.js` now declares `settings.enableAutoTranspile = false`; the
    // sentence is held true by
    // `test/published-entry-node-env-source-reroute.test.ts`, ⛔ not by this
    // comment.
    if (!localEnv.NODE_ENV) localEnv.NODE_ENV = 'production';

    // Single-node self-host quickstart: forcing production above would make
    // LocalCryptoProvider refuse to boot without OS_SECRET_KEY, breaking the
    // documented zero-config `os start`. Opt the crypto provider into minting
    // + persisting a key file so it works out of the box. A multi-node deploy
    // (OS_CLUSTER_DRIVER set) must provision a shared OS_SECRET_KEY instead —
    // each node minting its own key would diverge — so we do NOT opt in
    // there; the provider still fails loud.
    if (!localEnv.OS_CLUSTER_DRIVER && !localEnv.OS_SECRET_KEY) {
      localEnv.OS_CRYPTO_AUTOKEY = '1';
    }
    // WHICH key file: the one `os dev` uses for this project
    // (~/.objectstack/dev-crypto-key, or $OS_HOME's), never a second one under
    // this command's own home (#29934). `localEnv.OS_HOME` above is this
    // command's state dir, so the key's location travels on its own channel;
    // the file an earlier `os start` minted here is still read, and named.
    const keyFileNotice = await applyCryptoKeyFileChannel(localEnv, {
      env: process.env,
      cwd,
      hasProjectConfig,
      homeFlag: flags.home,
    });
    if (keyFileNotice) console.log(chalk.yellow(`  ⚠ ${keyFileNotice}`));

    // ── What a production boot keeps on this machine's disk (ruling A3) ────
    // Every `os start` outside the image keeps booting, and says so: one block
    // for the deployer, naming the database file and the two secrets nobody set,
    // with what is lost if this disk is not kept. The same facts go to the
    // `serve` child on the CLI's internal channel, where the settings service
    // serves them to administrators as the Console's deployment notice (the
    // data key's file it reads from its own channel, which the line above set).
    const { KEY_FILE_CHANNEL_ENV } = await import('@objectstack/service-settings');
    const dataKeyFile = localEnv[KEY_FILE_CHANNEL_ENV];
    const findings: DeploymentBootFindings | undefined = localEnv.NODE_ENV === 'production'
      ? {
        ...(isDefaultedDatabase(resolvedDb.source) && !declaredDefault ? { databaseFile: sqliteFileOf(databaseUrl) ?? databaseUrl } : {}),
        ...(persistedAuthSecret ? { authSecretFile: persistedAuthSecret.file ?? null } : {}),
        ...(dataKeyFile ? { dataKeyFile } : {}),
      }
      : undefined;
    writeDeploymentFindingsChannel(localEnv, findings);
    const durabilityBlock = findings
      ? formatDurabilityBootBlock(findings, declaredDefault && { ...declaredDefault, file: sqliteFileOf(databaseUrl) ?? databaseUrl })
      : undefined;
    if (durabilityBlock) console.log(chalk.yellow(durabilityBlock));

    const binPath = process.argv[1];

    // ── The serve child's lifecycle: `os dev`'s mechanism, not a copy (#21114)
    // `start` is a supervisor, so a signal sent to ITS pid alone — a plain
    // `kill`, `docker stop`, a systemd stop, a CI step — has to reach the
    // child too. This command used to listen for the child's `exit` and
    // nothing else: a SIGTERM to the parent ended the parent and left `serve`
    // running, reparented to init, port still bound and `/health` still
    // answering 200.
    //
    // ⭐ Supervised by `ServeRestartCoordinator`, the ONE forwarding mechanism
    // `os dev` already runs (`superviseServe`, `utils/start-supervisor.ts`).
    // Pinned end to end, with `os dev` as the control, by
    // `test/start-signal-forwarding.e2e.test.ts`.
    //
    // ── The config positional is NAMED, never left to stdin (#24002) ──
    // stdio stays inherited: the child's stdio MCP transport reads this
    // process's stdin. But oclif fills an omitted positional from a pending
    // stdin line (`tryStdin`), and `serve`'s `config` is one — so with no
    // positional here, an MCP client's `initialize`, written at spawn,
    // became "the config path": the child booted without the config the
    // banner above names ("No objectstack.config.ts found") and the
    // transport never saw `initialize`. A supplied positional skips that
    // read. `projectConfigPath` is the path `serve` would default to
    // (`objectstack.config.ts` under this same cwd), and the same one the
    // `Config:` row was judged by, so whether it joins the boot is still
    // the child's own `cwdConfigJoinsBoot` reading — exactly as before.
    const serveArgs = [
      projectConfigPath,
      flags.ui ? '--ui' : '--no-ui',
      ...(flags.verbose ? ['--verbose'] : []),
      ...(flags['log-level'] ? ['--log-level', flags['log-level']] : []),
    ];

    // ── Everything above is decided; supervising needs none of it (#46896) ──
    // Loading the CLI left some 450 MB in this process, which would stay
    // resident beside `serve` for the life of the server. So the process is
    // replaced by a small one that does the supervising: same pid, same stdio.
    // This call returns only where that is not possible (Windows, an older
    // Node, the source entry), and then this process supervises as it is.
    replaceWithSmallSupervisor(serveArgs, localEnv);
    superviseServe(() => {
      // `const child = spawn(` is the anchor
      // `utils/port-contract-single-source.test.ts` reads to hold the port
      // door above AHEAD of this spawn — keep the spelling.
      const child = spawn(process.execPath, [binPath, 'serve', ...serveArgs], { stdio: 'inherit', env: localEnv });
      return child;
    });
  }
}

/**
 * Resolve the database URL for `objectstack start` — start's flag surface
 * mapped onto the ONE shared resolution (`resolveProjectDatabaseUrl`, #6469)
 * that `os dev` and `os migrate` resolve through too.
 *
 * `homeDir` is start's already-resolved home (`--home` > `$OS_HOME` >
 * `<cwd>/.objectstack` in project mode > `~/.objectstack`), so it is passed as
 * the pre-resolved state dir — the same directory the other commands derive
 * from `OS_HOME` / the project root, which is what makes the three answers
 * identical (pinned by `unified-db-resolution.pin.test.ts`).
 *
 * This wrapper is start's ONE resolution seam: it maps inputs, it never
 * re-implements any fallback. The runtime import is lazy so oclif's
 * import-every-command startup (#5726) does not pay for the runtime graph.
 */
export async function resolveStartDatabase(opts: {
  databaseFlag?: string;
  databaseDriverFlag?: string;
  env: Record<string, string | undefined>;
  homeDir: string;
  /** The project root (start's cwd) — anchors a config-declared relative sqlite filename. */
  projectRoot?: string;
  artifactPath?: string;
}): Promise<ResolvedProjectDatabaseUrl> {
  const { resolveProjectDatabaseUrl } = await import('@objectstack/runtime');
  return resolveProjectDatabaseUrl({
    explicitUrl: opts.databaseFlag,
    explicitDriver: opts.databaseDriverFlag,
    env: opts.env,
    homeDir: opts.homeDir,
    projectRoot: opts.projectRoot,
    artifactPath: opts.artifactPath,
  });
}

/**
 * Whether this deployment runs replicas that share state, so must share one
 * sign-in secret too: several replicas declared (`OS_EXPECT_MULTI_NODE=true` /
 * `OS_CLUSTER_REPLICAS` > 1, the split-brain guard's `declaresMultiNode`) over
 * the redis cluster driver. Both are required, the rule every multi-replica
 * change keeps (cloud#3814 R3): a single node keeps minting into
 * `<home>/auth-secret`, and a declaration over any other driver keeps the boot
 * it had.
 *
 * ⛔ Not a second copy of that rule. It is asked of the one pre-boot form that
 * exists, `sharesCloudBindingCredential` (`OS_CLUSTER_DRIVER` in place of the
 * cluster service's driver, trimmed as the `serve` child trims it before
 * composing that service), from a package this command already declares. The
 * CLI declares no cluster package of its own: those ship with the host app
 * (`serve-cluster-host-resolution.test.ts` says why). Lazy, so oclif's
 * import-every-command startup does not pay for it.
 */
export async function declaresReplicasSharingState(env: NodeJS.ProcessEnv): Promise<boolean> {
  const { sharesCloudBindingCredential } = await import('@objectstack/cloud-connection');
  return sharesCloudBindingCredential(env, env.OS_CLUSTER_DRIVER);
}

/**
 * The refusal, one line in the data key's shape (`LocalCryptoProvider`): what
 * is missing, what minting one would break, and how to generate the value.
 * It names the variable and never a value.
 */
export const MULTI_REPLICA_AUTH_SECRET_REFUSAL =
  '[auth] Refusing to start: several replicas are declared (OS_EXPECT_MULTI_NODE / OS_CLUSTER_REPLICAS>1) ' +
  'over the redis cluster driver, but OS_AUTH_SECRET is not set — each replica would mint its own sign-in ' +
  'secret, and a session signed on one would be refused on the others. Fix: generate one and set the same ' +
  'value on every replica, e.g. OS_AUTH_SECRET=$(openssl rand -hex 32)';

/**
 * Read the persisted AUTH_SECRET from `<home>/auth-secret`, or generate
 * one on first run and persist it so subsequent restarts keep existing
 * sessions valid. Mode 0o600 to keep the secret reasonably private.
 * `file` is the path only when the file holds the returned secret: a
 * generated one whose write failed lives in this process alone.
 */
function readOrCreateAuthSecret(homeDir: string): { secret: string; file?: string } {
  const secretPath = path.join(homeDir, 'auth-secret');
  try {
    const existing = fs.readFileSync(secretPath, 'utf8').trim();
    if (existing.length >= 32) return { secret: existing, file: secretPath };
  } catch {
    // file missing or unreadable — fall through to generation
  }
  const secret = crypto.randomBytes(32).toString('hex');
  try {
    makeDirectorySync(homeDir);
    fs.writeFileSync(secretPath, secret + '\n', { mode: 0o600 });
    return { secret, file: secretPath };
  } catch {
    // best-effort persist; secret is still returned for this process
  }
  return { secret };
}

// ── Deployment durability (ruling A3, record 6634240777) ─────────────────────
//
// Two audiences, one set of facts. The official image refuses to start unless
// the database and both secrets are set explicitly; every other `os start`
// boots and prints a block for the deployer; and the same facts reach the
// `serve` child, whose settings service serves them to administrators as the
// Console's deployment notice. The facts are this command's own decisions: it
// resolved the database, it generated the auth secret, and it opted the data
// key into a persisted file. Nothing below reads `NODE_ENV` to decide the
// refusal — see the comment at the call site.

/**
 * The official image's signal (`docker/Dockerfile` sets it to `true`): under
 * it `os start` refuses to boot unless `OS_DATABASE_URL`, `OS_AUTH_SECRET` and
 * `OS_SECRET_KEY` are set explicitly. Default off, so a local `os start` keeps
 * its zero-config boot.
 */
export const DURABILITY_CHECK_ENV = 'OS_DEPLOYMENT_DURABILITY_CHECK_ENABLED';

/**
 * The CLI's INTERNAL channel to its `serve` child: the boot facts the
 * administrator notice states, as JSON ({@link DeploymentBootFindings}). Same
 * naming and ownership rule as `OS_INTERNAL_AUTH_SECRET_FILE`
 * (`utils/internal-auth-secret-channel.ts`): set by this command alone, deleted
 * when it has nothing to say, so an inherited copy never speaks for this run,
 * and not an operator setting. The reader is `@objectstack/service-settings`
 * (`deployment-notice.ts`), which spells the same name: the settings package
 * publishes no constant for it, and the end-to-end pin
 * (`test/start-deployment-durability.integration.test.ts`) reads the notice a
 * real `os start` serves, so a renamed side fails there.
 */
export const INTERNAL_DEPLOYMENT_FINDINGS_ENV = 'OS_INTERNAL_DEPLOYMENT_FINDINGS';

/** What a production boot keeps on this machine's disk because nobody set it. */
export interface DeploymentBootFindings {
  /** The database is a SQLite file no setting chose: the path, or the URL when it names no file. */
  databaseFile?: string;
  /** The auth secret was generated: the file it is kept in, `null` when only this process holds it. */
  authSecretFile?: string | null;
  /** The data key is read from (and on a first boot minted into) this file: `OS_SECRET_KEY` is unset. */
  dataKeyFile?: string;
}

/** A variable the image requires, in the order the refusal names them. */
export type DurableVariable = 'OS_DATABASE_URL' | 'OS_AUTH_SECRET' | 'OS_SECRET_KEY';

/**
 * Read {@link DURABILITY_CHECK_ENV}. `invalid` for a value that is neither a
 * yes nor a no: a typo must not quietly switch a safety check off.
 */
export function readDurabilityCheckSignal(env: NodeJS.ProcessEnv): 'on' | 'off' | 'invalid' {
  const raw = env[DURABILITY_CHECK_ENV];
  if (raw === undefined || raw.trim() === '') return 'off';
  const v = raw.trim().toLowerCase();
  if (v === 'true' || v === '1') return 'on';
  if (v === 'false' || v === '0') return 'off';
  return 'invalid';
}

/**
 * Whether the database was chosen by nobody: the unified default file, or the
 * legacy file read for compatibility. A URL from `--database`, the environment
 * (`OS_DATABASE_URL` and its legacy names) or the project's declared default
 * datasource is a choice, an explicit `file:` URL included.
 */
export function isDefaultedDatabase(source: ResolvedProjectDatabaseUrl['source']): boolean {
  return source === 'unified-default' || source === 'legacy-file';
}

/** The variables the image requires that this boot did not get. */
export function missingDurableVariables(facts: {
  databaseSource: ResolvedProjectDatabaseUrl['source'];
  authSecretSet: boolean;
  secretKeySet: boolean;
}): DurableVariable[] {
  const missing: DurableVariable[] = [];
  if (isDefaultedDatabase(facts.databaseSource)) missing.push('OS_DATABASE_URL');
  if (!facts.authSecretSet) missing.push('OS_AUTH_SECRET');
  if (!facts.secretKeySet) missing.push('OS_SECRET_KEY');
  return missing;
}

/** The file a `file:` SQLite URL names, or `undefined` for any other URL. */
export function sqliteFileOf(url: string): string | undefined {
  if (!url.startsWith('file:')) return undefined;
  const rest = url.slice('file:'.length).replace(/^\/\/(?=\/)/, '');
  return rest.length > 0 ? rest : undefined;
}

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * The image's refusal: which variables are missing, what is lost without
 * them, how to set them, and how a deployment that already ran on values the
 * image generated carries those values over first.
 */
export function formatDurabilityRefusal(
  missing: readonly DurableVariable[],
  where: {
    /** Where this command keeps a generated auth secret. */
    authSecretFile: string;
    /** Where the data key file is (`undefined` when an env key would answer). */
    dataKeyFile?: string;
    /** The default SQLite file, when the database fell back to it. */
    defaultDatabaseFile?: string;
    exists: (file: string) => boolean;
  },
): string {
  const set = new Set(missing);
  const found = (file: string): string => (where.exists(file) ? ' (present in this container)' : '');
  const lines: string[] = [
    `✗ This image does not start without its database and secrets set explicitly: ${joinNames(missing)} ${missing.length === 1 ? 'is' : 'are'} not set.`,
    '  Without them the data would be a SQLite file inside the container, and the sign-in secret and the key that',
    '  encrypts saved passwords and API keys would be generated on its disk. Replacing the container loses all of it.',
    '',
    '  Set them when you run the container:',
  ];
  if (set.has('OS_DATABASE_URL')) {
    lines.push(
      '    OS_DATABASE_URL  your database, e.g. postgres://user:pass@db-host:5432/app',
      '                     (or file:/path/on/a/mounted/volume/app.db to keep SQLite on a volume)',
    );
  }
  if (set.has('OS_AUTH_SECRET')) {
    lines.push('    OS_AUTH_SECRET   a long random value, the same on every restart, e.g. $(openssl rand -hex 32)');
  }
  if (set.has('OS_SECRET_KEY')) {
    lines.push('    OS_SECRET_KEY    32 random bytes, the same on every restart, e.g. $(openssl rand -hex 32)');
  }
  lines.push(
    '',
    '  Already running on values this image generated? Carry them over before you set new ones, or every saved',
    '  credential becomes unreadable and everyone is signed out. Read them from the old container',
    '  (docker exec <container> cat <file>) or from its volume:',
  );
  if (set.has('OS_AUTH_SECRET')) {
    lines.push(`    OS_AUTH_SECRET   the contents of ${where.authSecretFile}${found(where.authSecretFile)}`);
  }
  if (set.has('OS_SECRET_KEY') && where.dataKeyFile) {
    lines.push(`    OS_SECRET_KEY    the contents of ${where.dataKeyFile}${found(where.dataKeyFile)}`);
  }
  if (set.has('OS_DATABASE_URL') && where.defaultDatabaseFile) {
    lines.push(
      `    OS_DATABASE_URL  file:${where.defaultDatabaseFile}${found(where.defaultDatabaseFile)}, if your data is that file on a kept volume`,
    );
  }
  return lines.join('\n');
}

/**
 * The deployer's block for a production boot outside the image, or
 * `undefined` when this boot keeps nothing on its disk by default.
 */
export function formatDurabilityBootBlock(
  findings: DeploymentBootFindings,
  /** [#47139] The declared default the data is in, and the file the package registry is in beside it. */
  declared?: DeclaredDefault & { file: string },
): string | undefined {
  const rows: string[] = [];
  const vars: DurableVariable[] = [];
  if (declared) {
    rows.push(
      `      · Local database file: ${declared.file}, which holds ${describeLocalFileOf(declared)}${declared.yields ? ' (OS_DATABASE_URL is not set)' : ''}.`,
      `        The other data is in ${declared.database}, ${describeDeclaredDefaultSource(declared.datasource)}.`,
    );
    if (declared.yields) vars.push('OS_DATABASE_URL');
  }
  if (findings.databaseFile !== undefined) {
    rows.push(`      · Database: a SQLite file, ${findings.databaseFile} (OS_DATABASE_URL is not set)`);
    vars.push('OS_DATABASE_URL');
  }
  if (findings.authSecretFile !== undefined) {
    rows.push(
      findings.authSecretFile
        ? `      · Sign-in secret: generated and kept in ${findings.authSecretFile} (OS_AUTH_SECRET is not set)`
        : '      · Sign-in secret: generated for this process only (OS_AUTH_SECRET is not set)',
    );
    vars.push('OS_AUTH_SECRET');
  }
  if (findings.dataKeyFile !== undefined) {
    rows.push(
      `      · Data key, which encrypts saved passwords and API keys: kept in ${findings.dataKeyFile} (OS_SECRET_KEY is not set)`,
    );
    vars.push('OS_SECRET_KEY');
  }
  if (rows.length === 0) return undefined;
  return [
    '  ⚠ Production mode, and this server keeps these on its own disk:',
    ...rows,
    `    If this disk is not kept (a container replaced, a machine rebuilt), they are lost: ${declared ? 'what that file holds' : 'the data'}, every`,
    '    sign-in and every saved credential.',
    ...(vars.length === 0 ? [] : [`    To move them off this disk, set ${joinNames(vars)}, carrying the current values over from the files above.`]),
    // The objects of a default rule follow OS_DATABASE_URL, so any other database named there leaves the data behind.
    ...(!declared ? [] : declared.yields ? [
      `    OS_DATABASE_URL has to be the URL of that same database, ${declared.database}: every object the default rule`,
      '    covers is then read from it. Rows already in the local file are not moved.',
    ] : [
      `    To stop using the local file, first replace objectPattern: '*' with default: true in the datasourceMapping rule for`,
      `    "${declared.datasource}". Until then do not set OS_DATABASE_URL: the server may not start with it.`,
    ]),
    // The Console is handed the findings alone, and none of them is this file.
    ...(Object.keys(findings).length === 0 ? [] : [declared
      ? '    Administrators see this notice in the Console too, without the database file.'
      : '    Administrators see this notice in the Console too.']),
  ].join('\n');
}

/**
 * Write {@link INTERNAL_DEPLOYMENT_FINDINGS_ENV} into the child env: the
 * findings as JSON when there are any, otherwise no variable at all.
 */
export function writeDeploymentFindingsChannel(
  env: NodeJS.ProcessEnv,
  findings: DeploymentBootFindings | undefined,
): void {
  if (findings && Object.keys(findings).length > 0) {
    env[INTERNAL_DEPLOYMENT_FINDINGS_ENV] = JSON.stringify(findings);
  } else {
    delete env[INTERNAL_DEPLOYMENT_FINDINGS_ENV];
  }
}

/**
 * The data key file a boot of this command would read, through the ONE
 * resolution the child is handed (`applyCryptoKeyFileChannel`), applied to a
 * scratch env so nothing of the real child env is touched.
 */
async function persistedDataKeyFile(opts: {
  env: NodeJS.ProcessEnv;
  cwd: string;
  hasProjectConfig: boolean;
  homeFlag?: string;
}): Promise<string | undefined> {
  const { KEY_FILE_CHANNEL_ENV } = await import('@objectstack/service-settings');
  const scratch: NodeJS.ProcessEnv = {};
  await applyCryptoKeyFileChannel(scratch, opts);
  return scratch[KEY_FILE_CHANNEL_ENV];
}
