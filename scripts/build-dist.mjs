import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const checkerRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scribeRoot = path.resolve(checkerRoot, '..', 'StelliusScribe');
const distRoot = path.join(checkerRoot, 'dist');
function run(directory, ...args) {
  if (process.platform === 'win32') {
    execFileSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `npm ${args.join(' ')}`], {
      cwd: directory,
      stdio: 'inherit',
    });
    return;
  }
  execFileSync('npm', args, { cwd: directory, stdio: 'inherit' });
}

run(checkerRoot, 'run', 'generate');
run(checkerRoot, 'run', 'test');
run(checkerRoot, 'run', 'compile');
run(checkerRoot, 'run', 'package');
run(scribeRoot, 'run', 'test');
run(scribeRoot, 'run', 'compile');
run(scribeRoot, 'run', 'package');

await fs.mkdir(distRoot, { recursive: true });
for (const [source, name] of [
  [path.join(checkerRoot, 'stellius-checker-0.1.0.vsix'), 'stellius-checker-0.1.0.vsix'],
  [path.join(scribeRoot, 'stellius-scribe-0.1.0.vsix'), 'stellius-scribe-0.1.0.vsix'],
]) {
  await fs.copyFile(source, path.join(distRoot, name));
}
console.log(`Distribution artifacts are ready in ${distRoot}`);
