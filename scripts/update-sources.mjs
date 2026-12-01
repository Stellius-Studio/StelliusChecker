import fs from 'node:fs/promises';
import path from 'node:path';
import { updateSources } from '../lib/source-worker.mjs';

const args = process.argv.slice(2), options = {};
for (let i = 0; i < args.length; i++) {
  if (['--config', '--state', '--wiki-tags'].includes(args[i]) && args[i + 1] && !args[i + 1].startsWith('--')) options[args[i].slice(2)] = args[++i];
  else throw new Error('Usage: node scripts/update-sources.mjs --config source-registry.json --state worker-directory [--wiki-tags private-tag-directory]');
}
if (!options.config || !options.state) throw new Error('--config and --state are required');
const file = path.resolve(options.config);
const report = await updateSources(JSON.parse(await fs.readFile(file, 'utf8')), path.dirname(file), path.resolve(options.state), {
  wikiTagsDirectory: options['wiki-tags'],
  onSource: source => console.log(JSON.stringify({ id: source.id, status: source.status, head: source.head, diagnostics: source.diagnostics })),
});
if (report.sources.some(source => ['failed', 'blocked', 'needs-adapter'].includes(source.status))) process.exitCode = 2;
