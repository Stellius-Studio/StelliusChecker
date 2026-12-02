# Wiki metadata and tags

The dataset preserves Mythic's editorial classification and adds Stellius classification alongside it. Mythic tags come from the original `<!--tag:Damage-->` and `<!--tag:Effect:Particle-->` comments. The upstream tag index pages are derived summaries, so they are not scraped as a second authoritative assignment list. Runtime scoreboard/aura tags, field type hints and editorial search tags remain different data.

The existing parser conventions were checked in `MythicChecker/wikiutils.py` and `atlas.py`. The existing Scribe integration target remains the true `Archontas123/MythicScribe` fork of `Lxlp38/MythicScribe`. The separate standalone StelliusScribe companion remains usable. This feature extends their dataset projections without creating another extension.

## Record structure

- `tagClaims`: each exact imported value, its namespace and hierarchy, the original wiki path/revision/content hash/line, and the extractor that observed it. Raw `Effect:Particle` remains available even though its lookup ID is `mythic:effect:particle`.
- `tagDefinitions`: deterministic tag IDs, display labels, parent relationships and local descriptions/aliases.
- `tagIndex`: direct and descendant-inclusive memberships for symbols and documents. Selecting `mythic:effect` can include `Effect:Particle` without pretending that the page explicitly declared the parent.
- `documents`: titles, summaries, aliases, headings, type/inheritance comment hints, source links and tag claims, including documents whose Java symbol is not yet supported.
- `documentationBindings` and `unmatchedDocumentation`: exact plugin/kind/name-or-alias matches, with ambiguous and missing identities reported instead of choosing an arbitrary class.

Markdown syntax is parsed before inspecting comments. Tag examples inside fenced/inline/indented code, block quotes and HTML examples do not become metadata. Non-UTF-8 pages produce a warning; their original bytes are hashed and never rewritten. The current Mythic syntax allows colon-separated word/underscore/hyphen/wildcard segments. Unrecognized markers are reported instead of guessed.

## Stellius taxonomy

`data/tag-taxonomy.json` is an independently editable local taxonomy. Its initial reviewed mappings cover damage, projectiles, teleportation, particles, sounds and blocks. Parent categories are derived from their paths. Each mapping is explicit:

```json
{ "from": "mythic:damage", "to": "stellius:combat:damage" }
```

This adds a Stellius claim with mapping provenance while retaining the original Mythic claim. Removing an upstream tag removes its derived mapping at the next build. Explicit local additions under `symbols[stableSymbolId].tags` survive independently. Overlay targets must reference declared `stellius:` definitions; they cannot redefine `mythic:` tags. No taxonomy change rewrites upstream Markdown or publishes anything to Mythic.

## Inputs and updates

A local source registry entry can add documentation checkouts:

```json
{
  "documentation": [{
    "space": "mythicmobs",
    "repository": "../MythicMobs-Wiki",
    "visibility": "public",
    "baseUrl": "https://wiki.mythiccraft.io/mythicmobs"
  }]
}
```

The default component path rules match the MythicMobs skill folders. Other layouts use explicit `componentPaths`; MythicEnchants uses its root-level Mechanics/Conditions/Targeters/Triggers/Placeholders directories. Rules are plugin-scoped and the most specific matching path wins. A source annotation remains authoritative for its runtime name and fields; wiki metadata does not silently replace those facts.

The remote worker uses `remote` and `branch` instead of `repository`. It fetches code and documentation separately into its own temporary snapshots. The cache key includes wiki revisions, taxonomy content and the locked compiler dependencies, so a wiki-only or taxonomy-only change triggers a rebuild. Both code and wiki heads are rechecked before publication. A failed documentation fetch or an unsupported declaration preserves the prior release.

## Projections and scope

The canonical dataset and `metadata.json` carry the shared taxonomy and provenance. The wiki projection retains tag claims. The original Scribe Bundle/Mechanic projection retains its existing required fields, receives source documentation links, and includes `tags`, raw `wiki_tags` and additive metadata. A source declaration and a same-named declaration in another plugin cannot acquire each other's wiki tags.

The existing Scribe can load the normal custom-dataset bundle. Tag filtering in the extension, complete wiki consumer migration, inheritance/config-getter extraction and unsupported runtime registrations remain further work. Additive metadata does not mean those user-facing features have shipped.

## Corpus check

A clean MythicMobs mirror at `cb1cfea3a6ab819001a434b39e3fc4fde4460fb5` contains 988 Markdown files, 262 tagged documents and 327 imported claims across 38 Mythic tag definitions. The combined Java/wiki preview binds 575 documents and attaches editorial tags to 240 source records. The initial Stellius taxonomy contributes ten definitions including its parents. The preview retains six existing source errors (five duplicate IDs and an empty alias), 22 unmatched/ambiguous tagged bindings and two legacy-encoding warnings. It remains a preview rather than bypassing those validation errors.

## Wiki-wide document rules

`data/tag-taxonomy.json` also owns `documentRules`: unique IDs, lowercase root-relative `prefixes`, optional exact `files`, optional `space`, and known Stellius `tags`. Matching is case-insensitive on page paths and respects directory boundaries. Rules classify documents even without matching Java components. A uniquely bound component receives the document claims; provenance identifies the rule and original page. Explicit `symbols` exclusions can suppress derived claims, while authored and imported claims remain intact.

Wiki search consumes a generated projection of this policy and reads Mythic comments directly, so blocked code partitions do not prevent wiki tags updating. The projection excludes Java package rules, symbol overrides and source paths. Regenerate it with the wiki repository's `scripts/export-tagging-policy.mjs` when changing the reviewed taxonomy. Ordinary wiki updates apply the deployed policy automatically.
