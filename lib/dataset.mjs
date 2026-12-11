import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { extractJava, reconcileTriggerVariants } from './java-extractor.mjs';
import { readWikiInputs } from './wiki-inputs.mjs';
import { enrichMetadata } from './wiki-metadata.mjs';

export const compilerVersion = 'stellius-checker/0.5.0';
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
export const json = value => `${JSON.stringify(value, null, 2)}\n`;
export const hash = text => createHash('sha256').update(text).digest('hex');
const slash = value => value.replaceAll('\\', '/');
const inside = (root, file) => { const relative = path.relative(root, file); return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`); };

async function javaFiles(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries.sort((a, b) => compare(a.name, b.name))) {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Source symlinks are unsupported: ${entry.name}`);
    if (entry.isDirectory()) files.push(...await javaFiles(file));
    else if (entry.isFile() && entry.name.endsWith('.java')) files.push(file);
  }
  return files;
}
function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 }).trim();
}

// Only a source file that could not be read blocks publication, because publishing without it would
// silently drop its components compared with the last good release. Everything else (duplicate names,
// plugins with nothing to publish, unknown tags, unsupported declarations) is still recorded in the
// dataset's diagnostics for people to see, but never holds the data back.
export const BLOCKING_CODES = new Set(['java-parse-failed']);
export const blocksPublication = diagnostic => diagnostic.severity === 'error' && BLOCKING_CODES.has(diagnostic.code);

// A component often hands its skill line to a helper (`new BallisticOptions(event.getConfig())`) that reads the
// actual arguments. Follow those hand-offs within the same source, a few levels deep, and add what they read.
// A helper's simple name that matches more than one class in the source is skipped rather than guessed.
export function followSkillLine(components, classIndex) {
  const bySimple = new Map();
  for (const info of classIndex.values()) bySimple.set(info.simple, [...(bySimple.get(info.simple) ?? []), info]);
  const seenAttributes = new Set();
  for (const component of components) {
    if (seenAttributes.has(component.attributes)) continue;
    seenAttributes.add(component.attributes);
    const own = classIndex.get(component.class);
    if (!own) continue;
    const known = new Set(component.attributes.flatMap(a => [a.name, ...a.aliases].map(n => n.toLowerCase())));
    const visited = new Set([own.qualified]);
    let frontier = own.delegates;
    for (let depth = 0; depth < 3 && frontier.length; depth++) {
      const next = [];
      for (const simple of frontier) {
        const candidates = bySimple.get(simple) ?? [];
        if (candidates.length !== 1 || visited.has(candidates[0].qualified)) continue;
        const helper = candidates[0];
        visited.add(helper.qualified);
        for (const read of helper.reads) {
          if (read.names.some(n => known.has(n.toLowerCase()))) continue;
          read.names.forEach(n => known.add(n.toLowerCase()));
          component.attributes.push({ name: read.names[0], aliases: read.names.slice(1), type: read.type, description: '', default: read.default,
            since: '', premium: false, provenance: { ...component.provenance, line: read.line, extractor: 'java-config-read', via: helper.qualified } });
        }
        next.push(...helper.delegates);
      }
      frontier = next;
    }
  }
}

