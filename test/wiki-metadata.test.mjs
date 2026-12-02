import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseWikiMetadata, documentationBinding, enrichMetadata } from '../lib/wiki-metadata.mjs';
import { buildDataset, publishBundle, projections, hash } from '../lib/dataset.mjs';

const provenance = { source: 'mythiccraft/mythicmobs', space: 'mythicmobs', path: 'Skills/Mechanics/Damage.md', revision: 'abc', dirty: false, contentHash: 'def' };
const page = `## Description
Damages the target entity.

## Aliases
- [x] d
- [ ] draft

<!--TAGS-->
<!--tag:Damage-->
<!--tag:Effect:Particle-->
`;
const component = (plugin = provenance.source, name = 'damage', aliases = ['d']) => ({
  id: `${plugin}/mechanic/${name}`, plugin, source: 'MythicMobs', kind: 'mechanic', name, aliases,
  tags: [`plugin:${plugin}`, 'kind:mechanic'], class: 'Example', description: '', attributes: [],
});
const document = (text = page, origin = provenance) => ({
  id: `${origin.source}/wiki/${origin.space}/${encodeURIComponent(origin.path)}`, plugin: origin.source,
  ...parseWikiMetadata(text, origin), binding: { kind: 'mechanic', name: 'Damage' }, provenance: origin,
  url: 'https://wiki.mythiccraft.io/mythicmobs/Skills/Mechanics/Damage',
});
const taxonomy = {
  schemaVersion: 1,
  tags: [{ id: 'stellius:combat:damage', path: ['Combat', 'Damage'] }, { id: 'stellius:tutorial', path: ['Tutorial'] }],
  mappings: [{ from: 'mythic:damage', to: 'stellius:combat:damage' }],
  symbols: { 'mythiccraft/mythicmobs/mechanic/damage': { tags: ['stellius:tutorial'] } },
};

test('Mythic tag comments retain hierarchy, spelling, aliases and exact provenance', () => {
  const result = parseWikiMetadata(page, provenance);
  assert.deepEqual(result.aliases, ['d']);
  assert.equal(result.summary, 'Damages the target entity.');
  assert.deepEqual(result.tagClaims.map(t => t.raw), ['Damage', 'Effect:Particle']);
  assert.deepEqual(result.tagClaims[1].path, ['Effect', 'Particle']);
  assert.equal(result.tagClaims[1].id, 'mythic:effect:particle');
  assert.equal(result.tagClaims[1].provenance.line, 10);
  assert.equal(result.tagClaims[1].provenance.revision, 'abc');
});

test('Tags shown in fenced/inline/indented code, quoted examples and HTML examples are not metadata', () => {
  const result = parseWikiMetadata('`<!--tag:Inline-->`\n\n```html\n<!--tag:Fenced-->\n```\n\n    <!--tag:Indented-->\n\n> <!--tag:Quoted-->\n\n<pre><!--tag:HtmlExample--></pre>\n\n<!--tag:Real-->\n', provenance);
  assert.deepEqual(result.tagClaims.map(t => t.raw), ['Real']);
});

test('Type/inheritance hints remain distinct from search tags and malformed tags are reported', () => {
  const result = parseWikiMetadata('<!--type:Particle-->\n<!--extends:SkillMechanic-->\n<!--tag:-->\n<!--tag:Effect::Sound-->\n', provenance);
  assert.equal(result.tagClaims.length, 0);
  assert.deepEqual(result.annotations.map(a => a.kind), ['type', 'extends']);
  assert.equal(result.diagnostics.length, 2);
});

test('Specific path rules identify aura components without treating nested pages as ordinary mechanics', () => {
  assert.equal(documentationBinding('Skills/Mechanics/Damage.md').kind, 'mechanic');
  assert.equal(documentationBinding('Skills/Mechanics/AuraComponents/Fear.md').kind, 'auracomponent');
  assert.equal(documentationBinding('Skills/Mechanics/Other/Example.md'), null);
  assert.equal(documentationBinding('Skills/Tags/Mechanic-Tags.md'), null);
});

