import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { publishBundle, compilerVersion, json, hash } from './dataset.mjs';
import { publishWikiTags, pruneWikiTagSources } from './wiki-tags.mjs';

const execute = promisify(execFile);
const sourceId = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/;
const branchName = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

async function git(directory, args) {
  try {
    const credentials = process.env.CHECKER_CREDENTIAL_FILE
      ? ['-c', `credential.helper=store --file=${process.env.CHECKER_CREDENTIAL_FILE}`] : [];
    const result = await execute('git', ['-c', 'core.hooksPath=/dev/null', ...credentials, '-C', directory, ...args], {
      encoding: 'utf8', timeout: 120000, maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_LFS_SKIP_SMUDGE: '1' },
    });
    return result.stdout.trim();
  } catch (error) {
    // Never persist command arguments, credential-helper output or source code in the status feed.
    throw new Error(`Git ${args[0]} failed (${error.killed ? 'timeout' : error.code ?? 'unknown'})`);
  }
}

async function readJson(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

async function writeJson(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try { await fs.writeFile(temporary, json(data)); await fs.rename(temporary, file); }
  finally { await fs.rm(temporary, { force: true }); }
}

async function lock(root) {
  await fs.mkdir(root, { recursive: true });
  const file = path.join(root, 'worker.lock');
  const owner = { pid: process.pid, host: os.hostname(), id: randomUUID() };
  for (let retry = 0; retry < 2; retry++) {
    try {
      const handle = await fs.open(file, 'wx');
      try { await handle.writeFile(json(owner)); } finally { await handle.close(); }
      return async () => {
        if ((await readJson(file, null))?.id === owner.id) await fs.unlink(file);
      };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const previous = await readJson(file, null);
      if (!previous || previous.host !== owner.host || !Number.isSafeInteger(previous.pid)) throw new Error('Worker lock requires operator inspection');
      try { process.kill(previous.pid, 0); }
      catch (error) {
        if (error.code === 'ESRCH') { await fs.unlink(file); continue; }
      }
      throw new Error('A source worker is already running');
    }
  }
  throw new Error('Cannot acquire source worker lock');
}

export function validateRegistry(registry, { allowLocalRemotes = false } = {}) {
  if (registry.schemaVersion !== 1 || !Array.isArray(registry.sources) || !registry.sources.length) throw new Error('Expected source registry schemaVersion 1');
  const ids = new Set();
  for (const source of registry.sources) {
    if (!sourceId.test(source.id) || ids.has(source.id)) throw new Error(`Invalid or duplicate source ID: ${source.id}`);
    ids.add(source.id);
      if (source.wikiTags !== undefined && typeof source.wikiTags !== 'boolean') throw new Error('wikiTags must be an explicit boolean');
      if (source.triggerProfile !== undefined && (source.triggerProfile !== 'starscript-v1' || source.id !== 'stellius/starscript')) throw new Error(`Unsupported trigger profile: ${source.id}`);
    if (!source.name || !['public', 'restricted'].includes(source.visibility)) throw new Error(`Source ${source.id} needs a name and visibility`);
    if (!branchName.test(source.branch) || source.branch.includes('..') || source.branch.endsWith('/') || source.branch.includes('//') || source.branch.endsWith('.lock')) throw new Error(`Invalid source branch: ${source.id}`);
    let remote;
    try { if (!(allowLocalRemotes && path.isAbsolute(source.remote))) remote = new URL(source.remote); } catch { /* Local test repositories require explicit opt-in. */ }
    if (remote) {
      if (remote.protocol !== 'https:' || remote.username || remote.password || remote.search || remote.hash) throw new Error(`Source ${source.id} needs credential-free HTTPS`);
    } else if (!allowLocalRemotes || !path.isAbsolute(source.remote)) throw new Error(`Source ${source.id} needs an HTTPS remote`);
    if (!Array.isArray(source.javaRoots) || source.javaRoots.some(p => typeof p !== 'string' || !p || path.isAbsolute(p) || p.replaceAll('\\', '/').split('/').includes('..'))) throw new Error(`Invalid Java roots: ${source.id}`);
    if (source.documentation !== undefined && !Array.isArray(source.documentation)) throw new Error('Documentation inputs must be an array');
    const spaces = new Set();
    for (const wiki of source.documentation ?? []) {
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(wiki.space) || spaces.has(wiki.space)) throw new Error('Invalid or duplicate documentation space');
      spaces.add(wiki.space);
      validateRegistry({ schemaVersion: 1, sources: [{ id: source.id, name: source.name, remote: wiki.remote,
        branch: wiki.branch, visibility: wiki.visibility, javaRoots: [] }] }, { allowLocalRemotes });
    }
  }
}