export async function buildDataset(config, baseDirectory) {
  if (config.schemaVersion !== 1 || !Array.isArray(config.sources) || !config.sources.length) throw new Error('Expected registry schemaVersion 1 with sources');
  if (!['public', 'restricted'].includes(config.audience)) throw new Error('Registry audience must be public or restricted');
  const registered = new Set(), components = [], sources = [], diagnostics = [], documents = [], runtimeComponents = [], extractionNotes = [];
  for (const source of [...config.sources].sort((a, b) => compare(a.id, b.id))) {
    if (!/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/.test(source.id) || registered.has(source.id)) throw new Error(`Invalid or duplicate source ID: ${source.id}`);
    registered.add(source.id);
    if (source.triggerProfile !== undefined && (source.triggerProfile !== 'starscript-v1' || source.id !== 'stellius/starscript')) throw new Error(`Unsupported trigger profile: ${source.id}`);
    if (typeof source.name !== 'string' || !source.name.trim()) throw new Error(`Source ${source.id} requires a display name`);
    if (!['public', 'restricted'].includes(source.visibility)) throw new Error(`Source ${source.id} requires explicit visibility`);
    if (config.audience === 'public' && source.visibility !== 'public') throw new Error(`Restricted source ${source.id} cannot enter a public dataset`);
    if (!Array.isArray(source.javaRoots) || !source.javaRoots.length) throw new Error(`Source ${source.id} requires javaRoots`);
    const repository = await fs.realpath(path.resolve(baseDirectory, source.repository));
    if (await fs.realpath(git(repository, ['rev-parse', '--show-toplevel'])) !== repository) throw new Error(`Source ${source.id} must point at its repository root`);
    const revision = git(repository, ['rev-parse', 'HEAD']);
    const status = git(repository, ['status', '--porcelain', '--untracked-files=all']);
    const dirty = status.length > 0;
    const files = new Set();
    for (const javaRoot of source.javaRoots) {
      const root = await fs.realpath(path.resolve(repository, javaRoot));
      if (!inside(repository, root)) throw new Error(`Java root escapes repository: ${source.id}`);
      for (const file of await javaFiles(root)) files.add(file);
    }
    if (!files.size) throw new Error(`No Java files in ${source.id}`);
    const inputs = [], registrations = [], sourceStart = components.length, classIndex = new Map();
    let parsedFiles = 0, annotatedFiles = 0;
    for (const file of [...files].sort(compare)) {
      const bytes = await fs.readFile(file);
      const text = bytes.toString('utf8');
      const relative = slash(path.relative(repository, file));
      inputs.push({ path: relative, sha256: hash(bytes) });
      const origin = { source: source.id, revision, dirty, path: relative };
      try {
        const extracted = extractJava(text, origin, { triggerProfile: source.triggerProfile });
        parsedFiles++;
        if (extracted.components.length) annotatedFiles++;
        diagnostics.push(...extracted.diagnostics);
        runtimeComponents.push(...extracted.runtimeComponents.map(c => ({ ...c, plugin: source.id })));
        extractionNotes.push(...extracted.extractionNotes.map(c => ({ ...c, plugin: source.id })));
        registrations.push(...extracted.registrations);
        for (const info of extracted.classes) classIndex.set(info.qualified, info);
        for (const component of extracted.components) {
          components.push({ id: `${source.id}/${component.kind}/${encodeURIComponent(component.name.toLowerCase())}`,
            plugin: source.id, source: source.name, tags: [`plugin:${source.id}`, `kind:${component.kind}`], ...component });
        }
      } catch (error) {
        diagnostics.push({ severity: 'error', code: 'java-parse-failed', ...origin, line: 1,
          message: `Java syntax parsing failed: ${String(error.message).slice(0, 400)}` });
      }
    }
    if (git(repository, ['rev-parse', 'HEAD']) !== revision || git(repository, ['status', '--porcelain', '--untracked-files=all']) !== status) {
      throw new Error(`Source ${source.id} changed during extraction; retry from a stable checkout`);
    }
    for (const input of inputs) {
      if (hash(await fs.readFile(path.join(repository, input.path))) !== input.sha256) throw new Error(`Source ${source.id} changed during extraction; retry from a stable checkout`);
    }
    followSkillLine(components.slice(sourceStart), classIndex);
    if (source.triggerProfile) components.splice(sourceStart, components.length - sourceStart, ...reconcileTriggerVariants(components.slice(sourceStart), registrations));
    if (!components.some(c => c.plugin === source.id)) diagnostics.push({ severity: 'error', code: 'no-components', source: source.id, path: '', line: 1, message: 'No supported declarations found; this source needs an extraction adapter' });
    const wiki = await readWikiInputs(source, baseDirectory, config.audience);
    documents.push(...wiki.documents);
    diagnostics.push(...wiki.diagnostics);
    sources.push({ id: source.id, name: source.name, visibility: source.visibility, revision, dirty, documentation: wiki.inputs,
      inputHash: hash(json(inputs)), javaRoots: source.javaRoots.map(slash),
      coverage: { javaFiles: files.size, parsedFiles, annotatedFiles, strategies: ['java-annotation', 'java-trigger-catalog', ...(source.triggerProfile ? ['starscript-trigger-profile'] : [])],
        runtimeTriggerSites: runtimeComponents.filter(c => c.plugin === source.id).length,
        delegatingTriggerFactories: extractionNotes.filter(c => c.plugin === source.id).length,
        limitations: ['Arguments come from annotated fields and from config reads in the component class and the helper classes it passes the skill line to; inherited fields and reads through variables are not extracted.',
          'Load-event registrations, factory maps, JavaScript exports, and dynamic registration require separate adapters.'] } });
  }
  let taxonomy = null, taxonomyOrigin = null;
  if (config.taxonomy) {
    const file = path.resolve(baseDirectory, config.taxonomy);
    const text = await fs.readFile(file, 'utf8');
    taxonomy = JSON.parse(text);
    taxonomyOrigin = { file: path.basename(file), contentHash: hash(text) };
  }
  const metadata = enrichMetadata(components, documents, taxonomy, taxonomyOrigin);
  diagnostics.push(...metadata.diagnostics);
  components.sort((a, b) => compare(a.id, b.id) || compare(a.provenance.path, b.provenance.path) || a.provenance.line - b.provenance.line);
  const identifiers = new Set();
  for (const component of components) {
    if (identifiers.has(component.id)) diagnostics.push({ severity: 'error', code: 'duplicate-symbol', ...component.provenance, message: `Multiple declarations of ${component.id}` });
    identifiers.add(component.id);
  }
  diagnostics.sort((a, b) => compare(a.source, b.source) || compare(a.path, b.path) || a.line - b.line || compare(a.code, b.code));
  const syntax = config.syntax ? JSON.parse(await fs.readFile(path.resolve(baseDirectory, config.syntax), 'utf8')) : { documentTypes: [] };
  const names = new Map();
  for (const component of components) {
    for (const name of new Set([component.name, ...component.aliases].map(n => n.toLowerCase()))) {
      const key = `${component.kind}/${name}`;
      if (!names.has(key)) names.set(key, new Set());
      names.get(key).add(component.id);
    }
  }
  const nameCollisions = [...names.entries()].filter(([, ids]) => ids.size > 1)
    .map(([name, ids]) => ({ name, symbols: [...ids].sort(compare) })).sort((a, b) => compare(a.name, b.name));
  return { schemaVersion: 2, compilerVersion, audience: config.audience,
    inputHash: hash(json({ compilerVersion, sources, syntax, taxonomyOrigin })), sources, components, documents, runtimeComponents, extractionNotes, syntax, diagnostics, nameCollisions,
    tagDefinitions: metadata.tagDefinitions, tagIndex: metadata.tagIndex, tagCoverage: metadata.tagCoverage, documentationBindings: metadata.documentationBindings, unmatchedDocumentation: metadata.unmatchedDocumentation,
    complete: !diagnostics.some(blocksPublication) };
}

