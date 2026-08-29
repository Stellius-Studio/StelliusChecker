# Syntax source map

StelliusChecker keeps syntax completions separate from Mythic line components. Each schema is verified against the source locations below before release.

| Syntax type | Verified source |
| --- | --- |
| StarScript scripts and GUI sections | `StarScript/src/main/java/com/stelliusstudio/starscript/script/ScriptParser.java` |
| MythicInstances plugin configuration | `mythicinstances/src/main/java/net/stellius/instances/config/InstanceConfig.java`, `animation/AnimatorOptions.java` |
| MythicInstances world skills | `mythicinstances/src/main/java/net/stellius/instances/worldskills/WorldSkillsManager.java` |
| MythicInstances layouts and instances | `mythicinstances/src/main/java/net/stellius/instances/layout/LayoutManager.java`, `LayoutDefinition.java` |
| MythicInstances room directories and room files | `mythicinstances/src/main/java/net/stellius/instances/layout/RoomCatalog.java`, `world/RoomEditorManager.java` |

Release verification also checks the fixture paths in `StelliusScribe/test-fixtures` against every primary syntax type.
