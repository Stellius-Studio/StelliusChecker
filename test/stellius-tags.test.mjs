import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { extractJava } from '../lib/java-extractor.mjs';
import { enrichMetadata, parseWikiMetadata } from '../lib/wiki-metadata.mjs';
import { buildDataset, projections, publishBundle } from '../lib/dataset.mjs';

const origin = { source: 'stellius/example', revision: 'abc', dirty: false, path: 'src/Example.java' };
const tag = { id: 'stellius:combat:damage', path: ['Combat', 'Damage'] };
const taxonomy = { schemaVersion: 1, tags: [tag], rules: [{ id: 'example-combat', source: origin.source,
  kinds: ['mechanic'], classPrefix: 'example.combat.', tags: [tag.id] }] };
const component = (extra = {}) => ({ id: 'stellius/example/mechanic/hit', name: 'hit', aliases: [],
  plugin: origin.source, kind: 'mechanic', class: 'example.combat.Hit', provenance: origin,
  tags: ['plugin:stellius/example', 'kind:mechanic'], ...extra });

test('StelliusTags accepts literals, a named value and same-class constants without inheriting into nested classes', () => {
  const result = extractJava(`package example;
@StelliusTags({DAMAGE, "effects:particle"})
@MythicMechanic(name="hit") class Hit {
  static final String DAMAGE = "combat:damage";
  @MythicCondition(name="nested") class Nested {}
}
@StelliusTags(value="combat:damage") @MythicCondition(name="check") class Check {}
`, origin);
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.components[0].declaredTagClaims.map(c => c.raw), ['combat:damage', 'effects:particle']);
  assert.equal(result.components[0].declaredTagClaims[0].provenance.line, 2);
  assert.deepEqual(result.components[1].declaredTagClaims, []);
  assert.equal(result.components[2].declaredTagClaims[0].raw, 'combat:damage');
});

test('Malformed, unresolved and orphan source declarations produce diagnostics', () => {
  for (const declaration of ['@StelliusTags({})', '@StelliusTags(Unknown.TAGS)', '@StelliusTags({1})', '@StelliusTags(tags="combat:damage")']) {
    const result = extractJava(`${declaration} @MythicMechanic(name="hit") class Hit {}`, origin);
    assert.ok(result.diagnostics.some(d => d.code === 'invalid-source-tags'), declaration);
  }
  assert.ok(extractJava('@StelliusTags("combat:damage") class Helper {}', origin).diagnostics.some(d => d.code === 'orphan-source-tags'));
  assert.ok(extractJava('@StelliusTags("combat:damage") record Record(int a) {}', origin).diagnostics.some(d => d.code === 'unsupported-declaration'));
});

test('Javadoc tags bind only to the adjacent declaration and skip code examples', () => {
  const result = extractJava(`
/**
 * <pre>
 * @stellius.tags fake:example
 * </pre>
 * @stellius.tags combat:damage, stellius:effects:particle
 */
@MythicMechanic(name="hit") class Hit {
  String fake = "/** @stellius.tags fake:literal */";
  @MythicCondition(name="nested") class Nested {}
}
/** @stellius.tags fake:detached */
class Helper {}
@MythicMechanic(name="second") class Second {}
`, origin);
  assert.deepEqual(result.components[0].declaredTagClaims.map(c => c.raw), ['combat:damage', 'stellius:effects:particle']);
  assert.deepEqual(result.components[1].declaredTagClaims, []);
  assert.deepEqual(result.components[2].declaredTagClaims, []);
  assert.equal(result.components[0].declaredTagClaims[0].provenance.extractor, 'stellius-source-javadoc');
});