test('Bindings are plugin-scoped, support aliases, and keep upstream and local taxonomy separate', () => {
  const own = component(), other = component('stellius/other');
  const doc = document();
  const result = enrichMetadata([own, other], [doc], taxonomy, { file: 'tags.json', contentHash: '123' });
  assert.ok(own.tags.includes('mythic:damage'));
  assert.ok(own.tags.includes('stellius:combat:damage'));
  assert.ok(own.tags.includes('stellius:tutorial'));
  assert.ok(!other.tags.includes('mythic:damage'));
  assert.equal(own.tagClaims.find(c => c.id === 'mythic:damage').raw, 'Damage');
  assert.equal(own.tagClaims.find(c => c.id === 'stellius:combat:damage').via, 'mythic:damage');
  assert.equal(result.tagDefinitions.find(t => t.id === 'mythic:effect:particle').parent, 'mythic:effect');
  assert.ok(result.tagDefinitions.some(t => t.id === 'stellius:combat'));
  assert.deepEqual(result.tagIndex.find(t => t.tag === 'mythic:effect').symbols, [own.id]);
  assert.deepEqual(result.tagIndex.find(t => t.tag === 'mythic:effect').directSymbols, []);
  assert.deepEqual(result.tagIndex.find(t => t.tag === 'mythic:effect:particle').directSymbols, [own.id]);
  assert.deepEqual(own.documentation, [doc.id]);
});

test('Ambiguous identities never attach wiki metadata to an arbitrary source declaration', () => {
  const one = component(), two = component(provenance.source, 'different', ['damage']);
  const result = enrichMetadata([one, two], [document()]);
  assert.equal(result.documentationBindings.length, 0);
  assert.equal(result.unmatchedDocumentation[0].outcome, 'ambiguous');
  assert.ok(!one.tags.includes('mythic:damage'));
});

test('Removing an upstream tag removes its mapped classification while explicit local tags survive', () => {
  const own = component();
  const result = enrichMetadata([own], [document('## Description\nDamage.\n')], taxonomy);
  assert.ok(!own.tags.includes('mythic:damage'));
  assert.ok(!own.tags.includes('stellius:combat:damage'));
  assert.ok(own.tags.includes('stellius:tutorial'));
  assert.ok(result.tagDefinitions.some(t => t.id === 'stellius:tutorial'));
});

test('A tagged document remains in the dataset when its source symbol is not supported', () => {
  const doc = document();
  const result = enrichMetadata([], [doc]);
  assert.deepEqual(doc.tags, ['mythic:damage', 'mythic:effect:particle']);
  assert.equal(result.unmatchedDocumentation.length, 1);
  assert.ok(result.diagnostics.some(d => d.code === 'unmatched-wiki-binding'));
});

test('Invalid local taxonomy cannot rename imported tags or silently invent mapping targets', () => {
  assert.throws(() => enrichMetadata([], [], { schemaVersion: 1, tags: [{ id: 'mythic:damage', path: ['Damage'] }] }), /Invalid/);
  assert.throws(() => enrichMetadata([], [], { schemaVersion: 1, tags: [], mappings: [{ from: 'mythic:damage', to: 'stellius:missing' }] }), /Invalid/);
});

