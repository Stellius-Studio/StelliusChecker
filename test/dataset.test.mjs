import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildDataset, publishBundle, projections, json, hash } from '../lib/dataset.mjs';
import { extractJava } from '../lib/java-extractor.mjs';

const origin = { source: 'test/plugin', path: 'src/Example.java', revision: 'abc', dirty: false };
const example = `package example;
// @MythicMechanic(name="fake") class Fake {}
@Deprecated
@MythicMechanic(name="damage", aliases={"d"}, description="Damage (target) " + "safely")
public final class Example {
  static final String AMOUNT = "amount";
  static final String[] ALIASES = {"a", "power"};
  @MythicFields({@MythicField(name=AMOUNT, aliases=ALIASES, defValue="1", premium=true),
    @MythicField(name="message", description="He said \\"hello\\"", defValue="hello")})
  String amount;
  @MythicCondition(name="nested") public static class Nested {
    @MythicField(name="nestedField") boolean flag;
  }
}`.replaceAll('\\\\"', '\\"');

test('Java syntax parser handles comments, additional annotations, nested classes, repeatable fields and constants', () => {
  const result = extractJava(example, origin);
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.components.map(c => c.name), ['damage', 'nested']);
  assert.equal(result.components[0].class, 'example.Example');
  assert.equal(result.components[0].description, 'Damage (target) safely');
  assert.deepEqual(result.components[0].attributes[0].aliases, ['a', 'power']);
  assert.equal(result.components[0].attributes[0].default, '1');
  assert.equal(result.components[0].attributes[0].premium, true);
  assert.equal(result.components[0].attributes[1].description, 'He said "hello"');
  assert.equal(result.components[1].class, 'example.Example.Nested');
  assert.deepEqual(result.components[1].attributes.map(a => a.name), ['nestedField']);
  assert.equal(result.components[0].provenance.line, 4);
});

test('Unresolved metadata is reported rather than silently discarded', () => {
  const result = extractJava('@MythicMechanic(name=Names.UNKNOWN) class A {}', origin);
  assert.equal(result.components.length, 0);
  assert.ok(result.diagnostics.some(d => d.code === 'unresolved-annotation'));
});

test('Mythic placeholders, StarScript extension types, and text-block descriptions are recognized', () => {
  const result = extractJava(`
@MythicPlaceholder(placeholder="instance.*.contains.*", aliases="contained") class P {}
@ScriptedExtension(name="custom", type=ExtensionType.MECHANIC) class Extension {}
@MythicMechanic(name="text", description="""
    First line
      Second line
    """) class Text {}
`, origin);
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.components.map(c => c.kind), ['placeholder', 'mechanic', 'mechanic']);
  assert.equal(result.components[0].name, 'instance.*.contains.*');
  assert.deepEqual(result.components[0].aliases, ['contained']);
  assert.equal(result.components[2].description, 'First line\n  Second line\n');
});

test('Annotations on unsupported declarations cannot disappear silently', () => {
  const result = extractJava('@MythicMechanic(name="record") record R(int value) {}', origin);
  assert.equal(result.diagnostics[0].code, 'unsupported-declaration');
});

test('Trigger constructors and factories are extracted; dynamic helper names are reported', () => {
  const result = extractJava(`class A { void f(String dynamic) {
    new TriggerDefinition("join", null, null);
    TriggerDefinition.scheduled("timer");
    TriggerDefinition.consoleMessage("console");
    new TriggerDefinition(dynamic, null, null);
  } }`, origin);
  assert.deepEqual(result.components.map(c => c.name), ['onjoin', 'ontimer', 'onconsole']);
  assert.equal(result.diagnostics[0].code, 'unresolved-trigger');
});

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'stellius-checker-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const repository = path.join(directory, 'repo');
  await fs.mkdir(path.join(repository, 'src'), { recursive: true });
  await fs.writeFile(path.join(repository, 'src', 'Example.java'), example);
  const git = args => execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe' });
  git(['init', '--quiet']); git(['add', '.']);
  git(['-c', 'user.name=Checker Fixture', '-c', 'user.email=checker@example.invalid', 'commit', '--quiet', '-m', 'fixture']);
  const config = { schemaVersion: 1, audience: 'restricted', sources: [
    { id: 'stellius/one', name: 'One', visibility: 'restricted', repository: './repo', javaRoots: ['src'] },
    { id: 'stellius/two', name: 'Two', visibility: 'restricted', repository: './repo', javaRoots: ['src'] },
  ] };
  return { directory, repository, config, output: path.join(directory, 'output'), git };
}

test('Cross-plugin duplicate names survive; builds and release IDs are deterministic', async t => {
  const f = await fixture(t);
  const a = await buildDataset(f.config, f.directory);
  const b = await buildDataset(f.config, f.directory);
  assert.equal(json(a), json(b));
  assert.equal(a.components.filter(c => c.name === 'damage').length, 2);
  assert.equal(new Set(a.components.map(c => c.id)).size, 4);
  assert.ok(a.nameCollisions.some(c => c.name === 'mechanic/damage' && c.symbols.length === 2));
  const publishedA = await publishBundle(a, f.output);
  const publishedB = await publishBundle(b, f.output);
  assert.equal(publishedA.id, publishedB.id);
  const pointer = JSON.parse(await fs.readFile(path.join(f.output, 'latest.json')));
  assert.equal(pointer.sha256, hash(await fs.readFile(path.join(f.output, pointer.manifest))));
  assert.ok(!json(a).includes(f.directory));
});

