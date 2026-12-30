import { spawnSync } from 'node:child_process';
import { error, info } from 'node:console';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';

const localAddress = '127.0.0.1';
const databaseName = 'yoyo_phase1_test';
const databaseUser = 'yoyo_test';
const postgresBin = process.env.POSTGRES_BIN;
const temporaryRoot = realpathSync(tmpdir());
const workspace = mkdtempSync(join(temporaryRoot, 'yoyo-postgres-test-'));
const dataDir = join(workspace, 'data');
const passwordFile = join(workspace, 'password');
const password = randomBytes(32).toString('hex');
const binaries = {
  initdb: 'initdb',
  pg_ctl: 'pg_ctl',
  createdb: 'createdb',
};

function postgres(program) {
  const executable =
    binaries[program] + (process.platform === 'win32' ? '.exe' : '');
  return postgresBin ? join(postgresBin, executable) : executable;
}

function run(command, args, { env = process.env, capture = false } = {}) {
  const result = spawnSync(command, args, {
    env,
    stdio: capture ? 'pipe' : 'inherit',
    encoding: 'utf8',
    windowsHide: true,
    timeout: 90_000,
  });
  if (result.status !== 0) {
    if (capture) error(result.stderr ?? '');
    throw new Error(
      `${command} failed (${result.error?.code ?? result.status}).`,
    );
  }
}

let attemptedStart = false;
try {
  const reservation = createServer().listen(0, localAddress);
  await once(reservation, 'listening');
  const { port } = reservation.address();
  const closed = once(reservation, 'close');
  reservation.close();
  await closed;

  writeFileSync(passwordFile, password, { mode: 0o600 });
  run(
    postgres('initdb'),
    [
      '-D',
      dataDir,
      '-U',
      databaseUser,
      '--auth=scram-sha-256',
      '--pwfile=' + passwordFile,
      '--no-locale',
      '--encoding=UTF8',
    ],
    { capture: true },
  );
  rmSync(passwordFile);
  attemptedStart = true;
  run(
    postgres('pg_ctl'),
    [
      '-D',
      dataDir,
      '-l',
      join(workspace, 'server.log'),
      '-o',
      `-h ${localAddress} -p ${port}`,
      '-w',
      'start',
    ],
    { capture: true },
  );
  run(
    postgres('createdb'),
    ['-h', localAddress, '-p', String(port), '-U', databaseUser, databaseName],
    {
      env: { ...process.env, PGPASSWORD: password },
      capture: true,
    },
  );

  const url = `postgresql://${databaseUser}:${password}@${localAddress}:${port}/${databaseName}?sslmode=disable`;
  info('Applying migrations to an isolated PostgreSQL database.');
  run(
    process.execPath,
    ['node_modules/prisma/build/index.js', 'migrate', 'deploy'],
    {
      env: { ...process.env, DATABASE_URL: url },
    },
  );
  run(
    process.execPath,
    ['--import', 'tsx', '--test', 'tests/business.integration.ts'],
    {
      env: { ...process.env, TEST_DATABASE_URL: url },
    },
  );
} catch (failure) {
  error(failure.message);
  process.exitCode = 1;
} finally {
  if (attemptedStart) {
    spawnSync(postgres('pg_ctl'), ['-D', dataDir, '-m', 'fast', '-w', 'stop'], {
      windowsHide: true,
      timeout: 30_000,
    });
  }
  if (dirname(realpathSync(workspace)) === temporaryRoot) {
    rmSync(workspace, { recursive: true, force: true });
  }
}
