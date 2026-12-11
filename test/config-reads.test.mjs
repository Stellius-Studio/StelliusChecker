import test from 'node:test';
import assert from 'node:assert/strict';
import { extractJava, configReads } from '../lib/java-extractor.mjs';
import { followSkillLine } from '../lib/dataset.mjs';

const origin = { source: 'test', revision: 'r', dirty: false, path: 'Demo.java' };

test('Skill-line reads become arguments with aliases, types and defaults', () => {
  const { components, diagnostics } = extractJava(`
@MythicMechanic(name = "demo")
public class Demo {
  Demo(MythicLineConfig mlc) {
    this.speed = mlc.getPlaceholderDouble(new String[]{"speed", "s"}, 1.5d);
    this.mode = mlc.getString("mode", "FAST");
    this.loud = mlc.getBoolean(new String[]{"loud"}, false);
  }
}`, origin);
  assert.deepEqual(diagnostics, []);
  const byName = Object.fromEntries(components[0].attributes.map(a => [a.name, a]));
  assert.deepEqual(byName.speed.aliases, ['s']);
  assert.equal(byName.speed.type, 'PlaceholderDouble');
  assert.equal(byName.speed.default, '1.5d');
  assert.equal(byName.mode.default, 'FAST');
  assert.equal(byName.loud.default, 'false');
  assert.equal(byName.speed.provenance.extractor, 'java-config-read');
});

test('Commented-out reads and plugin config keys are not arguments', () => {
  const { components } = extractJava(`
@MythicMechanic(name = "demo")
public class Demo {
  Demo(MythicLineConfig mlc) {
    // this.z = mlc.getString("commented", "x");
    /* mlc.getString("blocked", "x"); */
    this.c = plugin.getConfig().getString("plugin-key", "y");
    this.real = mlc.getInteger("real", 3);
  }
}`, origin);
  assert.deepEqual(components[0].attributes.map(a => a.name), ['real']);
});

test('A key read twice keeps the read that has a default, and declared fields are not duplicated', () => {
  assert.deepEqual(configReads('mlc.getString("a"); mlc.getString("a", "x");').map(r => [r.names[0], r.default]), [['a', 'x']]);
  const { components } = extractJava(`
@MythicMechanic(name = "demo")
public class Demo {
  @MythicField(name = "power", description = "How hard")
  protected PlaceholderDouble power;
  Demo(MythicLineConfig mlc) { this.p = mlc.getPlaceholderDouble(new String[]{"power", "pw"}, 2); }
}`, origin);
  assert.equal(components[0].attributes.length, 1);
  assert.equal(components[0].attributes[0].description, 'How hard');
});

test('A default that is a method call still yields the argument, with no default shown', () => {
  const reads = configReads('config.getString(new String[]{"rolling", "roll"}, preset.value("rolling", null)); config.getInteger(new String[]{"count"}, 3);');
  assert.deepEqual(reads.map(r => [r.names, r.default]), [[['rolling', 'roll'], ''], [['count'], '3']]);
});

test('Arguments read by a helper class that is handed the skill line are added to the component', () => {
  const component = extractJava(`
package demo;
@MythicMechanic(name = "ballistic")
public class BallisticMechanic {
  BallisticMechanic(MythicMechanicLoadEvent event) {
    this.options = new BallisticOptions(event.getConfig());
    this.extra = new Unrelated(42);
  }
}`, origin);
  const helper = extractJava(`
package demo;
class BallisticOptions {
  BallisticOptions(MythicLineConfig config) {
    this.v = config.getPlaceholderDouble(new String[]{"velocity", "v"}, 30);
    this.m = config.getString("mode", "FAST");
  }
}
class Unrelated { Unrelated(int n) { mlc.getString("nope", "x"); } }`, origin);
  const index = new Map([...component.classes, ...helper.classes].map(info => [info.qualified, info]));
  followSkillLine(component.components, index);
  const attributes = Object.fromEntries(component.components[0].attributes.map(a => [a.name, a]));
  assert.deepEqual(Object.keys(attributes).sort(), ['mode', 'velocity']);
  assert.deepEqual(attributes.velocity.aliases, ['v']);
  assert.equal(attributes.velocity.default, '30');
  assert.equal(attributes.velocity.provenance.via, 'demo.BallisticOptions');
});