export function projections(dataset) {
  const documents = new Map((dataset.documents ?? []).map(d => [d.id, d]));
  const documentation = component => component.documentation?.map(id => documents.get(id)).filter(Boolean) ?? [];
  const wikiTags = component => [...new Set((component.tagClaims ?? []).filter(c => c.namespace === 'mythic').map(c => c.raw))];
  const editorType = type => ({ boolean: 'Boolean', double: 'Double', float: 'Float', int: 'Integer', long: 'Long', short: 'Short', byte: 'Byte', char: 'Character' })[type] ?? type;
  const omitted = dataset.components.filter(c => c.kind === 'placeholder').map(c => c.id);
  const result = { 'dataset.json': dataset,
    'metadata.json': { schemaVersion: 1, tagDefinitions: dataset.tagDefinitions ?? [], tagIndex: dataset.tagIndex ?? [], tagCoverage: dataset.tagCoverage ?? [], documents: dataset.documents ?? [], runtimeComponents: dataset.runtimeComponents ?? [], extractionNotes: dataset.extractionNotes ?? [],
      symbols: dataset.components.map(c => ({ id: c.id, tags: c.tags, tagClaims: c.tagClaims ?? [], documentation: c.documentation ?? [] })) },
    'projection-report.json': { schemaVersion: 1, nameCollisions: dataset.nameCollisions,
      runtimeComponents: dataset.runtimeComponents ?? [],
      mythicscribe: { omitted, reason: 'The existing custom-dataset API supports mechanics, conditions, targeters, and triggers; placeholder loading needs a separate adapter.' },
      wiki: { omitted, reason: 'The current wiki reference supports mechanics, conditions, targeters, and triggers.' } },
    'stellius-components.json': { schemaVersion: 1, inputHash: dataset.inputHash, syntax: dataset.syntax,
      components: dataset.components.map(c => ({ ...c, file: c.provenance.path })) } };
  const kinds = { mechanic: 'Mechanic', condition: 'Condition', targeter: 'Targeter', trigger: 'Trigger' };
  for (const source of dataset.sources) {
    const prefix = `mythicscribe/${source.id}`;
    const bundle = [];
    result[`wiki/${source.id}/components.json`] = { schemaVersion: 1, plugin: source.name, inputHash: dataset.inputHash, runtimeComponents: (dataset.runtimeComponents ?? []).filter(c => c.plugin === source.id),
      components: dataset.components.filter(c => c.plugin === source.id && kinds[c.kind]).map(c => ({
        id: c.id, kind: c.kind, name: c.name, aliases: c.aliases, description: c.description || documentation(c)[0]?.summary || '', author: c.author,
        tags: c.tags, tagClaims: c.tagClaims ?? [], documentation: documentation(c).map(d => ({ id: d.id, url: d.url })), platforms: c.platforms ?? [], variants: c.variants ?? [],
        attributes: c.attributes.map(a => ({ names: [a.name, ...a.aliases], type: editorType(a.type.replace(/^Placeholder/, '') || 'String'),
          placeholder: a.type.startsWith('Placeholder'), default: a.default === '' || a.default == null ? null : String(a.default) })),
      })) };
    for (const [kind, elementType] of Object.entries(kinds)) {
      const entries = dataset.components.filter(c => c.plugin === source.id && c.kind === kind).map(c => ({
        plugin: source.name, class: c.class, name: [c.name, ...c.aliases], description: c.description || documentation(c)[0]?.summary || '',
        link: documentation(c)[0]?.url ?? '', author: c.author, tags: c.tags, wiki_tags: wikiTags(c),
        metadata: { symbol: c.id, tagClaims: c.tagClaims ?? [], documentation: c.documentation ?? [], platforms: c.platforms ?? [], variants: c.variants ?? [] },
        attributes: c.attributes.map(a => ({ name: [a.name, ...a.aliases], type: editorType(a.type), description: a.description, default_value: String(a.default) })),
      }));
      result[`${prefix}/${kind}.json`] = entries;
      bundle.push({ elementType, pathOrUrl: `./${kind}.json` });
    }
    result[`${prefix}/bundle.json`] = bundle;
  }
  return result;
}