test('MythicScribe projection follows its existing per-kind Bundle/Mechanic contract', async t => {
  const f = await fixture(t);
  const dataset = await buildDataset(f.config, f.directory);
  const files = projections(dataset);
  const bundle = files['mythicscribe/stellius/one/bundle.json'];
  assert.deepEqual(bundle.map(e => e.elementType), ['Mechanic', 'Condition', 'Targeter', 'Trigger']);
  const mechanic = files['mythicscribe/stellius/one/mechanic.json'][0];
  assert.equal(mechanic.plugin, 'One');
  assert.deepEqual(mechanic.name, ['damage', 'd']);
  assert.deepEqual(mechanic.attributes[0].name, ['amount', 'a', 'power']);
  assert.equal(mechanic.attributes[0].default_value, '1');
  assert.equal(typeof mechanic.link, 'string');
  assert.equal(files['stellius-components.json'].schemaVersion, 1);
  assert.equal(files['stellius-components.json'].components.length, dataset.components.length);
  const wiki = files['wiki/stellius/one/components.json'];
  assert.equal(wiki.plugin, 'One');
  const wikiMechanic = wiki.components.find(c => c.kind === 'mechanic');
  assert.deepEqual(wikiMechanic.attributes[0].names, mechanic.attributes[0].name);
  assert.equal(wikiMechanic.attributes[0].default, mechanic.attributes[0].default_value);
  assert.equal(wiki.components.find(c => c.kind === 'condition').attributes[0].type, 'Boolean');
});

test('Changed source bytes change input hash even when HEAD stays the same; dirty data cannot activate', async t => {
  const f = await fixture(t);
  const a = await buildDataset(f.config, f.directory);
  await publishBundle(a, f.output);
  const pointer = await fs.readFile(path.join(f.output, 'latest.json'), 'utf8');
  await fs.appendFile(path.join(f.repository, 'src', 'Example.java'), '\n// changed\n');
  const b = await buildDataset(f.config, f.directory);
  assert.notEqual(a.inputHash, b.inputHash);
  assert.equal(a.sources[0].revision, b.sources[0].revision);
  await assert.rejects(publishBundle(b, f.output), /local changes/);
  await publishBundle(b, f.output, { preview: true });
  assert.equal(await fs.readFile(path.join(f.output, 'latest.json'), 'utf8'), pointer);
});

test('Broken Java blocks activation and preserves the last good release; duplicate declarations are reported but do not block', async t => {
  const f = await fixture(t);
  const good = await buildDataset(f.config, f.directory);
  await publishBundle(good, f.output);
  const pointer = await fs.readFile(path.join(f.output, 'latest.json'), 'utf8');
  await fs.writeFile(path.join(f.repository, 'src', 'Broken.java'), 'class Broken {');
  await fs.writeFile(path.join(f.repository, 'src', 'Duplicate.java'), '@MythicMechanic(name="damage") class Duplicate {}');
  const bad = await buildDataset(f.config, f.directory);
  assert.equal(bad.complete, false);
  assert.ok(bad.diagnostics.some(d => d.code === 'java-parse-failed'));
  assert.ok(bad.diagnostics.some(d => d.code === 'duplicate-symbol'));
  await assert.rejects(publishBundle(bad, f.output), /publication refused/);
  await fs.rm(path.join(f.repository, 'src', 'Broken.java'));
  const duplicatesOnly = await buildDataset(f.config, f.directory);
  assert.equal(duplicatesOnly.complete, true);
  assert.ok(duplicatesOnly.diagnostics.some(d => d.code === 'duplicate-symbol'));
  await fs.writeFile(path.join(f.repository, 'src', 'Broken.java'), 'class Broken {');
  await publishBundle(bad, f.output, { preview: true });
  assert.equal(await fs.readFile(path.join(f.output, 'latest.json'), 'utf8'), pointer);
});

test('Existing immutable bundle corruption is detected before pointer activation', async t => {
  const f = await fixture(t);
  const dataset = await buildDataset(f.config, f.directory);
  const release = await publishBundle(dataset, f.output);
  const pointer = await fs.readFile(path.join(f.output, 'latest.json'), 'utf8');
  await fs.writeFile(path.join(release.directory, 'dataset.json'), '{}');
  await assert.rejects(publishBundle(dataset, f.output), /failed verification/);
  assert.equal(await fs.readFile(path.join(f.output, 'latest.json'), 'utf8'), pointer);
});

test('Public output rejects restricted inputs and empty roots instead of publishing a partial feed', async t => {
  const f = await fixture(t);
  await assert.rejects(buildDataset({ ...f.config, audience: 'public' }, f.directory), /Restricted source/);
  await fs.mkdir(path.join(f.repository, 'empty'));
  f.config.sources[0].javaRoots = ['empty'];
  await assert.rejects(buildDataset(f.config, f.directory), /No Java files/);
});

test('Source roots outside the declared repository are rejected', async t => {
  const f = await fixture(t);
  f.config.sources[0].javaRoots = ['..'];
  await assert.rejects(buildDataset(f.config, f.directory), /escapes repository/);
});

test('An active publisher lock prevents concurrent activation', async t => {
  const f = await fixture(t);
  const dataset = await buildDataset(f.config, f.directory);
  await fs.mkdir(path.join(f.output, '.publish-lock'), { recursive: true });
  await assert.rejects(publishBundle(dataset, f.output), /Another publisher/);
  await assert.rejects(fs.stat(path.join(f.output, 'latest.json')), { code: 'ENOENT' });
});
