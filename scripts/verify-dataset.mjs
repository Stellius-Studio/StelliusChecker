import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const datasetPath = path.resolve(root, '..', 'StelliusScribe', 'data', 'stellius-components.json');
const dataset = JSON.parse(await fs.readFile(datasetPath, 'utf8'));

if (dataset.schemaVersion !== 1) throw new Error('Unexpected component dataset schema version.');
if (!Array.isArray(dataset.components) || dataset.components.length === 0) throw new Error('No components were generated.');
for (const source of ['MythicInstances', 'StarScript']) {
  if (!dataset.components.some(component => component.source === source)) {
    throw new Error(`No generated components for ${source}.`);
  }
}
const expectedTypes = [
  'starscript-script', 'mythicinstances-config', 'mythicinstances-worldskills',
  'mythicinstances-layout', 'mythicinstances-room-directory', 'mythicinstances-room',
];
const actualTypes = new Set(dataset.syntax?.documentTypes?.map(type => type.id));
for (const type of expectedTypes) {
  if (!actualTypes.has(type)) throw new Error(`Missing syntax type: ${type}`);
}
console.log(`Verified ${dataset.components.length} components and ${actualTypes.size} syntax document types.`);
