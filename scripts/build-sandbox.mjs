import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const source = resolve(root, 'dist');
const target = resolve(root, 'build', 'extension-sandbox');

const build = spawnSync(process.platform === 'win32' ? 'cmd.exe' : 'npm', process.platform === 'win32'
  ? ['/d', '/s', '/c', 'npm.cmd run build']
  : ['run', 'build'], {
  cwd: root,
  stdio: 'inherit'
});
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

rmSync(target, { recursive: true, force: true });
mkdirSync(resolve(root, 'build'), { recursive: true });
cpSync(source, target, { recursive: true });

let commit = 'unknown';
try {
  commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
} catch {
  // A source archive without Git metadata can still produce a usable sandbox build.
}

const manifest = JSON.parse(readFileSync(resolve(target, 'manifest.json'), 'utf8'));
writeFileSync(resolve(target, 'BUILD_CHANNEL.txt'), [
  'SEO Copilot local sandbox build',
  `Version: ${manifest.version}`,
  `Source commit: ${commit}`,
  'Channel: sandbox',
  'Do not upload this directory to the Chrome Web Store.'
].join('\n') + '\n', 'utf8');

console.log(`Sandbox extension built at ${target}`);