test('Wiki-only edits change the dataset input hash and all consumer projections preserve tag information', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'wiki-metadata-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const git = (repo, args) => execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe' });
  for (const name of ['code', 'wiki']) {
    await fs.mkdir(path.join(root, name), { recursive: true }); git(path.join(root, name), ['init', '--quiet']);
  }
  await fs.mkdir(path.join(root, 'code/src'));
  await fs.writeFile(path.join(root, 'code/src/Example.java'), '@MythicMechanic(name="damage", aliases={"d"}) class Example {}');
  await fs.mkdir(path.join(root, 'wiki/Skills/Mechanics'), { recursive: true });
  const markdown = path.join(root, 'wiki/Skills/Mechanics/Damage.md');
  await fs.writeFile(markdown, page);
  for (const name of ['code', 'wiki']) {
    git(path.join(root, name), ['add', '.']); git(path.join(root, name), ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'fixture']);
  }
  await fs.writeFile(path.join(root, 'tags.json'), JSON.stringify(taxonomy));
  const config = { schemaVersion: 1, audience: 'restricted', taxonomy: 'tags.json', sources: [{ id: provenance.source, name: 'MythicMobs', repository: 'code', visibility: 'restricted', javaRoots: ['src'],
    documentation: [{ space: 'mythicmobs', repository: 'wiki', visibility: 'public', baseUrl: 'https://wiki.mythiccraft.io/mythicmobs' }] }] };
  const a = await buildDataset(config, root);
  assert.equal(a.complete, true);
  const c = a.components[0];
  assert.ok(c.tags.includes('mythic:damage'));
  const output = projections(a);
  assert.equal(output['mythicscribe/mythiccraft/mythicmobs/mechanic.json'][0].link, 'https://wiki.mythiccraft.io/mythicmobs/Skills/Mechanics/Damage');
  assert.deepEqual(output['mythicscribe/mythiccraft/mythicmobs/mechanic.json'][0].wiki_tags, ['Damage', 'Effect:Particle']);
  assert.ok(output['wiki/mythiccraft/mythicmobs/components.json'].components[0].tags.includes('stellius:combat:damage'));
  assert.equal(output['metadata.json'].documents.length, 1);
  await fs.appendFile(markdown, '<!--tag:Projectile-->\n');
  await fs.mkdir(path.join(root, 'wiki/Skills/Tags'), { recursive: true });
  const legacy = Buffer.from([35, 32, 76, 101, 103, 97, 99, 121, 10, 150]);
  await fs.writeFile(path.join(root, 'wiki/Skills/Tags/Legacy.md'), legacy);
  const b = await buildDataset(config, root);
  assert.notEqual(a.inputHash, b.inputHash);
  assert.equal(a.sources[0].revision, b.sources[0].revision);
  assert.ok(b.components[0].tags.includes('mythic:projectile'));
  assert.ok(b.diagnostics.some(d => d.code === 'wiki-encoding'));
  assert.equal(b.documents.find(d => d.provenance.path === 'Skills/Tags/Legacy.md').provenance.contentHash, hash(legacy));
  await assert.rejects(publishBundle(b, path.join(root, 'out')), /local changes/);
});


test('Reviewed document rules classify unbound wiki pages independently of Java extraction', () => {
  const origin = { ...provenance, space: 'other', path: 'Guides/Setup.md' };
  const doc = { ...document('Setup guide', origin), space: 'other', binding: null };
  const policy = { schemaVersion: 1, tags: [{ id: 'stellius:documentation:guide', path: ['Documentation', 'Guide'] }],
    documentRules: [{ id: 'guides', prefixes: ['guides'], tags: ['stellius:documentation:guide'] }] };
  const result = enrichMetadata([], [doc], policy, { path: 'data/tag-taxonomy.json' });
  assert.deepEqual(doc.tags, ['stellius:documentation:guide']);
  assert.equal(doc.tagClaims[0].provenance.extractor, 'document-tag-rule');
  assert.equal(result.tagCoverage[0].taggedDocuments, 1);
  for (const update of [{ space: 'unrelated' }, { prefixes: ['guides-other'] }, { prefixes: [], files: ['setup.md'] }]) {
    const fresh = { ...document('Setup guide', origin), space: 'other', binding: null };
    enrichMetadata([], [fresh], { ...policy, documentRules: [{ ...policy.documentRules[0], ...update }] });
    assert.deepEqual(fresh.tags, []);
  }
  for (const update of [{ prefixes: ['../guides'] }, { tags: ['stellius:unknown'] }, { prefixes: [] }]) {
    assert.throws(() => enrichMetadata([], [], { ...policy, documentRules: [{ ...policy.documentRules[0], ...update }] }), /Invalid document tag rule/);
  }
});


test('Document-derived tags reach only uniquely bound components with rule provenance', () => {
  const d = { ...document('Damage description'), space: 'mythicmobs' }, c = component();
  const policy = { schemaVersion: 1, tags: [{ id: 'stellius:reference:mechanic', path: ['Reference', 'Mechanic'] }],
    documentRules: [{ id: 'mechanics', space: 'mythicmobs', prefixes: ['skills/mechanics'], tags: ['stellius:reference:mechanic'] }] };
  enrichMetadata([c], [d], policy);
  assert.ok(c.tags.includes('stellius:reference:mechanic'));
  assert.equal(c.tagClaims[0].provenance.extractor, 'document-tag-rule');
  const ambiguous = component(), duplicate = component();
  enrichMetadata([ambiguous, duplicate], [{ ...document('Damage description'), space: 'mythicmobs' }], policy);
  assert.equal(ambiguous.tags.includes('stellius:reference:mechanic'), false);
});
