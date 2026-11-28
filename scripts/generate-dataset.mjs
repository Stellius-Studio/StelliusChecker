import fs from 'node:fs/promises';
import path from 'node:path';
import { buildDataset, publishBundle } from '../lib/dataset.mjs';

const args = process.argv.slice(2);
const options = {};
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--preview') options.preview = true;
  else if (['--config', '--out'].includes(args[i]) && args[i + 1] && !args[i + 1].startsWith('--')) options[args[i].slice(2)] = args[++i];
  else throw new Error('Usage: npm run generate -- --config registry.json --out output-directory [--preview]');
}
if (!options.config || !options.out) throw new Error('Both --config and --out are required. No sibling repositories are overwritten.');
const configFile = path.resolve(options.config);
const dataset = await buildDataset(JSON.parse(await fs.readFile(configFile, 'utf8')), path.dirname(configFile));
const result = await publishBundle(dataset, path.resolve(options.out), { preview: options.preview });
console.log(JSON.stringify({ components: dataset.components.length, sources: dataset.sources.length,
  diagnostics: dataset.diagnostics.length, complete: dataset.complete, preview: !!options.preview,
  id: result.id, directory: result.directory }, null, 2));
