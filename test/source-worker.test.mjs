import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { updateSources, validateRegistry } from '../lib/source-worker.mjs';

async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'source-worker-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const state = path.join(root, 'worker');
  const sources = [];
  function git(repository, args) { return execFileSync('git', ['-C', repository, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim(); }
  async function repository(id, text) {
    const directory = path.join(root, id);
    await fs.mkdir(path.join(directory, 'src'), { recursive: true });
    await fs.writeFile(path.join(directory, 'src', 'Example.java'), text);
    git(directory, ['init', '--quiet', '--initial-branch=main']);
    git(directory, ['add', '.']);
    git(directory, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'Initial source']);
    const source = { id: `stellius/${id}`, name: id, remote: directory, branch: 'main', visibility: 'restricted', javaRoots: ['src'] };
    sources.push(source);
    return directory;
  }
  const registry = { schemaVersion: 1, sources };
  const run = () => updateSources(registry, root, state, { allowLocalRemotes: true });
  const commit = directory => { git(directory, ['add', '.']); git(directory, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'Update source']); };
  return { root, state, registry, repository, run, commit, git };
}

test('One broken plugin does not stop another; unchanged inputs are not rebuilt', async t => {
  const f = await setup(t);
  await f.repository('broken', 'class Broken {');
  const good = await f.repository('good', '@MythicMechanic(name="first") class Good {}');
  const first = await f.run();
  assert.deepEqual(first.sources.map(s => s.status), ['blocked', 'current']);
  const pointer = path.join(f.state, 'sources/stellius/good/restricted/latest.json');
  const active = await fs.readFile(pointer, 'utf8');
  const second = await f.run();
  assert.ok(second.sources.every(s => s.unchanged));
  assert.equal(second.sources[1].lastBuiltAt, first.sources[1].lastBuiltAt);
  assert.equal(await fs.readFile(pointer, 'utf8'), active);
  await fs.writeFile(path.join(good, 'src/Example.java'), '@MythicMechanic(name="second") class Good {}');
  f.commit(good);
  const third = await f.run();
  assert.notEqual(third.sources[1].lastGood.revision, first.sources[1].lastGood.revision);
  assert.equal(third.sources[0].status, 'blocked');
});

test('A taxonomy-only rule change rebuilds tags with the same source revision and then caches the result', async t => {
  const f = await setup(t);
  await f.repository('plugin', '@MythicMechanic(name="example") class Example {}');
  f.registry.taxonomy = 'tags.json';
  const taxonomy = { schemaVersion: 1, tags: [{ id: 'stellius:combat:damage', path: ['Combat', 'Damage'] }], rules: [] };
  await fs.writeFile(path.join(f.root, 'tags.json'), JSON.stringify(taxonomy));
  const first = await f.run();
  assert.equal(first.sources[0].status, 'current');
  taxonomy.rules.push({ id: 'reviewed-plugin', source: 'stellius/plugin', kinds: ['mechanic'], tags: ['stellius:combat:damage'] });
  await fs.writeFile(path.join(f.root, 'tags.json'), JSON.stringify(taxonomy));
  const second = await f.run();
  assert.equal(second.sources[0].head, first.sources[0].head);
  assert.notEqual(second.sources[0].lastGood.bundle, first.sources[0].lastGood.bundle);
  const dataset = JSON.parse(await fs.readFile(path.join(f.state, 'sources/stellius/plugin/restricted/releases', second.sources[0].lastGood.bundle, 'dataset.json')));
  assert.ok(dataset.components[0].tags.includes('stellius:combat:damage'));
  const third = await f.run();
  assert.equal(third.sources[0].unchanged, true);
});