async function compilerFingerprint(registry, base) {
  const inputs = await Promise.all(['dataset.mjs', 'java-extractor.mjs', 'source-worker.mjs', 'wiki-inputs.mjs', 'wiki-metadata.mjs', 'wiki-tags.mjs'].map(name => fs.readFile(fileURLToPath(new URL(name, import.meta.url)))));
  inputs.push(await fs.readFile(fileURLToPath(new URL('../scripts/extract-source.mjs', import.meta.url))));
  inputs.push(await fs.readFile(fileURLToPath(new URL('../package-lock.json', import.meta.url))));
  if (registry.syntax) inputs.push(await fs.readFile(path.resolve(base, registry.syntax)));
  if (registry.taxonomy) inputs.push(await fs.readFile(path.resolve(base, registry.taxonomy)));
  return hash(Buffer.concat(inputs));
}

async function extractSnapshot(config, sourceRoot, baseDirectory) {
  const id = randomUUID();
  const input = path.join(sourceRoot, `.extract-${id}.json`);
  const output = path.join(sourceRoot, `.result-${id}.json`);
  const env = { ...process.env };
  delete env.CHECKER_GITLAB_TOKEN;
  delete env.CHECKER_CREDENTIAL_FILE;
  delete env.GIT_ASKPASS;
  try {
    await writeJson(input, { config, baseDirectory });
    try {
      await execute(process.execPath, ['--max-old-space-size=768', fileURLToPath(new URL('../scripts/extract-source.mjs', import.meta.url)), input, output], {
        env, timeout: 8 * 60 * 1000, maxBuffer: 1024 * 1024,
      });
    } catch (error) {
      throw new Error(`Source extraction process failed (${error.killed ? 'timeout' : error.signal ?? error.code ?? 'unknown'}); other sources will continue`);
    }
    return await readJson(output, null);
  } finally {
    await fs.rm(input, { force: true });
    await fs.rm(output, { force: true });
  }
}

async function removeAbandonedSnapshots(mirror, sourceRoot) {
  const listing = await git(mirror, ['worktree', 'list', '--porcelain']);
  for (const line of listing.split('\n')) {
    if (!line.startsWith('worktree ')) continue;
    const snapshot = path.resolve(line.slice(9));
    if (path.dirname(snapshot) === path.resolve(sourceRoot) && /^snapshot-[a-f0-9-]{36}$/.test(path.basename(snapshot))) {
      await git(mirror, ['worktree', 'remove', '--force', snapshot]);
    }
  }
}

async function fetchRepository(mirror, remote, branch) {
  await fs.mkdir(path.dirname(mirror), { recursive: true });
  try { await fs.stat(mirror); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await fs.mkdir(mirror);
    await git(mirror, ['init', '--bare', '--quiet']);
    await git(mirror, ['remote', 'add', 'origin', remote]);
  }
  if (await git(mirror, ['remote', 'get-url', 'origin']) !== remote) throw new Error('Configured remote changed; review and provision a new source cache');
  await removeAbandonedSnapshots(mirror, path.dirname(mirror));
  const refspec = `+refs/heads/${branch}:refs/remotes/source/tracked`;
  await git(mirror, ['fetch', '--quiet', '--no-tags', '--depth=32', 'origin', refspec]);
  return { head: await git(mirror, ['rev-parse', 'refs/remotes/source/tracked']), refspec };
}