export async function publishBundle(dataset, output, options = {}) {
  await fs.mkdir(output, { recursive: true });
  const lock = path.join(output, '.publish-lock');
  try { await fs.mkdir(lock); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Another publisher owns this output directory. Retry after it finishes; inspect a stale lock after a crashed worker.');
    throw error;
  }
  try { return await writeBundle(dataset, output, options); }
  finally { await fs.rmdir(lock); }
}

async function writeBundle(dataset, output, { preview = false } = {}) {
  if (!dataset.complete && !preview) throw new Error(`Dataset has ${dataset.diagnostics.length} diagnostics; publication refused. Use --preview to inspect.`);
  if (dataset.sources.some(s => s.dirty || s.documentation?.some(d => d.dirty)) && !preview) throw new Error('Source checkouts contain local changes; publication refused. Use --preview to inspect.');
  const files = Object.fromEntries(Object.entries(projections(dataset)).map(([file, value]) => [file, json(value)]));
  const checksums = Object.fromEntries(Object.entries(files).map(([file, text]) => [file, hash(text)]));
  const id = hash(json(checksums));
  const manifest = { schemaVersion: 1, id, compilerVersion, audience: dataset.audience, complete: dataset.complete,
    inputHash: dataset.inputHash, files: checksums };
  files['manifest.json'] = json(manifest);
  const releases = path.join(output, preview ? 'previews' : 'releases');
  await fs.mkdir(releases, { recursive: true });
  const target = path.join(releases, id);
  let exists = false;
  try { await fs.stat(target); exists = true; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (exists) {
    for (const [file, text] of Object.entries(files)) {
      if (await fs.readFile(path.join(target, file), 'utf8') !== text) throw new Error(`Existing immutable bundle failed verification: ${id}/${file}`);
    }
  } else {
    const staging = path.join(releases, `.staging-${randomUUID()}`);
    await fs.mkdir(staging);
    try {
      for (const [file, text] of Object.entries(files)) {
        await fs.mkdir(path.dirname(path.join(staging, file)), { recursive: true });
        await fs.writeFile(path.join(staging, file), text);
      }
      await fs.rename(staging, target);
    } finally { await fs.rm(staging, { recursive: true, force: true }); }
  }
  if (!preview) {
    const temporary = path.join(output, `.latest-${randomUUID()}.json`);
    try {
      await fs.writeFile(temporary, json({ schemaVersion: 1, id, manifest: `releases/${id}/manifest.json`, sha256: hash(files['manifest.json']) }));
      await fs.rename(temporary, path.join(output, 'latest.json'));
    } finally { await fs.rm(temporary, { force: true }); }
  }
  return { id, directory: target, manifest };
}
