import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wikiTagProjection } from '../lib/wiki-tags.mjs';

const source = { id: 'stellius/starscript', wikiTags: true, documentation: [{ space: 'starscript' }] };
const dataset = () => ({ complete: true, inputHash: 'abc', sources: [{ dirty: false }],
  tagDefinitions: [{ id: 'stellius:world', path: ['World'], label: 'World', parent: null, description: 'Not exported' }],
  documents: [{ id: 'doc', plugin: source.id, space: 'starscript', tags: [], provenance: { path: 'world.md', contentHash: 'hash', revision: 'secret-wiki-revision' } }],
  components: [{ plugin: source.id, id: 'secret-symbol', class: 'SecretClass', description: 'Restricted prose', documentation: ['doc'], tags: ['stellius:world', 'kind:mechanic'],
    tagClaims: [{ provenance: { path: 'private-source-path' } }] }, { plugin: source.id, id: 'unpublished', documentation: [], tags: ['stellius:world'] }] });

test('Wiki projection exports only page-bound tag IDs and public vocabulary fields', () => {
  const feed = wikiTagProjection(dataset(), source);
  assert.deepEqual(feed.documents, [{ space: 'starscript', path: 'world.md', contentHash: 'hash', tags: ['stellius:world'] }]);
  const text = JSON.stringify(feed);
  for (const secret of ['SecretClass', 'Restricted prose', 'private-source-path', 'secret-symbol', 'unpublished', 'secret-wiki-revision', 'Not exported']) assert.ok(!text.includes(secret));
});

test('Opt-in, successful validation and clean snapshots are required; other spaces never cross the bridge', () => {
  assert.throws(() => wikiTagProjection(dataset(), { ...source, wikiTags: false }), /not enabled/);
  assert.throws(() => wikiTagProjection({ ...dataset(), complete: false }, source), /complete, clean/);
  assert.throws(() => wikiTagProjection({ ...dataset(), sources: [{ documentation: [{ dirty: true }] }] }, source), /complete, clean/);
  const d = dataset(); d.documents[0].space = 'another-private-space';
  assert.equal(wikiTagProjection(d, source).documents.length, 0);
});