test('Opted-in wiki tags follow validated releases, recover missing feeds on cache hits, and retain last-good tags on failure', async t => {
  const f = await setup(t);
  const code = await f.repository('plugin', '@StelliusTags("combat:damage") @MythicMechanic(name="example") class Example {}');
  const wiki = await f.repository('docs', 'class Docs {}'); f.registry.sources.pop();
  await fs.mkdir(path.join(wiki, 'Skills/Mechanics'), { recursive: true });
  await fs.writeFile(path.join(wiki, 'Skills/Mechanics/example.md'), '# Example\n'); f.commit(wiki);
  const source = f.registry.sources[0]; source.wikiTags = true;
  source.documentation = [{ space: 'plugin', remote: wiki, branch: 'main', visibility: 'public', baseUrl: 'https://wiki.example.test/plugin' }];
  f.registry.taxonomy = 'tags.json';
  await fs.writeFile(path.join(f.root, 'tags.json'), JSON.stringify({ schemaVersion: 1, tags: [{ id: 'stellius:combat:damage', path: ['Combat', 'Damage'] }] }));
  const directory = path.join(f.root, 'wiki-tags'), file = path.join(directory, 'stellius/plugin.json');
  const run = () => updateSources(f.registry, f.root, f.state, { allowLocalRemotes: true, wikiTagsDirectory: directory });
  assert.equal((await run()).sources[0].status, 'current');
  const valid = await fs.readFile(file, 'utf8');
  assert.deepEqual(JSON.parse(valid).documents[0].tags, ['stellius:combat:damage']);
  const componentsFile = path.join(directory, 'stellius/plugin.components.json');
  const feed = JSON.parse(await fs.readFile(componentsFile, 'utf8'));
  assert.equal(feed.space, 'plugin');
  assert.deepEqual(feed.components[0].tags, ['stellius:combat:damage']);
  assert.ok(feed.tagDefinitions.some(d => d.id === 'stellius:combat:damage' && d.label));
  assert.deepEqual(feed.components.map(c => [c.kind, c.name]), [['mechanic', 'example']]);
  assert.deepEqual(Object.keys(feed.components[0]).sort(), ['aliases', 'attributes', 'description', 'kind', 'name', 'tags']);
  await fs.unlink(file); assert.equal((await run()).sources[0].unchanged, true);
  assert.equal(await fs.readFile(file, 'utf8'), valid);
  await fs.writeFile(path.join(code, 'src/Example.java'), 'class Example {'); f.commit(code);
  assert.equal((await run()).sources[0].status, 'blocked');
  assert.equal(await fs.readFile(file, 'utf8'), valid);
  source.wikiTags = false; await run();
  await assert.rejects(fs.readFile(file), { code: 'ENOENT' });
  await assert.rejects(fs.readFile(componentsFile), { code: 'ENOENT' });
});

test('Worker reads configured remote branch and preserves unpublished working edits', async t => {
  const f = await setup(t);
  const original = await f.repository('plugin', '@MythicMechanic(name="committed") class Good {}');
  await fs.writeFile(path.join(original, 'src/Example.java'), '@MythicMechanic(name="unpublished") class Good {}');
  const report = await f.run();
  assert.equal(report.sources[0].status, 'current');
  const dataset = JSON.parse(await fs.readFile(path.join(f.state, 'sources/stellius/plugin/restricted/releases', report.sources[0].lastGood.bundle, 'dataset.json')));
  assert.equal(dataset.components[0].name, 'committed');
  assert.match(await fs.readFile(path.join(original, 'src/Example.java'), 'utf8'), /unpublished/);
});

test('A later extraction failure preserves the last-good dataset', async t => {
  const f = await setup(t);
  const original = await f.repository('plugin', '@MythicMechanic(name="good") class Good {}');
  const first = await f.run();
  const pointer = path.join(f.state, 'sources/stellius/plugin/restricted/latest.json');
  const active = await fs.readFile(pointer, 'utf8');
  await fs.writeFile(path.join(original, 'src/Example.java'), 'class Broken {'); f.commit(original);
  const second = await f.run();
  assert.equal(second.sources[0].status, 'blocked');
  assert.deepEqual(second.sources[0].lastGood, first.sources[0].lastGood);
  assert.equal(await fs.readFile(pointer, 'utf8'), active);
});

test('Rewritten remote history is accepted and replaces the active feed', async t => {
  const f = await setup(t);
  const original = await f.repository('plugin', '@MythicMechanic(name="old") class Good {}');
  const first = await f.run();
  await fs.writeFile(path.join(original, 'src/Example.java'), '@MythicMechanic(name="new") class Good {}');
  f.git(original, ['add', '.']);
  f.git(original, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--amend', '--quiet', '-m', 'Rewritten source']);
  const second = await f.run();
  assert.equal(second.sources[0].status, 'current');
  assert.notEqual(second.sources[0].lastGood.revision, first.sources[0].lastGood.revision);
});

test('Repositories without a supported source adapter remain visible and synchronized', async t => {
  const f = await setup(t);
  await f.repository('plugin', 'class Plain {}');
  f.registry.sources[0].javaRoots = [];
  const result = await f.run();
  assert.equal(result.sources[0].status, 'needs-adapter');
  assert.match(result.sources[0].head, /^[a-f0-9]{40}$/);
});

test('Registry rejects duplicate IDs, credential URLs and unsafe branch/root paths', () => {
  const source = { id: 'stellius/plugin', name: 'Plugin', remote: 'https://github.com/Stellius-Studio/Plugin.git', branch: 'main', visibility: 'restricted', javaRoots: ['src/main/java'] };
  assert.throws(() => validateRegistry({ schemaVersion: 1, sources: [source, source] }), /duplicate/);
  for (const change of [{ remote: 'https://user:secret@example.com/repo.git' }, { branch: '../main' }, { javaRoots: ['../../other'] }]) {
    assert.throws(() => validateRegistry({ schemaVersion: 1, sources: [{ ...source, ...change }] }));
  }
});

test('Changing compiler inputs rebuilds an unchanged source and retention stays bounded', async t => {
  const f = await setup(t);
  await f.repository('plugin', '@MythicMechanic(name="good") class Good {}');
  f.registry.syntax = 'syntax.json';
  let previous;
  for (let i = 0; i < 5; i++) {
    await fs.writeFile(path.join(f.root, 'syntax.json'), JSON.stringify({ documentTypes: [], revision: i }));
    const report = await f.run();
    assert.equal(report.sources[0].status, 'current');
    if (previous) assert.notEqual(report.sources[0].lastGood.bundle, previous);
    previous = report.sources[0].lastGood.bundle;
  }
  const releases = await fs.readdir(path.join(f.state, 'sources/stellius/plugin/restricted/releases'));
  assert.equal(releases.length, 3);
  assert.ok(releases.includes(previous));
});

test('An unchanged source cannot report current when its active dataset is corrupted', async t => {
  const f = await setup(t);
  await f.repository('plugin', '@MythicMechanic(name="good") class Good {}');
  const first = await f.run();
  await fs.writeFile(path.join(f.state, 'sources/stellius/plugin/restricted/releases', first.sources[0].lastGood.bundle, 'dataset.json'), '{}');
  const second = await f.run();
  assert.equal(second.sources[0].status, 'failed');
  assert.match(second.sources[0].reason, /content failed verification/);
});

test('A branch advancing beyond the shallow window is verified without a false rewrite failure', async t => {
  const f = await setup(t);
  const original = await f.repository('plugin', '@MythicMechanic(name="good") class Good {}');
  const first = await f.run();
  for (let i = 0; i < 35; i++) f.git(original, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '--allow-empty', '-m', `Advance ${i}`]);
  const second = await f.run();
  assert.equal(second.sources[0].status, 'current');
  assert.notEqual(second.sources[0].lastGood.revision, first.sources[0].lastGood.revision);
});