test('Own wiki declarations coexist with Mythic comments and examples remain inert', () => {
  const parsed = parseWikiMetadata('<!--tag:Damage-->\n<!--stellius-tags:combat:damage, effects:particle-->\n\n```html\n<!--stellius-tags:fake:example-->\n```\n', origin);
  assert.deepEqual(parsed.tagClaims.map(c => c.id), ['mythic:damage']);
  assert.deepEqual(parsed.declaredTagClaims.map(c => c.raw), ['combat:damage', 'effects:particle']);
  assert.equal(parsed.declaredTagClaims[0].provenance.extractor, 'stellius-wiki-comment');
  assert.equal(parseWikiMetadata('<!--stellius-tags:-->', origin).diagnostics[0].severity, 'error');
});

test('Explicit own tags resolve against the controlled taxonomy, retain raw values, and propagate only to the bound symbol', () => {
  const doc = { id: 'wiki/hit', plugin: origin.source, ...parseWikiMetadata('<!--stellius-tags:Combat:Damage-->', origin),
    binding: { kind: 'mechanic', name: 'hit' }, provenance: origin };
  const own = component(), foreign = component({ id: 'other/mechanic/hit', plugin: 'other/plugin' });
  const result = enrichMetadata([own, foreign], [doc], { ...taxonomy, rules: [] });
  assert.ok(own.tags.includes(tag.id));
  assert.ok(!foreign.tags.includes(tag.id));
  assert.equal(own.tagClaims[0].raw, 'Combat:Damage');
  assert.deepEqual(result.tagIndex.find(t => t.tag === 'stellius:combat').symbols, [own.id]);
  assert.equal(result.tagCoverage.find(c => c.plugin === origin.source).declared, 1);
});

test('Unknown tags are retained for correction, cause errors and never invent taxonomy entries', () => {
  const own = component({ declaredTagClaims: [{ raw: 'combat:typo', provenance: origin }] });
  const result = enrichMetadata([own], [], { ...taxonomy, rules: [] });
  assert.equal(result.diagnostics[0].code, 'unknown-stellius-tag');
  assert.equal(result.diagnostics[0].severity, 'error');
  assert.equal(own.unresolvedTagClaims.length, 1);
  assert.ok(!result.tagDefinitions.some(t => t.id === 'stellius:combat:typo'));
});

test('Approved rules require exact source, kind and package boundaries and retain their rule identity', () => {
  const own = component(), sibling = component({ id: 'sibling', class: 'example.combatExtra.Hit' }),
    other = component({ id: 'other', plugin: 'other/plugin' }), kind = component({ id: 'condition', kind: 'condition' });
  const result = enrichMetadata([own, sibling, other, kind], [], taxonomy, { file: 'tags.json', contentHash: 'abc' });
  assert.ok(own.tags.includes(tag.id));
  assert.equal(own.tagClaims[0].rule, 'example-combat');
  assert.equal(own.tagClaims[0].provenance.declaration.path, origin.path);
  for (const record of [sibling, other, kind]) assert.ok(!record.tags.includes(tag.id));
  assert.equal(result.tagCoverage.find(c => c.plugin === origin.source).byRule, 1);
});

test('Removing a rule clears its tags on re-enrichment; exclusions suppress derived claims but preserve explicit declarations', () => {
  const own = component();
  enrichMetadata([own], [], taxonomy);
  enrichMetadata([own], [], { ...taxonomy, rules: [] });
  assert.ok(!own.tags.includes(tag.id));
  const excluded = { ...taxonomy, symbols: { [own.id]: { tags: [], excludeTags: [tag.id] } } };
  enrichMetadata([own], [], excluded);
  assert.ok(!own.tags.includes(tag.id));
  own.declaredTagClaims = [{ raw: 'combat:damage', provenance: { ...origin, extractor: 'stellius-source-annotation' } }];
  enrichMetadata([own], [], excluded);
  assert.ok(own.tags.includes(tag.id));
  assert.equal(own.tagClaims.length, 1);
});

