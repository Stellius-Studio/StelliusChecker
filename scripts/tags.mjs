import fs from 'node:fs/promises';
import { enrichMetadata } from '../lib/wiki-metadata.mjs';

const [query = '', file] = process.argv.slice(2);
if (query === '--coverage') {
  if (!file) throw new Error('Usage: tags.mjs --coverage dataset.json');
  const dataset = JSON.parse(await fs.readFile(file, 'utf8'));
  if (dataset.schemaVersion !== 2 || !Array.isArray(dataset.tagCoverage)) throw new Error('Expected a tag-aware Checker dataset');
  process.stdout.write(JSON.stringify(dataset.tagCoverage, null, 2) + '\n');
} else {
  const taxonomy = JSON.parse(await fs.readFile(new URL('../data/tag-taxonomy.json', import.meta.url), 'utf8'));
  const { tagDefinitions } = enrichMetadata([], [], taxonomy);
  const match = query.toLowerCase();
  for (const tag of tagDefinitions.filter(t => [t.id, t.path.join(' / '), t.description ?? '', ...(t.aliases ?? [])].some(s => s.toLowerCase().includes(match)))) {
    process.stdout.write(`${tag.id}\t${tag.path.join(' / ')}\n`);
  }
}
