# Continuous source updates

The source worker is independent of wiki editing. `sources.registry.json` contains 20 active Stellius repositories and seven Mythic source repositories, with explicit source branches and active Java roots. It excludes StarScript's archived GUI copy. DeeperWorld (Kotlin) and StarMaps (no Java source) remain registered so they cannot disappear from freshness reporting; they require additional adapters.

## Running one cycle

```sh
npm ci
npm run update:sources -- --config sources.registry.json --state /path/to/private-worker-storage
```

The CLI exits 2 when any partition needs attention. That is an observed partial result, not a crash: other sources have still been checked and rebuilt independently. The systemd service accepts this code and the timer checks again five minutes after the previous run finishes. On startup it checks after one minute. Initial extraction can take longer than an unchanged cycle.

The worker fetches the registered remote branch into its own bare cache and builds from a detached temporary worktree. It does not fetch or modify a developer's working checkout, change a plugin's source branch, execute plugin builds or source scripts, make commits, or push anything upstream. Git hooks and interactive credential prompts are disabled. A source push arriving during extraction blocks that candidate until the next cycle. Unexpected history rewrites preserve the preceding release for review.

A source partition receives a new release only when it passes extraction. Failed or incomplete candidates retain that partition's last-good pointer while other plugins advance. Unchanged source revisions and compiler/configuration fingerprints skip extraction. Known incomplete inputs are also cached until an input changes, avoiding expensive repeated failures. Every fetch and result remains visible in the private `status.json` report. Keep this report and the cache outside any public web mount: it names private source revisions and diagnostics.

Each source keeps the three newest release bundles and two newest preview bundles, always protecting its active release. The current source worktree is removed after extraction. Source history initially uses a 32-commit window and expands only when needed to verify ancestry; monitor cache storage separately from bundle retention.

## Existing-server deployment

The supplied service/timer templates reuse an existing Node 22 + Git image pinned by digest through `CHECKER_RUNTIME_IMAGE`. Install the runtime-only `deployment/runtime` package/lock in a release directory, alongside `lib`, `scripts`, `data`, and `sources.registry.json`. Point `/opt/stellius-datasets/current` at the reviewed release. Run `npm ci --omit=dev --ignore-scripts` with that runtime lock; do not install or run plugin dependencies.

The worker mounts that code read-only and writes only `/var/lib/stellius-datasets`, owned by uid 1000. It has one CPU, a 1.5 GiB container memory limit and a small temporary filesystem. Each source extraction runs in a separate child process with a bounded heap, so parser memory is released between plugins and a failed extractor cannot terminate the coordinator. There is no paid scheduler, hosted build runner or search API involved.

Credentials stay outside the repository. Mount the existing GitHub credential store read-only at `/run/git-credentials` and set `CHECKER_CREDENTIAL_FILE` to that path. A protected `/etc/stellius-datasets/worker.env` supplies `CHECKER_GITLAB_TOKEN`; the askpass helper returns it only for `git.lumine.io`. Never put credentials in remote URLs, command arguments, status files, generated bundles or commits. `/etc/stellius-datasets/service.env` contains the runtime image digest. Restrict both files to the server operator.

Validate the service with `systemd-analyze verify`, perform a first cycle, review every source status and confirm last-good behavior, then enable `stellius-source-update.timer`. Stop the timer before changing credentials or worker code. A rollback changes the `current` release symlink and reruns a cycle; old dataset pointers remain usable. The service is not enabled merely by committing these templates.

The service preflight recovers a crashed container's lock only after Docker proves that container has stopped or has been removed. It retains the lock if the container is running, Docker is unavailable, or ownership is unfamiliar. Verify this recovery with `python -m unittest discover -s test -p test_worker_recovery.py`.

## Consumer rollout

Source synchronization and derived wiki publication are separate steps. Generated bundles remain private until a reviewed publishing policy and consumer mapping authorize their contents. No source cache is mounted into the wiki. The existing wiki manifest and Scribe compatibility projections are ready for staging, but dynamic registries, scope collisions and other known extraction gaps still prevent complete parity. Automatic free-form rewriting of authored wiki pages is not part of the worker.

Native wiki branches retain webhook updates and gain a five-minute fallback pull through the existing authoring lock and sync coalescer. External Mythic wiki imports continue through their existing three-way importer. These preserve handwritten documentation while the source-data adapters are completed.

## Live deployment checkpoint — 2026-11-27

The source updater is installed on the existing server and the five-minute timer is enabled. Runtime code is pinned to `784bd63dd3061be55202fa8152603ec7d90568bc`; its container image is pinned independently to a checked wiki image. The first completed run fetched all 27 registered repositories (20 Stellius and seven Mythic) without fetch or process failures. Ten partitions produced validated releases; fifteen retained diagnostic previews, and two require non-Java/source adapters. These are extraction coverage states, not failed repository synchronization. Generated reference replacement remains in progress.

Initial production verification exposed a heap limit when several large repositories shared one process. Per-source child processes now bound extraction memory and isolate failure; the coordinator continues with later repositories. Tests verify child failure isolation, interrupted snapshot cleanup, shallow-history expansion and stopped-container lease recovery. Active storage keeps private source caches separate from wiki content and bounds generated bundle retention.

All seven Mythic wiki connections now authenticate as Brickgard. Upstream write checks permit only MythicEnchants, so publishing is disabled for the other six until GitLab access is granted. The native Stellius wikis have verified webhook configuration and successful startup/five-minute pulls. The checked wiki deployment is `4fc6fb2424b613494d213da5511be59c96942203` (check run `46099866306`, deployment `46100021158`).
