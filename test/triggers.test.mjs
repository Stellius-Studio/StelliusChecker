import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractJava, reconcileTriggerVariants } from '../lib/java-extractor.mjs';

const origin = { source: 'stellius/starscript', path: 'src/Test.java', revision: 'abc', dirty: false };
const profile = { triggerProfile: 'starscript-v1' };

test('Finite List.of and String-array loops expand names; unknown iterables remain blocking', () => {
  const result = extractJava(`class A { void f() {
    for (String name : List.of("first", "second")) new TriggerDefinition(name, null, null);
    for (String name : new String[]{"third", "fourth"}) new TriggerDefinition(name, null, null);
    for (String unknown : runtime()) new TriggerDefinition(unknown, null, null);
  } }`, origin);
  assert.deepEqual(result.components.map(c => c.name), ['onfirst', 'onsecond', 'onthird', 'onfourth']);
  assert.equal(result.diagnostics.length, 1);
  assert.equal(result.diagnostics[0].severity, 'error');
  const mutable = extractJava('class A { void f() { for (String name : List.of("first")) { name = runtime(); new TriggerDefinition(name, null, null); } } }', origin);
  assert.equal(mutable.components.length, 0);
  assert.equal(mutable.diagnostics[0].severity, 'error');
});

test('Private static helper expansion requires every argument to be finite and its parameter unchanged', () => {
  const source = `class A {
    static void register() { helper(null, "one"); helper(null, "two"); }
    private static void helper(Object catalog, String name) { new TriggerDefinition(name, null, null); }
  }`;
  assert.deepEqual(extractJava(source, origin).components.map(c => c.name), ['onone', 'ontwo']);
  const dynamic = extractJava(source.replace('helper(null, "two")', 'helper(null, runtime())'), origin);
  assert.equal(dynamic.components.length, 0);
  assert.equal(dynamic.diagnostics[0].code, 'unresolved-trigger');
  const mutated = extractJava(source.replace('new TriggerDefinition', 'name = runtime(); new TriggerDefinition'), origin);
  assert.equal(mutated.components.length, 0);
  assert.equal(mutated.diagnostics[0].severity, 'error');
  const overloaded = extractJava(source.replace('private static void helper', 'private static void helper(Object catalog, Object name) {} private static void helper'), origin);
  assert.equal(overloaded.components.length, 0);
  assert.equal(overloaded.diagnostics[0].severity, 'error');
});

test('Known delegating factories are notes; a changed or unknown factory still blocks', () => {
  const source = `package com.stelliusstudio.starscript.trigger;
    class TriggerDefinition {
      static TriggerDefinition scheduled(String name) { return new TriggerDefinition(name, true, false); }
      static TriggerDefinition consoleMessage(String name) { return new TriggerDefinition(name, false, true); }
      TriggerDefinition alias(String alias) { return new TriggerDefinition(alias, this); }
    }`;
  const result = extractJava(source, origin, profile);
  assert.equal(result.components.length, 0);
  assert.equal(result.extractionNotes.length, 3);
  assert.equal(result.diagnostics.length, 0);
  assert.equal(extractJava(source, origin).diagnostics.length, 3);
  assert.equal(extractJava(source.replace('name, true, false', 'name, unknown, false'), origin, profile).diagnostics[0].severity, 'error');
});

test('Only verified runtime families become explicit coverage records, never invented static names', () => {
  const source = `package com.stelliusstudio.starscript.trigger;
    class TriggerCatalog {
      TriggerDefinition createMythicBridge(String canonicalName) { return new TriggerDefinition(canonicalName, null, null); }
      TriggerDefinition other(String canonicalName) { return new TriggerDefinition(canonicalName, null, null); }
    }`;
  const result = extractJava(source, origin, profile);
  assert.equal(result.runtimeComponents.length, 1);
  assert.equal(result.runtimeComponents[0].provider, 'MythicMobs');
  assert.equal(result.components.length, 0);
  assert.equal(result.diagnostics.filter(d => d.severity === 'error').length, 1);
  assert.equal(result.diagnostics.filter(d => d.severity === 'warning').length, 1);
});

function component(cls, extra = {}) {
  return { id: 'stellius/starscript/trigger/onchat', kind: 'trigger', name: 'onchat', aliases: ['chat'],
    class: cls + '#chat', provenance: { ...origin, extractor: 'java-trigger-catalog' }, ...extra };
}
const paperClass = 'com.stelliusstudio.starscript.trigger.catalog.chat.ChatTrigger';
const spigotClass = 'com.stelliusstudio.starscript.platform.SpigotTriggers';
const records = () => [component(paperClass), component(spigotClass)];
const call = (cls, platform) => ({ class: cls, method: 'register', platform, provenance: origin });

test('Platform variants merge only when every relevant registration has disjoint proven guards', () => {
  const merged = reconcileTriggerVariants(records(), [call(paperClass, 'paper'), call(spigotClass, 'spigot')]);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].platforms, ['paper', 'spigot']);
  assert.equal(merged[0].variants.length, 2);
  for (const calls of [[], [call(paperClass, 'paper'), call(spigotClass, 'paper')],
    [call(paperClass, 'paper'), call(spigotClass, 'spigot'), call(paperClass, null)]]) {
    assert.equal(reconcileTriggerVariants(records(), calls).length, 2);
  }
  assert.equal(reconcileTriggerVariants([...records(), component(paperClass)], [call(paperClass, 'paper'), call(spigotClass, 'spigot')]).length, 3);
});

test('Guard proofs follow the explicit acquisition registrar, reject unguarded routes and cycles', () => {
  const acquisition = 'com.stelliusstudio.starscript.platform.SpigotAcquisitionTrigger';
  const calls = [call(paperClass, 'paper'), { ...call(acquisition, null), caller: { class: spigotClass, method: 'acquisition' } },
    { ...call(spigotClass, 'spigot'), method: 'acquisition' }];
  const pair = [component(paperClass), component(acquisition)];
  assert.equal(reconcileTriggerVariants(pair, calls).length, 1);
  assert.equal(reconcileTriggerVariants(pair, [...calls, call(acquisition, null)]).length, 2);
  assert.equal(reconcileTriggerVariants(pair, [call(paperClass, 'paper'), { ...call(acquisition, null), caller: { class: acquisition, method: 'register' } }]).length, 2);
});

test('Only the actual platform guard syntax produces evidence; unconditional calls stay explicit', () => {
  const source = `package example;
    import com.stelliusstudio.starscript.platform.Platform;
    import com.stelliusstudio.starscript.platform.SpigotTriggers;
    import com.stelliusstudio.starscript.trigger.catalog.chat.ChatTrigger;
    class A { void register() {
      if (Platform.isPaper()) ChatTrigger.register(null); else SpigotTriggers.register(null);
      ChatTrigger.register(null);
    } }`;
  const result = extractJava(source, origin, profile);
  assert.deepEqual(result.registrations.map(r => r.platform), ['paper', 'spigot', null]);
  assert.equal(reconcileTriggerVariants(records(), result.registrations).length, 2);
  assert.equal(extractJava(source.replace('Platform.isPaper()', 'runtimeFlag()'), origin, profile).registrations.filter(r => r.platform).length, 0);
});
