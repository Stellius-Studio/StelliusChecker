# StarScript trigger extraction

The registered `stellius/starscript` source opts into `triggerProfile: "starscript-v1"`. Other profiles and accidental use on another source are rejected. The generic extractor remains conservative when this profile is absent.

Finite literal `List.of(...)` and `new String[]{...}` loops expand into individual trigger declarations. A private static String-parameter helper expands only when its parameter is unchanged, overload resolution is unambiguous by arity, every directly observed call supplies a finite value, and there are no unmatched calls or method references. Mutable loop variables and unknown iterables remain errors. Nothing executes Java or loads plugin classes.

Factory implementations for `TriggerDefinition.scheduled`, `consoleMessage` and `alias` are delegation sites, not new catalog declarations. They appear in `extractionNotes`, with source provenance. Only their reviewed class, method and argument shapes qualify; an unfamiliar factory expression still blocks publication.

MythicMobs, MythicInstances and MythicRPG registry bridges and user-defined compound triggers have runtime-supplied vocabularies. These sites are explicit `runtimeComponents` records and warning diagnostics, rather than fake static IDs or discarded errors. They retain provider/configuration scope, class, method, expression and revision/path/line provenance. Dataset validation can complete for the finite static declarations while exposing these limits. It does not claim to enumerate a server's installed providers or user configuration.

Paper/Spigot duplicates merge only when there are exactly two matching trigger IDs, one in the catalog and one in the platform implementation, and every observed registration route proves opposite `Platform.isPaper()` guards. Guard evidence follows the explicit acquisition helper route and is preserved in each variant. An unguarded route, conflicting platform guard, recursion, unknown call path or third declaration keeps the records separate so duplicate validation fails. Names alone never justify merging.

The canonical dataset and consumer metadata preserve variant provenance and runtime coverage. The legacy Scribe projection retains one ordinary trigger record per verified shared identity; its additive metadata includes variants. Projection reports explicitly list runtime vocabularies not represented as finite completion entries.

The real source audit at `d31ae8eb49510f31890ebfc979f79e1ea7ffa7e0`, with wiki `fa4c58252f5745d7d387a4785ca4f67e2268c2a1`, produced 796 finite records, 14 paired platform variants, three delegating factory notes, six runtime-family warnings and no errors or ambiguous wiki bindings. Of the finite records, 460 received reviewed Stellius tags and 336 remain unclassified.

## Private page-tag bridge

`wikiTags: true` explicitly opts a registered source into the wiki bridge. The worker's optional `--wiki-tags` directory receives only page path/space/content hashes, resolved editorial tag IDs and vocabulary labels/hierarchy. It excludes symbols, Java paths/classes, prose, attribute data, raw claims, code revisions and runtime vocabularies. The canonical restricted dataset remains private and is never mounted into or served by the wiki.

The wiki gets a read-only mount of that dedicated directory. It accepts assignments only for an already indexed page whose exact content hash matches, and filters search hits and topic counts through that reader's existing permissions. Hidden pages never enter the search index or counts. An edited page cannot inherit stale source metadata while awaiting its next collection. The bridge is internal; there is no raw-feed HTTP endpoint.

Only complete clean releases update the bridge. Blocked/failing sources retain last-good metadata. Unchanged verified releases repair missing bridge files; disabling/removing an opt-in source removes its feed. `deployment/wiki-tags.service.conf` adds this dedicated mount and argument to the existing constrained worker service, retaining its read-only runtime, pinned image, resource limits and existing credentials. The host directory must be owned by UID/GID 1000 and mounted read-only into the wiki API. No new service, token or paid backend is needed.
