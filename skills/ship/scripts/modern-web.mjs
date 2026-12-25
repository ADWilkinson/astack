#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const usage = `Usage: node modern-web.mjs <command>

  search "capability query"       Find matching guides
  retrieve "guide-id,guide-id"    Read matching guides
  list                           List guide descriptions
  legacy-scan <local-path> --json Scan a file/directory inside this checkout

Uses modern-web-guidance@1.0.5 with DISABLE_TELEMETRY=1. Node 22+ and npm
are required; the first command may download the pinned package. No install,
update, experimental opt-in or production operation is exposed.
`;

function invalid(message) {
  console.error(message);
  console.error(usage);
  process.exit(2);
}

function checkScanTree(path) {
  const info = lstatSync(path);
  // Git can enumerate tracked symlinks that the upstream filesystem walk skips.
  if (info.isSymbolicLink()) invalid('The scan tree contains a symlink. Choose a local source path without links.');
  if (!info.isDirectory()) return;
  for (const entry of readdirSync(path)) {
    if (entry === '.git' || entry === 'node_modules') continue;
    checkScanTree(resolve(path, entry));
  }
}

const [command, ...args] = process.argv.slice(2);
if (!command || command === '--help' || command === '-h') {
  console.log(usage);
  process.exit(0);
}
if (Number(process.versions.node.split('.')[0]) < 22) invalid('Node 22+ is required.');
if (command === 'search') {
  if (args.length !== 1 || !args[0].trim() || args[0].startsWith('-')) invalid('Supply one capability query.');
} else if (command === 'retrieve') {
  if (args.length !== 1 || !/^[a-z0-9-]+(?:,[a-z0-9-]+)*$/.test(args[0])) invalid('Supply comma-separated guide IDs.');
} else if (command === 'list') {
  if (args.length) invalid('list takes no arguments.');
} else if (command === 'legacy-scan') {
  if (args.length !== 2 || args[1] !== '--json' || !args[0] || args[0].startsWith('-')) invalid('Supply a local path followed by --json.');
  let root, target;
  try {
    root = realpathSync(process.cwd());
    target = realpathSync(resolve(args[0]));
  } catch {
    invalid('The scan path must exist.');
  }
  const path = relative(root, target);
  if (isAbsolute(path) || path === '..' || path.startsWith(`..${sep}`)) invalid('The scan path must stay inside the current checkout.');
  try {
    checkScanTree(target);
  } catch {
    invalid('The scan tree could not be checked. Choose a readable local source path.');
  }
  args[0] = target;
} else invalid('Supported commands: search, retrieve, list, legacy-scan.');

function noNpm() {
  console.error('Could not run pinned Modern Web Guidance through npm. Check local Node/npm availability.');
  process.exit(1);
}
// On Windows npx is a .cmd file, which Node starts only through a shell, and a shell would read the query as code.
// Run the script that file wraps instead. It is beside node.exe, or in npm's own folder on the PATH.
let npx = ['npx'];
if (process.platform === 'win32') {
  const folders = [dirname(process.execPath), ...(process.env.PATH ?? '').split(delimiter)].filter(isAbsolute);
  const cli = folders.map(folder => join(folder, 'node_modules', 'npm', 'bin', 'npx-cli.js')).find(path => existsSync(path));
  if (!cli) noNpm();
  npx = [process.execPath, cli];
}
const result = spawnSync(npx[0], [...npx.slice(1),
  '--yes', '--ignore-scripts', '--package=modern-web-guidance@1.0.5', '--',
  'modern-web-guidance', command, ...args,
], { stdio: 'inherit', env: { ...process.env, DISABLE_TELEMETRY: '1', ENABLE_FILE_LOGGING: 'false' }, shell: false });
if (result.error) noNpm();
process.exit(result.status ?? 1);
