# Release checklist

1. Run `npm ci`, `npm test`, and `npm run compile` in Checker.
2. Generate an isolated preview with an explicit registry and output directory. Review every source revision, source visibility, dirty state, coverage limitation, collision and diagnostic.
3. Resolve extractor gaps against real runtime registrations. Do not make a broken input pass by silently dropping declarations or changing scope without documenting it.
4. Generate without `--preview` from clean pinned checkouts. Verify manifest checksums and last-good fallback in each consumer before switching its feed.
5. Load the per-plugin bundle in the existing MythicScribe fork and check completions, defaults, hovers, conditions, targeters and triggers. Confirm duplicate-token behavior. Placeholder support is not yet part of that custom loader.
6. Test the wiki projection in its matching mount without replacing `components.manual.json`. Compare coverage and rendered reference entries to the previous generator.
7. For the standalone extension compatibility feed, copy the validated `stellius-components.json` deliberately, then run that extension's fixture tests and build.
8. Run `npm run package` for Checker and install the VSIX in a clean VS Code profile; verify both generation commands. Package only after these checks, and keep the preceding VSIX and dataset release for rollback.

The shared dataset foundation is not yet approved as the production feed. The original Scribe fork remains `Archontas123/MythicScribe`; upstream-compatible code changes should be independently reviewed there. Publishing packages, changing live feeds and opening upstream PRs are separate release steps.
