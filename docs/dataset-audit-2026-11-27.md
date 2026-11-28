# Dataset and Scribe audit — 2026-11-27

## Existing repositories

- `Archontas123/MythicScribe` is a true fork of `Lxlp38/MythicScribe`. Upstream `4e220671c72a3a53a397cf4d73a487b31b031a0d` merged its MythicEnchants/MythicRPG feature work in PR #4. Its tree matches feature commit `32aaca23576d2e517c6e19fe5ef0fca55195e29e`. Reuse this history.
- `Stellius-Studio/StelliusScribe` is the separate standalone companion, currently 0.1.3. Preserve it during migration.
- `Stellius-Studio/StelliusChecker` is the home of the shared compiler. The previous CLI and VS Code command duplicated a regex parser and deduplicated on kind/name across plugins. Both now call one syntax-tree compiler with plugin-scoped IDs.
- `MythicChecker` supplies existing Atlas/wiki-field conventions, but combines wiki interpretation and candidate prose generation. Its dirty `settings.json` was left untouched. Its private settings are not copied into the new compiler.
- MythicInstances' existing `tools/generate-wiki-reference.mjs` covers more registration strategies than this first compiler stage. Its runtime registration, config-getter, factory-map and trigger-availability coverage must be ported before replacing that feed.

## Real-source preview

Preview ID: `a42780c71141f3fa5f556d26a4171e7a34f5c3724ed89034806317b221c8dfe2`. Compiler: `stellius-checker/0.2.0`. Audience: restricted. No active pointer or live feed was updated.

| Source | Revision | Java files parsed | Declaration records | Local changes |
| --- | --- | ---: | ---: | --- |
| MythicMobs | `231181ad865d00f7639eaf2fe46ed17ecaa4a53f` | 2,065 | 715 | No |
| MythicInstances | `c7580ef273b1d246a20fecdfb698b0a59edad4f3` | 540 | 219 | Yes, preserved |
| StarScript | `b424d429d20c3bb799651a4942e63abf38c968fa` | 1,080 | 630 | No |
| Total | | 3,685 | 1,564 | |

These are extracted declaration records, not a claim that 1,564 distinct runtime registrations are correct. Five duplicate IDs remain in the MythicMobs preview (`threatnotwithin`, `threatwithin`, `followpath`, `item.amount`, `score`). Determine whether each represents obsolete code, a separate placeholder scope, or an actual registration conflict before choosing the right identity or exclusion.

`ProjectileForwardTargeter` declares an empty alias. Five StarScript constructions compute trigger names dynamically: the Mythic bridge, scheduler and console factory internals, loot trigger construction and compound trigger factory. They need call-site/catalog/runtime-export adapters; generic constructors must not be mistaken for concrete trigger registrations. All eleven diagnostics block release activation. MythicInstances' existing dirty state independently blocks its release input.

The audit also identified and implemented MythicPlaceholder's `placeholder` key, Java text blocks, repeatable field containers, same-class literal constants, and StarScript `ScriptedExtension` metadata. A recognized annotation on an unsupported declaration is reported rather than ignored.

## Validation and rollout limits

Thirteen fixture tests cover extraction, source scoping, deterministic bundles, wiki/Scribe projection shapes, source-byte freshness, dirty-input and parse failures, restricted/public separation, corrupted immutable releases, root boundaries and concurrent publishing. The TypeScript extension compiles, and its bundled CommonJS compiler loads in Node. These are producer/contract checks; a real VS Code session and a staged wiki consumer still need acceptance checks.

After pinning patched Lodash dependencies, `npm audit --omit=dev` reported zero runtime advisories. The full development-tool audit still reported ten advisories in the inherited VSIX packaging dependency tree; resolve and recheck that toolchain before a public extension release. Third-party parser notices are included with the bundle.

Next: use the existing fork for a tested consumer migration; port the remaining extraction strategies; define placeholder scopes and runtime authority; reconcile wiki/manual descriptions and tags; implement versioned manifests in consumers, search metadata and the source worker. No source repo was reset, no upstream proposal was submitted, and no deployed wiki/editor feed changed during this audit.

## Continuous-update implementation

The next implementation on `feat/shared-dataset-pipeline` adds a remote-source worker and a reviewed registry of 20 active Stellius repositories plus six Mythic source repositories. All six Mythic source branches and Java roots were checked through the authenticated GitLab API; MythicAchievements uses `plugin/src/main/java` and `api/src/main/java`. Organization layouts were checked through GitHub trees, including multi-module plugins, addons, and the StarScript archive exclusion.

Eight additional worker tests pass: independent plugin progress, skipped unchanged builds, committed-branch isolation from local edits, last-good preservation, history rewrite handling, missing adapters, bounded release retention, and cached-content integrity. Combined with the existing thirteen producer tests, this covers 21 checks. The production-only dependency lock installs successfully. A separate native wiki refresh fallback passed all 325 wiki API tests.

Worker files are staged on the existing server, but no service or new credential file was installed and no timer was enabled. Production activation is awaiting explicit approval after automatic approval review rejected the persistent service/credential setup. Older remote wiki branch renames are also awaiting approval; the current Checker branch and isolated wiki feature branch already have neutral feature names. Source-generated wiki/Scribe replacement remains blocked by the known coverage gaps.
