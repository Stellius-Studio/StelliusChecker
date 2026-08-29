import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceRoots = [
  [path.resolve(root, '..', 'mythicinstances', 'src', 'main', 'java'), 'MythicInstances'],
  [path.resolve(root, '..', 'StarScript', 'src', 'main', 'java'), 'StarScript'],
];
const output = path.resolve(root, '..', 'StelliusScribe', 'data', 'stellius-components.json');
const syntax = JSON.parse(await fs.readFile(path.join(root, 'data', 'syntax-schemas.json'), 'utf8'));

async function javaFiles(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  return (await Promise.all(entries.map(async entry => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) return javaFiles(target);
    return entry.isFile() && entry.name.endsWith('.java') ? [target] : [];
  }))).flat();
}

const components = [];
for (const [sourceRoot, source] of sourceRoots) {
  for (const file of await javaFiles(sourceRoot)) {
    const text = await fs.readFile(file, 'utf8');
    const annotation = /@Mythic(Mechanic|Condition|Targeter|Placeholder)\s*\(([\s\S]*?)\)\s*(?:public\s+)?(?:final\s+)?class\s+(\w+)/g;
    for (const match of text.matchAll(annotation)) {
      const body = match[2];
      const name = /\bname\s*=\s*"([^"]+)"/.exec(body)?.[1];
      if (!name) continue;
      const aliasBody = /\baliases\s*=\s*\{([^}]*)\}/.exec(body)?.[1] ?? '';
      const aliases = [...aliasBody.matchAll(/"([^"]+)"/g)].map(alias => alias[1]);
      const description = /\bdescription\s*=\s*"([^"]+)"/.exec(body)?.[1];
      components.push({ name, aliases, kind: match[1].toLowerCase(), source, file: path.relative(root, file).replaceAll('\\', '/'), description });
    }
    for (const match of text.matchAll(/new\s+TriggerDefinition\s*\(\s*"([^"]+)"/g)) {
      components.push({ name: `on${match[1]}`, aliases: [match[1]], kind: 'trigger', source, file: path.relative(root, file).replaceAll('\\', '/') });
    }
  }
}
const unique = [...new Map(components.map(component => [`${component.kind}:${component.name.toLowerCase()}`, component])).values()]
  .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
await fs.mkdir(path.dirname(output), { recursive: true });
await fs.writeFile(output, `${JSON.stringify({ schemaVersion: 1, generatedAt: new Date().toISOString(), components: unique, syntax }, null, 2)}\n`);
console.log(`Generated ${unique.length} Stellius components at ${output}`);
