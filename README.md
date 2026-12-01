# StelliusChecker

Shared source metadata builder for Stellius Wiki, the existing MythicScribe fork, and the standalone StelliusScribe companion. The command-line tool and VS Code commands call the same Java syntax-tree extractor.

Stellius has its own controlled taxonomy, source/wiki declarations, reviewed automatic rules and coverage reporting. See [Stellius tagging](docs/stellius-tagging.md); use `npm run tags -- inventory` to browse the vocabulary.

## Build a preview

Requires Node 20+ and Git. Copy `dataset.registry.example.json` to `dataset.registry.local.json` and set the repository paths. Paths are relative to the registry file. List only the active Java source roots, excluding archives and generated copies.

```sh
npm ci
npm test
npm run compile
npm run generate -- --config dataset.registry.local.json --out .stellius/datasets --preview
```

Preview output goes under `previews/<content-hash>/`. It never replaces the active release. Inspect `dataset.json` for source coverage and diagnostics and `projection-report.json` for editor name collisions and omitted kinds.

Remove `--preview` to create a release and atomically update `latest.json`. Every registered source must be clean, parse successfully, contain supported declarations, and have no unresolved metadata or duplicate IDs. Dirty checkouts remain available for previews. Generation never writes to a sibling repository from the CLI.

## Dataset contract

`dataset.json` uses schema version 2. Each component has a stable `publisher/plugin/kind/name` ID, aliases, controlled plugin/kind tags, declaring class, annotated attributes/defaults, and source revision/path/line provenance. Sources record dirty state, input hashes, visibility and explicit coverage limitations. Actual source bytes are hashed; a locally edited source cannot masquerade as its committed revision. Builds contain no wall-clock timestamps or machine-specific paths.

Each immutable release has a checksum manifest. `latest.json` points to one manifest and its SHA-256 digest. Consumers must verify the pointer digest, then the manifest's file digests, audience and supported schema before activating a release; retain their cached last-good release on failure. A single publisher lock prevents simultaneous activation. After a crashed publisher, verify no worker is active before removing its stale `.publish-lock` directory.

Outputs derived from the same records:

- `stellius-components.json`: schema-1 compatibility feed for the standalone extension.
- `mythicscribe/<publisher>/<plugin>/bundle.json`: the original Scribe custom-dataset Bundle format with per-kind JSON files.
- `wiki/<publisher>/<plugin>/components.json`: the existing wiki manifest format. Stage it only into its matching permitted wiki mount; the generator does not modify wiki content or manual manifests.
- `projection-report.json`: name collisions and kinds the current consumers cannot load. Placeholders remain in the canonical and standalone datasets, but the existing MythicScribe custom-dataset loader and wiki reference do not support them.

A public registry refuses any source marked restricted. Examples deliberately default to restricted. Visibility is a source-owner decision, not something inferred from a checkout URL. No source files or credentials are copied into these bundles.

## Existing Scribe fork

Use `Archontas123/MythicScribe`, the existing fork of `Lxlp38/MythicScribe`. Do not recreate it from the standalone StelliusScribe repository. As verified on 2026-11-27, upstream merged the fork's MythicEnchants/MythicRPG work in PR #4; current upstream `4e22067` has the same tree as feature commit `32aaca2`.

Load a generated per-plugin `bundle.json` through Scribe's existing Add Custom Dataset command, choosing Bundle and File. For a hosted feed choose Link and its immutable bundle URL. Generic Scribe changes can therefore remain small and suitable for upstream PRs. A branded fork release, settings migration, placeholder adapter, and full editor fixture parity are subsequent work; this is not a replacement extension release.

The original Scribe resolves names globally within a kind. Per-plugin bundles avoid imposing an arbitrary combined load order, but enabling two bundles with the same token can still select one in that editor. The canonical dataset preserves both declarations and reports the collision; plugin-aware editor resolution still needs implementation.

## VS Code

Open the workspace containing the plugin checkouts. Existing source settings remain usable; an optional `stelliusChecker.registryFile` selects the shared registry instead. `Stellius: Preview Dataset Changes` permits dirty sources and opens the preview on request. `Stellius: Generate Editor Datasets` activates only clean, validated output and then atomically updates the legacy `datasetOutput` file for the installed standalone extension. `datasetDirectory` defaults to `.stellius/datasets`.

## Current extraction scope

Supported: Mythic component/placeholder annotations, repeatable `MythicField`/`MythicFields`, StarScript `ScriptedExtension`, same-class literal constants, string concatenations/text blocks, and literal `TriggerDefinition` constructor/scheduler/console-message calls. Unsupported or unresolved recognized declarations produce diagnostics rather than guessed values. Duplicate IDs are retained in previews and block activation.

Still required: inherited attributes, config-getter inference, cross-file constants, load-event/factory registrations, dynamic/compound trigger catalogs, JavaScript APIs, manual metadata overlays, version policy, runtime registration comparison, remaining repository adapters, and complete consumer integration. A successful parse does not mean every runtime component has been discovered; read each source's coverage limitations.

The source worker and scheduled-service templates are implemented separately from the VS Code extension. Public hosting, live wiki manifest replacement, a forked Scribe release, and upstream submission remain separate rollout steps after the real-source coverage gaps are resolved.

## Continuous updates

The source updater, explicit repository registry, per-plugin release isolation, freshness reporting and existing-server service templates are documented in [continuous-updates.md](docs/continuous-updates.md). The service needs an intentional server installation; it does not start as part of installing the VS Code extension. The shared-data producer is ready for staging, while source coverage and consumer migration remain in progress.

## Wiki metadata and tagging

The shared dataset also imports Mythic wiki tag comments and their hierarchy, keeps exact source provenance, and applies the independent Stellius taxonomy in `data/tag-taxonomy.json`. Wiki-only changes invalidate the dataset cache. See [wiki-metadata-and-tags.md](docs/wiki-metadata-and-tags.md) for inputs, collision handling, projections and the real corpus check. Imported tags and local classifications are never written back upstream automatically.
