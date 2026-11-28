import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('Credential helper answers only genuine GitLab-origin prompts', () => {
  const script = fileURLToPath(new URL('../scripts/git-askpass.mjs', import.meta.url));
  const invoke = prompt => execFileSync(process.execPath, [script, prompt], {
    encoding: 'utf8', env: { ...process.env, CHECKER_GITLAB_TOKEN: 'fixture-value' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.equal(invoke("Username for 'https://git.lumine.io': "), 'oauth2\n');
  assert.equal(invoke("Password for 'https://oauth2@git.lumine.io': "), 'fixture-value\n');
  for (const prompt of [
    "Password for 'https://example.invalid/path/https://git.lumine.io': ",
    "Password for 'https://git.lumine.io.example.invalid': ",
    "Password for 'https://git.lumine.io:444': ",
    "Password for 'https://github.com': ",
  ]) assert.throws(() => invoke(prompt));
});
