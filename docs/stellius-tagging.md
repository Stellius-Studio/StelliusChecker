# Stellius tagging

Stellius owns its taxonomy. Mythic's colon-separated hierarchy is the inspiration; imported Mythic tags remain in the separate `mythic:` namespace, with their original spelling and provenance. Nothing edits an upstream wiki to install our taxonomy.

`data/tag-taxonomy.json` is the reviewed vocabulary. IDs are stable lowercase paths such as `stellius:combat:damage`. Definitions provide labels, descriptions and search aliases. Parent tags include their descendants in `tagIndex`; tagging a parent does not imply any specific child. A feature may have multiple tags. Plugin and component kind remain separate system facts.

## Declare tags in source

The dependency-free option is a Javadoc block directly before the component's annotations:

```java
/**
 * Applies damage to the target.
 * @stellius.tags combat:damage effects:particle
 */
@MythicMechanic(name = "example")
public class ExampleMechanic { }
```

Alternatively, use the source-retained annotation in `examples/annotations/StelliusTags.java` from the plugin's own shared API:

```java
@StelliusTags({"combat:damage", "effects:particle"})
@MythicMechanic(name = "example")
public class ExampleMechanic { }
```

The annotation accepts a single string, an array, `value=...`, and same-class string constants. It does not execute Java. This repository provides the annotation source example, not an automatically installed plugin dependency. The Javadoc option requires no annotation class; projects generating Javadocs should register the custom `stellius.tags` tag in that tool's configuration.

Tags apply only to the supported component declaration on that class. They do not inherit into subclasses, nested classes, fields or trigger-catalog entries. Tag those records individually through their documentation or symbol overlays. Examples in strings, quoted wiki content, code fences and Javadoc `<pre>` blocks are not declarations.

## Declare tags in wiki pages

```html
<!--stellius-tags:combat:damage, effects:particle-->
```

Use this standalone comment outside examples. The full `stellius:` prefix is optional; values are case-insensitive but must resolve to an existing taxonomy ID. This syntax remains distinct from Mythic's `<!--tag:Damage-->`, and from semantic `type`/`extends` hints. Wiki declarations tag the document and its uniquely matched source component. Ambiguous or unmatched identities never attach tags to an arbitrary component.

Unknown IDs are retained as `unresolvedTagClaims` and produce errors that block dataset promotion. Fix a typo or add a reviewed taxonomy definition; the collector never silently invents new tags. Authored content is not rewritten.

## Automatic assignment

The first 26 reviewed rules cover known StarScript package families and its extracted event catalog. They match an exact plugin ID and explicit component kinds, optionally constrained by a package prefix ending in a dot. A rule for `mechanic.redisvar.` cannot match a similarly named package, another plugin, or an unrelated condition. Names and prose are not keyword-classified.

The broader world-management package receives the parent `world` tag; its name alone does not prove every member generates worlds. New package families and other plugins remain unclassified until a rule, source declaration, wiki declaration or explicit overlay supplies evidence. Coverage is measured rather than hidden.

Rules record their ID, taxonomy content hash and JSON pointer, plus the matched source declaration. Removed or changed rules are reapplied from scratch on every build, so obsolete derived tags disappear.

`symbols` supports precise manual additions and exclusions:

```json
{
  "stellius/starscript/mechanic/example": {
    "tags": ["stellius:combat:damage"],
    "excludeTags": ["stellius:world"]
  }
}
```

An exclusion suppresses that exact automatically mapped or rule-derived tag. It cannot erase imported Mythic metadata or an explicit source/wiki declaration. Explicit `tags` additions win over an exclusion. Excluding a parent does not implicitly exclude every child.

## Collection and consumers

The registry now also reads the five existing native wiki branches whose plugins already have canonical source entries: StarScript, MythicInstances, TombStar, VendorStar and CelestialChat. StarScript documentation comes from the migrated `StarScript` repository's `wiki` branch. Native documentation inputs are kept restricted in the private collector until page-level publication policy is implemented. The existing Mythic wiki inputs remain independent.

Canonical datasets and `metadata.json` contain definitions, direct/descendant membership, declarations, provenance and per-plugin `tagCoverage`. Wiki and Scribe projections retain resolved tags and claim origins. Scribe's legacy `wiki_tags` field continues to contain only original Mythic values. Restricted source data stays in private storage.

Use `npm run tags -- inventory` to find tags, and `npm run tags -- --coverage path/to/dataset.json` to inspect coverage. An untagged record is visible as a coverage gap, not guessed into a category. Native wiki mounts with no canonical source entry still need inventory/adapters before they can join this dataset.

Wiki-only revisions, taxonomy edits and parser changes invalidate the worker cache. Errors keep the last validated release. Consumer tag filters, editing controls, native comment rendering and public dataset activation are separate integration work; the existence of dataset metadata does not mean those UI features have shipped.

## Initial source audit

A read-only preview of the current local StarScript source extracted 630 component records. The reviewed rules tagged 359 records; 271 remain explicitly unclassified. The taxonomy contains 53 leaf definitions plus 13 parents. No source/wiki tags had yet been authored in those checkouts, and no unknown tag declarations appeared. Five pre-existing unresolved trigger expressions keep this source preview from promotion. This measures the inspected checkout, not a claim that every live plugin or source adapter is complete.

The private collector runtime must retain its own Docker image tag. Pinning only an image ID from a website release fails when website cleanup removes that release's final tag. `deployment/pin-runtime-image.sh existing-image` checks Node and Git, adds a dedicated `stellius-source-runtime` tag, and atomically pins the service to the verified immutable ID. It does not restart the service. Preserve that dedicated tag during host image cleanup.
