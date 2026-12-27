// Checks everything, and only if all of it is well commits what has changed and pushes it.
// Use: node tools/ship.ts "What changed in the game"
import { execFile, execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const message = process.argv[2],
  cwd = resolve(import.meta.dirname, '..');
if (!message) {
  console.log('usage: node tools/ship.ts "What changed in the game"');
  process.exit(64);
}
execFileSync('npx', ['prettier', '--write', 'src', 'tests', 'tools'], { cwd });
const check = (name: string, ...args: string[]) =>
  new Promise<boolean>(done =>
    execFile('npx', args, { cwd, maxBuffer: 1e8 }, (error, stdout, stderr) => {
      console.log(`${error ? 'FAILED' : 'ok'}  ${name}`);
      if (error) console.log((stdout + stderr).slice(-3000));
      done(!error);
    }),
  );
const all = await Promise.all([check('types', 'tsc', '--noEmit'), check('tests', 'npm', 'test'), check('build', 'npm', 'run', 'build')]);
if (all.includes(false)) process.exit(1);
const git = (...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
git('add', '-A');
git(
  ...['-c', 'user.name=zsombornagy', '-c', 'user.email=zsombornagy@users.noreply.github.com'],
  ...['commit', '-q', '-m', message, '-m', 'Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>'],
);
git('push', '-q', 'origin', 'main');
console.log(git('log', '-1', '--oneline'), '| not pushed:', git('log', 'origin/main..main', '--oneline') || 'nothing');
