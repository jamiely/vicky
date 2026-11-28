// Check committed source, not ignored files or the developer's working tree.
// An optional tree-ish allows verifying a candidate tree before committing.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const tree = process.argv[2] ?? 'HEAD';
const git = (args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
const files = git(['ls-tree', '-r', '--name-only', tree]).trim().split('\n');
const scratch = files.filter((file) => /(^|\/)(\.agents|\.playwright-mcp)\//.test(file));
if (scratch.length) console.error(`Tracked private scratch: ${scratch.join(', ')}`);
const patterns = '/Users/|/home/[^/[:space:]]+/|[A-Za-z]:\\\\(Users|arcade)\\\\|vermilion|lavender-arcade-backup|jamie[.]ly@gmail[.]com|hermes@|[.]localdomain|tailscale[.]com|JoyToKey[^[:space:]]*[.](cfg|ahk)';
let matches = false;
try {
  const output = git(['grep', '-n', '-I', '-i', '-E', patterns, tree, '--', '.', ':!scripts/privacy-check.mjs']);
  console.error(output);
  matches = true;
} catch (error) {
  if (error.status !== 1) throw error;
}
if (scratch.length || matches) process.exitCode = 1;
else console.log(`Privacy check passed (${tree} tracked source).`);
