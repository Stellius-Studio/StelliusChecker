import fs from 'node:fs/promises';
import { buildDataset, json } from '../lib/dataset.mjs';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Expected extraction input and output paths');
const request = JSON.parse(await fs.readFile(input, 'utf8'));
const dataset = await buildDataset(request.config, request.baseDirectory);
await fs.writeFile(output, json(dataset));
