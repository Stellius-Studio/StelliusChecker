import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

/** A private bridge to the wiki, never the canonical restricted dataset. */
export function wikiTagProjection(dataset, source) {
  if (!dataset.complete || dataset.sources.some(s => s.dirty || s.documentation?.some(d => d.dirty))) throw new Error('Wiki tags require a complete, clean dataset');
  if (!source.wikiTags) throw new Error('Wiki tag projection is not enabled for this source');
  if (!/^[a-z0-9-]+\/[a-z0-9-]+$/.test(source.id)) throw new Error('Invalid wiki tag source');
  const permittedSpaces = new Set((source.documentation ?? []).map(d => d.space));
  const byDocument = new Map();
  for (const component of dataset.components.filter(c => c.plugin === source.id)) {
    for (const document of component.documentation ?? []) {
      if (!byDocument.has(document)) byDocument.set(document, []);
      byDocument.get(document).push(...component.tags);
    }
  }
  const definitions = new Map(dataset.tagDefinitions.map(d => [d.id, d]));
  const documents = dataset.documents.filter(d => d.plugin === source.id && permittedSpaces.has(d.space)).map(document => ({
    space: document.space, path: document.provenance.path, contentHash: document.provenance.contentHash,
    tags: [...new Set([...(document.tags ?? []), ...(byDocument.get(document.id) ?? [])])]
      .filter(id => /^(stellius|mythic):/.test(id) && definitions.has(id)).sort(),
  })).filter(d => d.tags.length);
  // Only editorial tag definitions and page-bound IDs cross this boundary.
  // No classes, source paths, symbols, prose, claims or runtime vocabularies.
  return { schemaVersion: 1, source: source.id, revision: dataset.inputHash,
    tagDefinitions: dataset.tagDefinitions.map(d => ({ id: d.id, path: d.path, label: d.label, parent: d.parent })), documents };
}

export async function publishWikiTags(dataset, source, directory) {
  const projection = wikiTagProjection(dataset, source);
  const text = JSON.stringify(projection) + '\n';
  const target = path.join(directory, source.id + '.json');
  await fs.mkdir(path.dirname(target), { recursive: true });
  try { if (await fs.readFile(target, 'utf8') === text) return; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const temporary = target + '.' + randomUUID() + '.tmp';
  try { await fs.writeFile(temporary, text, { mode: 0o640 }); await fs.rename(temporary, target); }
  finally { await fs.rm(temporary, { force: true }); }
}

/**
 * What the wiki's Components page needs from a source, and nothing else: names, aliases, descriptions and
 * arguments, filed under the one wiki space the source documents. No classes, paths, claims or provenance.
 */
export function wikiComponentsProjection(projection, source, tagDefinitions = []) {
  if (!source.wikiTags) throw new Error('Wiki bridge is not enabled for this source');
  const spaces = [...new Set((source.documentation ?? []).map(d => d.space))];
  if (spaces.length !== 1 || !/^[a-z0-9-]+$/.test(spaces[0])) throw new Error('Wiki components need exactly one documentation space');
  // Topic tags only. The kind: and plugin: tags and stellius:reference:* repeat what the page already knows.
  const definitions = new Map(tagDefinitions.map(d => [d.id, d]));
  const topic = id => /^(stellius|mythic):/.test(id) && !id.startsWith('stellius:reference:') && definitions.has(id);
  const used = new Set();
  for (const c of projection.components) for (const id of c.tags ?? []) if (topic(id)) for (let at = id; at && definitions.has(at) && !used.has(at); at = definitions.get(at).parent) used.add(at);
  return { schemaVersion: 1, source: source.id, space: spaces[0], plugin: source.name, revision: projection.inputHash,
    tagDefinitions: [...used].sort().map(id => { const d = definitions.get(id); return { id, path: d.path, label: d.label, parent: d.parent }; }),
    components: projection.components.map(c => ({ kind: c.kind, name: c.name, aliases: c.aliases, description: c.description,
      tags: [...new Set((c.tags ?? []).filter(topic))].sort(), attributes: c.attributes.map(a => ({ names: a.names, type: a.type, placeholder: a.placeholder, default: a.default })) })) };
}

export async function publishWikiComponents(projection, source, directory, tagDefinitions = []) {
  const text = JSON.stringify(wikiComponentsProjection(projection, source, tagDefinitions)) + '\n';
  const target = path.join(directory, source.id + '.components.json');
  await fs.mkdir(path.dirname(target), { recursive: true });
  try { if (await fs.readFile(target, 'utf8') === text) return; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const temporary = target + '.' + randomUUID() + '.tmp';
  try { await fs.writeFile(temporary, text, { mode: 0o640 }); await fs.rename(temporary, target); }
  finally { await fs.rm(temporary, { force: true }); }
}

export async function pruneWikiTagSources(directory, sources) {
  const allowed = new Set(sources.filter(s => s.wikiTags).map(s => s.id));
  let namespaces;
  try { namespaces = await fs.readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  for (const namespace of namespaces.filter(e => e.isDirectory() && /^[a-z0-9-]+$/.test(e.name))) {
    const folder = path.join(directory, namespace.name);
    for (const file of await fs.readdir(folder, { withFileTypes: true })) {
      if (!file.isFile() || !/^[a-z0-9-]+(\.components)?\.json$/.test(file.name)) continue;
      const source = namespace.name + '/' + file.name.replace(/(\.components)?\.json$/, '');
      if (!allowed.has(source)) await fs.rm(path.join(folder, file.name));
    }
  }
}