test('A crashed extraction child cannot stop later sources and leaves no temporary request files', async t => {
  const f = await setup(t);
  await f.repository('bad', '@MythicMechanic(name="bad") class Bad {}');
  await f.repository('good', '@MythicMechanic(name="good") class Good {}');
  f.registry.sources[0].javaRoots = ['missing-source-root'];
  const report = await f.run();
  assert.equal(report.sources[0].status, 'failed');
  assert.match(report.sources[0].reason, /Source extraction process failed/);
  assert.equal(report.sources[1].status, 'current');
  const files = await fs.readdir(path.join(f.state, 'sources/stellius/bad'));
  assert.ok(!files.some(file => file.startsWith('.extract-') || file.startsWith('.result-') || file.startsWith('snapshot-')));
});

test('A restarted worker removes its abandoned snapshot before checking the same source again', async t => {
  const f = await setup(t);
  await f.repository('plugin', '@MythicMechanic(name="good") class Good {}');
  const first = await f.run();
  const root = path.join(f.state, 'sources/stellius/plugin');
  const orphan = path.join(root, 'snapshot-12345678-1234-1234-1234-123456789abc');
  f.git(path.join(root, 'repository.git'), ['worktree', 'add', '--quiet', '--detach', orphan, first.sources[0].head]);
  const second = await f.run();
  assert.equal(second.sources[0].status, 'current');
  await assert.rejects(fs.stat(orphan), { code: 'ENOENT' });
});

test('A wiki-only remote commit rebuilds metadata when the Java source has not changed', async t => {
  const f = await setup(t);
  await f.repository('code', '@MythicMechanic(name="damage") class Good {}');
  const wiki = await f.repository('docs', 'class WikiFixture {}');
  f.registry.sources.pop();
  await fs.mkdir(path.join(wiki, 'Skills/Mechanics'), { recursive: true });
  const page = path.join(wiki, 'Skills/Mechanics/Damage.md');
  await fs.writeFile(page, '<!--tag:Damage-->\n'); f.commit(wiki);
  f.registry.sources[0].documentation = [{ space: 'mythicmobs', remote: wiki, branch: 'main', visibility: 'public', baseUrl: 'https://wiki.mythiccraft.io/mythicmobs' }];
  const a = await f.run();
  assert.equal(a.sources[0].status, 'current');
  await fs.appendFile(page, '<!--tag:Projectile-->\n'); f.commit(wiki);
  const b = await f.run();
  assert.equal(b.sources[0].status, 'current');
  assert.equal(a.sources[0].head, b.sources[0].head);
  assert.notEqual(a.sources[0].lastGood.bundle, b.sources[0].lastGood.bundle);
  assert.notEqual(a.sources[0].documentation[0].revision, b.sources[0].documentation[0].revision);
  const data = JSON.parse(await fs.readFile(path.join(f.state, 'sources/stellius/code/restricted/releases', b.sources[0].lastGood.bundle, 'dataset.json')));
  assert.ok(data.components[0].tags.includes('mythic:projectile'));
  const c = await f.run();
  assert.equal(c.sources[0].unchanged, true);
});
