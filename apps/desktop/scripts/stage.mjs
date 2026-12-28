// Collects what the packaged app runs into apps/desktop/stage/, for electron-builder:
//   stage/api       the API with only its production dependencies and a generated Prisma client
//   stage/web       the built web app
//   stage/postgres  PostgreSQL binaries for this platform (bin/, lib/, share/)
// Installers are built per platform (Prisma's engines and Postgres are native), so run this
// on each target OS, as the release workflow does.
import { execSync } from 'child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(desktop, '..', '..');
const stage = join(desktop, 'stage');
const run = (command, cwd = repo) => execSync(command, { cwd, stdio: 'inherit' });

rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

console.log('Building the shared packages, API and web app');
// The API's types come from its generated Prisma clients, which a fresh checkout doesn't have.
run('pnpm --filter @pos/api prisma:generate');
run('pnpm --filter @pos/types --filter @pos/contracts --filter @pos/api --filter @pos/web build');

console.log('Copying the API with its production dependencies');
stageApi();
run('node node_modules/prisma/build/index.js generate --schema prisma/schema.prisma', join(stage, 'api'));
// The hosted server's control schema; offline installs never connect to it, but the API loads its client.
run('node node_modules/prisma/build/index.js generate --schema prisma/control/schema.prisma', join(stage, 'api'));

console.log('Copying the web app');
cpSync(join(repo, 'apps', 'web', 'dist'), join(stage, 'web'), { recursive: true });

console.log('Copying PostgreSQL');
const platform = process.platform === 'win32' ? 'windows' : process.platform;
const binaries = await import(`@embedded-postgres/${platform}-${process.arch}`);
const postgresHome = dirname(dirname(binaries.postgres));
// Resolve symlinks (shared libraries link to their versioned names) into real files.
cpSync(postgresHome, join(stage, 'postgres'), { recursive: true, dereference: true });

for (const required of ['api/dist/main.js', 'api/node_modules/.prisma/client', 'api/node_modules/.prisma/control-client', 'web/index.html', 'postgres/bin']) {
  if (!existsSync(join(stage, required))) throw new Error(`Staging is missing ${required}`);
}
for (const other of ['@embedded-postgres', 'react']) {
  if (existsSync(join(stage, 'api', 'node_modules', other))) throw new Error(`Staging put another app's ${other} in the API`);
}
console.log(`Staged in ${stage}`);

/**
 * stage/api: the API's published files and its production dependencies, at the versions in
 * pnpm-lock.yaml, which are the ones CI tested. (`pnpm deploy` in pnpm 9 ignores the lockfile
 * and takes the newest releases, so a bad one upstream breaks the build or ships untested.)
 * Installed in a copy of the workspace's manifests, so this checkout's node_modules stays as it is.
 */
function stageApi() {
  const api = join(repo, 'apps', 'api');
  const target = join(stage, 'api');
  const shared = ['contracts', 'types'];
  const temp = mkdtempSync(join(tmpdir(), 'pos-stage-'));
  try {
    for (const file of ['package.json', 'pnpm-workspace.yaml']) cpSync(join(repo, file), join(temp, file));
    // Only what the API is made of: a flat install takes in every app in the lockfile, filtered or
    // not (the desktop app's PostgreSQL among them). The versions stay as locked.
    const lockfile = readFileSync(join(repo, 'pnpm-lock.yaml'), 'utf8').replace(/\r\n/g, '\n');
    const others = /^ {2}(?:apps\/(?!api:)|packages\/(?!(?:contracts|types):))[^\n]*:\n(?:(?: {4}[^\n]*)?\n)+/gm;
    writeFileSync(join(temp, 'pnpm-lock.yaml'), lockfile.replace(others, ''));
    for (const folder of ['apps/api', ...shared.map((name) => `packages/${name}`)]) {
      cpSync(join(repo, folder, 'package.json'), join(temp, folder, 'package.json'));
    }
    // A flat node_modules: no symlinks, which installers (Windows above all) handle badly.
    run('pnpm install --prod --frozen-lockfile --config.node-linker=hoisted --filter "@pos/api..."', temp);

    // Flat means everything is at the top. A package's own node_modules would be a second version
    // of something, which copying the top one alone would lose.
    for (const folder of ['apps/api', ...shared.map((name) => `packages/${name}`)]) {
      const own = join(temp, folder, 'node_modules');
      const extra = existsSync(own) ? readdirSync(own).filter((name) => !name.startsWith('.') && name !== '@pos') : [];
      if (extra.length > 0) throw new Error(`${folder} needs its own version of ${extra.join(', ')}: stage.mjs must copy it too`);
    }

    mkdirSync(target, { recursive: true });
    cpSync(join(api, 'package.json'), join(target, 'package.json'));
    for (const file of JSON.parse(readFileSync(join(api, 'package.json'), 'utf8')).files) {
      cpSync(join(api, file), join(target, file), { recursive: true });
    }
    cpSync(join(temp, 'node_modules'), join(target, 'node_modules'), {
      recursive: true,
      dereference: true,
      // Not the commands, pnpm's own records, or links to the workspace's packages (copied below).
      filter: (source) => !['.bin', '.pnpm', '.modules.yaml', '.pnpm-workspace-state.json', '@pos'].some((name) => source === join(temp, 'node_modules', name))
    });
    for (const name of shared) {
      const folder = join(target, 'node_modules', '@pos', name);
      cpSync(join(repo, 'packages', name, 'package.json'), join(folder, 'package.json'));
      cpSync(join(repo, 'packages', name, 'dist'), join(folder, 'dist'), { recursive: true });
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