test('Malformed rules and unknown exclusion tags are rejected before assignment', () => {
  for (const update of [{ classPrefix: 'example.combat' }, { source: '*' }, { kinds: [] }, { tags: ['mythic:damage'] }]) {
    assert.throws(() => enrichMetadata([], [], { ...taxonomy, rules: [{ ...taxonomy.rules[0], ...update }] }), /Invalid Stellius tag rule/);
  }
  assert.throws(() => enrichMetadata([], [], { ...taxonomy, rules: [...taxonomy.rules, ...taxonomy.rules] }), /Invalid Stellius tag rule/);
  assert.throws(() => enrichMetadata([], [], { ...taxonomy, symbols: { x: { tags: [], excludeTags: ['stellius:unknown'] } } }), /invalid Stellius tags/);
});

test('Shipped taxonomy validates and rules cover reviewed StarScript packages without assigning by symbol-name guesses', async () => {
  const shipped = JSON.parse(await fs.readFile(new URL('../data/tag-taxonomy.json', import.meta.url), 'utf8'));
  const own = component({ plugin: 'stellius/starscript', class: 'com.stelliusstudio.starscript.mechanic.redisvar.SetRedisMechanic' });
  const misleading = component({ id: 'misleading', plugin: 'stellius/starscript', name: 'damageprojectile', class: 'unreviewed.Example' });
  const result = enrichMetadata([own, misleading], [], shipped);
  assert.ok(own.tags.includes('stellius:data:persistence'));
  assert.ok(!misleading.tags.some(t => t.startsWith('stellius:')));
  assert.ok(result.tagDefinitions.length > 60);
});

test('Source and wiki tags survive the full builder and both projections; a later typo cannot replace the valid release', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'stellius-tag-roundtrip-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const git = (repo, args) => execFileSync('git', ['-C', path.join(root, repo), ...args], { stdio: 'pipe' });
  const commit = repo => { git(repo, ['add', '.']); git(repo, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'fixture']); };
  for (const repo of ['code', 'wiki']) { await fs.mkdir(path.join(root, repo)); git(repo, ['init', '--quiet']); }
  await fs.mkdir(path.join(root, 'code/src'));
  await fs.writeFile(path.join(root, 'code/src/Hit.java'), '@StelliusTags("combat:damage") @MythicMechanic(name="hit") class Hit {}');
  await fs.mkdir(path.join(root, 'wiki/Skills/Mechanics'), { recursive: true });
  const markdown = path.join(root, 'wiki/Skills/Mechanics/hit.md');
  await fs.writeFile(markdown, '<!--stellius-tags:effects:particle-->\n');
  commit('code'); commit('wiki');
  await fs.copyFile(new URL('../data/tag-taxonomy.json', import.meta.url), path.join(root, 'tags.json'));
  const config = { schemaVersion: 1, audience: 'restricted', taxonomy: 'tags.json', sources: [{ id: origin.source, name: 'Example', visibility: 'restricted', repository: 'code', javaRoots: ['src'],
    documentation: [{ space: 'example', repository: 'wiki', visibility: 'restricted', baseUrl: 'https://wiki.example.test/example' }] }] };
  const valid = await buildDataset(config, root);
  assert.equal(valid.complete, true);
  const output = projections(valid);
  assert.ok(output['wiki/stellius/example/components.json'].components[0].tags.includes('stellius:effects:particle'));
  assert.ok(output['mythicscribe/stellius/example/mechanic.json'][0].tags.includes('stellius:combat:damage'));
  assert.deepEqual(output['mythicscribe/stellius/example/mechanic.json'][0].wiki_tags, []);
  assert.equal(output['metadata.json'].tagCoverage[0].declared, 1);
  const out = path.join(root, 'out'); await publishBundle(valid, out);
  const active = await fs.readFile(path.join(out, 'latest.json'), 'utf8');
  await fs.writeFile(markdown, '<!--stellius-tags:effects:typo-->\n'); commit('wiki');
  const invalid = await buildDataset(config, root);
  assert.equal(invalid.complete, false);
  assert.equal(invalid.tagCoverage[0].unresolvedDocuments, 1);
  await assert.rejects(publishBundle(invalid, out), /publication refused/);
  assert.equal(await fs.readFile(path.join(out, 'latest.json'), 'utf8'), active);
});