async function verifyActiveRelease(sourceRoot, source, lastGood) {
  if (!lastGood || !/^[a-f0-9]{64}$/.test(lastGood.bundle)) throw new Error('Active release record is missing or invalid');
  const output = path.join(sourceRoot, source.visibility);
  const pointer = await readJson(path.join(output, 'latest.json'), null);
  const relative = `releases/${lastGood.bundle}/manifest.json`;
  if (pointer?.id !== lastGood.bundle || pointer.manifest !== relative) throw new Error('Active dataset pointer failed verification');
  const text = await fs.readFile(path.join(output, relative), 'utf8');
  const manifest = JSON.parse(text);
  if (hash(text) !== pointer.sha256 || manifest.id !== lastGood.bundle || hash(json(manifest.files)) !== lastGood.bundle) throw new Error('Active dataset manifest failed verification');
  for (const [file, digest] of Object.entries(manifest.files)) {
    if (path.isAbsolute(file) || file.replaceAll('\\', '/').split('/').includes('..')) throw new Error('Invalid active dataset path');
    if (hash(await fs.readFile(path.join(output, 'releases', lastGood.bundle, file))) !== digest) throw new Error('Active dataset content failed verification');
  }
}

async function pruneBundles(directory, protectedId, keep) {
  let entries;
  try { entries = await fs.readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  const bundles = await Promise.all(entries.filter(e => e.isDirectory() && /^[a-f0-9]{64}$/.test(e.name)).map(async entry => ({
    name: entry.name, modified: (await fs.stat(path.join(directory, entry.name))).mtimeMs,
  })));
  bundles.sort((a, b) => b.modified - a.modified || a.name.localeCompare(b.name));
  const retained = new Set([protectedId, ...bundles.slice(0, keep).map(b => b.name)]);
  for (const bundle of bundles) {
    const target = path.resolve(directory, bundle.name);
    if (!retained.has(bundle.name) && path.dirname(target) === path.resolve(directory)) await fs.rm(target, { recursive: true });
  }
}

// Every source is an independent release partition. One broken plugin never freezes another.
export async function updateSources(registry, baseDirectory, stateRoot, options = {}) {
  validateRegistry(registry, options);
  stateRoot = path.resolve(stateRoot);
  const releaseLock = await lock(stateRoot);
  try {
    const fingerprint = await compilerFingerprint(registry, baseDirectory);
    if (options.wikiTagsDirectory) await pruneWikiTagSources(path.resolve(options.wikiTagsDirectory), registry.sources);
    const previous = await readJson(path.join(stateRoot, 'status.json'), { schemaVersion: 1, sources: [] });
    const records = new Map(previous.sources.map(source => [source.id, source]));
    const report = { schemaVersion: 1, compilerVersion, startedAt: new Date().toISOString(), sources: [] };
    for (const source of registry.sources) {
      const before = records.get(source.id);
      const record = { id: source.id, name: source.name, branch: source.branch, visibility: source.visibility,
        checkedAt: new Date().toISOString(), status: 'checking', head: before?.head ?? null,
        lastGood: before?.visibility === source.visibility ? before.lastGood : null };
      const sourceRoot = path.join(stateRoot, 'sources', source.id);
      const mirror = path.join(sourceRoot, 'repository.git');
      let snapshot;
      const wikiInputs = [], wikiSnapshots = [];
      try {
        const { head, refspec } = await fetchRepository(mirror, source.remote, source.branch);
        record.head = head;
        if (before?.lastGood?.revision && before.branch === source.branch) {
          try { await git(mirror, ['merge-base', '--is-ancestor', before.lastGood.revision, head]); }
          catch {
            // A busy branch can advance beyond the shallow window between checks.
            if (await git(mirror, ['rev-parse', '--is-shallow-repository']) === 'true') {
              await git(mirror, ['fetch', '--quiet', '--no-tags', '--unshallow', 'origin', refspec]);
            }
            try { await git(mirror, ['merge-base', '--is-ancestor', before.lastGood.revision, head]); }
            catch { throw new Error('Source history was rewritten; last-good release retained pending review'); }
          }
        }
        for (const wiki of source.documentation ?? []) {
          const root = path.join(sourceRoot, 'documentation', wiki.space);
          const repository = path.join(root, 'repository.git');
          wikiInputs.push({ wiki, root, repository, ...await fetchRepository(repository, wiki.remote, wiki.branch) });
        }
        record.documentation = wikiInputs.map(input => ({ space: input.wiki.space, revision: input.head }));
        const inputKey = hash(json({ head, documentation: record.documentation, fingerprint, source }));
        record.inputKey = inputKey;
        if (before?.inputKey === inputKey && ['current', 'blocked', 'needs-adapter'].includes(before.status)) {
          if (before.status === 'current') await verifyActiveRelease(sourceRoot, source, record.lastGood);
          Object.assign(record, { status: before.status, lastBuiltAt: before.lastBuiltAt, components: before.components,
            diagnostics: before.diagnostics, preview: before.preview, reason: before.reason, unchanged: true });
        } else if (!source.javaRoots.length) {
          record.status = 'needs-adapter';
          record.reason = 'Repository is synchronized; no active Java source roots are registered';
        } else {
          snapshot = path.join(sourceRoot, `snapshot-${randomUUID()}`);
          await git(mirror, ['worktree', 'add', '--quiet', '--detach', snapshot, head]);
          const documentation = [];
          for (const input of wikiInputs) {
            const target = path.join(input.root, `snapshot-${randomUUID()}`);
            wikiSnapshots.push({ mirror: input.repository, target });
            await git(input.repository, ['worktree', 'add', '--quiet', '--detach', target, input.head]);
            documentation.push({ ...input.wiki, repository: target });
          }
          const dataset = await extractSnapshot({ schemaVersion: 1, audience: source.visibility,
            syntax: registry.syntax ? path.resolve(baseDirectory, registry.syntax) : undefined,
            taxonomy: registry.taxonomy ? path.resolve(baseDirectory, registry.taxonomy) : undefined,
            sources: [{ ...source, repository: snapshot, documentation }] }, sourceRoot, baseDirectory);
          record.lastBuiltAt = new Date().toISOString();
          record.components = dataset.components.length;
          record.diagnostics = dataset.diagnostics.length;
          // A push arriving while extraction ran must not be promoted as the newest input.
          await git(mirror, ['fetch', '--quiet', '--no-tags', 'origin', refspec]);
          if (await git(mirror, ['rev-parse', 'refs/remotes/source/tracked']) !== head) throw new Error('Source changed during extraction; retrying on the next cycle');
          for (const input of wikiInputs) {
            await git(input.repository, ['fetch', '--quiet', '--no-tags', 'origin', input.refspec]);
            if (await git(input.repository, ['rev-parse', 'refs/remotes/source/tracked']) !== input.head) throw new Error('Documentation changed during extraction; retrying on the next cycle');
          }
          const output = path.join(sourceRoot, source.visibility);
          const bundle = await publishBundle(dataset, output, { preview: !dataset.complete });
          if (dataset.complete) {
            record.status = 'current';
            record.lastGood = { revision: head, bundle: bundle.id, publishedAt: new Date().toISOString() };
          } else {
            record.status = 'blocked';
            record.preview = bundle.id;
            record.reason = 'Extraction diagnostics require review; last-good release retained';
          }
        }
        if (record.status === 'current' && source.wikiTags && options.wikiTagsDirectory) {
          const dataset = await readJson(path.join(sourceRoot, source.visibility, 'releases', record.lastGood.bundle, 'dataset.json'));
          await publishWikiTags(dataset, source, path.resolve(options.wikiTagsDirectory));
        }
        try {
          await pruneBundles(path.join(sourceRoot, source.visibility, 'releases'), record.lastGood?.bundle, 3);
          await pruneBundles(path.join(sourceRoot, source.visibility, 'previews'), record.preview, 2);
        } catch { record.cleanupRequired = true; }
      } catch (error) {
        record.status = 'failed';
        record.reason = error.message;
      } finally {
        for (const wiki of wikiSnapshots) {
          try { await git(wiki.mirror, ['worktree', 'remove', '--force', wiki.target]); }
          catch { record.cleanupRequired = true; }
        }
        if (snapshot) {
          try { await git(mirror, ['worktree', 'remove', '--force', snapshot]); }
          catch { record.cleanupRequired = true; }
        }
      }
      report.sources.push(record);
      // Persist progress after each repository so an interrupted run still exposes its progress.
      await writeJson(path.join(stateRoot, 'status.json'), { ...report, running: true,
        sources: registry.sources.map(s => report.sources.find(r => r.id === s.id) ?? records.get(s.id) ?? { id: s.id, status: 'pending' }) });
      options.onSource?.(record);
    }
    report.finishedAt = new Date().toISOString();
    report.running = false;
    await writeJson(path.join(stateRoot, 'status.json'), report);
    return report;
  } finally { await releaseLock(); }
}
