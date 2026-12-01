import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { parseWikiMetadata, documentationBinding, mythicComponentPaths } from './wiki-metadata.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const json = value => JSON.stringify(value);
const git = (root, args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 }).trim();
const slash = value => value.replaceAll('\\', '/');
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

async function markdownFiles(root) {
  const files = [];
  for (const entry of (await fs.readdir(root, { withFileTypes: true })).sort((a, b) => compare(a.name, b.name))) {
    if (entry.name.startsWith('.') || ['node_modules', 'images', 'uploads'].includes(entry.name)) continue;
    if (entry.isSymbolicLink()) throw new Error('Wiki symlinks are not supported');
    const file = path.join(root, entry.name);
    if (entry.isDirectory()) files.push(...await markdownFiles(file));
    else if (entry.isFile() && /\.md$/i.test(entry.name)) files.push(file);
  }
  return files;
}

export async function readWikiInputs(source, baseDirectory, audience) {
  const documents = [], inputs = [], diagnostics = [], seen = new Set();
  for (const wiki of source.documentation ?? []) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(wiki.space) || seen.has(wiki.space)) throw new Error(`Invalid or duplicate documentation space: ${wiki.space}`);
    seen.add(wiki.space);
    if (!['public', 'restricted'].includes(wiki.visibility) || (audience === 'public' && wiki.visibility !== 'public')) throw new Error(`Documentation visibility is not permitted: ${wiki.space}`);
    const base = new URL(wiki.baseUrl);
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) throw new Error('Documentation baseUrl must be credential-free HTTPS');
    const rules = wiki.componentPaths ?? mythicComponentPaths;
    for (const rule of rules) {
      if (!['mechanic', 'condition', 'targeter', 'trigger', 'placeholder', 'aigoal', 'aitarget', 'auracomponent'].includes(rule.kind)
        || typeof rule.prefix !== 'string' || !rule.prefix || rule.prefix.startsWith('/') || rule.prefix.includes('\\') || rule.prefix.split('/').includes('..')) throw new Error('Invalid documentation component path rule');
    }
    const root = await fs.realpath(path.resolve(baseDirectory, wiki.repository));
    if (await fs.realpath(git(root, ['rev-parse', '--show-toplevel'])) !== root) throw new Error('Documentation repository must name its root');
    const revision = git(root, ['rev-parse', 'HEAD']);
    const status = git(root, ['status', '--porcelain', '--untracked-files=all']);
    const files = await markdownFiles(root);
    if (!files.length) throw new Error(`No Markdown found in documentation: ${wiki.space}`);
    const hashes = [];
    for (const file of files) {
      const relative = slash(path.relative(root, file));
      const bytes = await fs.readFile(file);
      const text = bytes.toString('utf8');
      const contentHash = digest(bytes);
      hashes.push({ path: relative, sha256: contentHash });
      const provenance = { source: source.id, space: wiki.space, path: relative, revision, dirty: Boolean(status), contentHash };
      if (!Buffer.from(text).equals(bytes)) diagnostics.push({ severity: 'warning', code: 'wiki-encoding', ...provenance, line: 1,
        message: 'Page contains non-UTF-8 bytes; decoded metadata may contain replacement characters. Original bytes and their hash are preserved.' });
      const metadata = parseWikiMetadata(text, provenance);
      diagnostics.push(...metadata.diagnostics);
      const pathname = relative.replace(/\.md$/i, '');
      documents.push({ id: `${source.id}/wiki/${wiki.space}/${encodeURIComponent(relative)}`, plugin: source.id, space: wiki.space,
        title: metadata.title ?? path.basename(pathname).replaceAll('-', ' ').replaceAll('_', ' '), summary: metadata.summary,
          aliases: metadata.aliases, headings: metadata.headings, annotations: metadata.annotations, tagClaims: metadata.tagClaims, declaredTagClaims: metadata.declaredTagClaims,
        binding: documentationBinding(relative, rules), provenance,
        url: base.toString().replace(/\/$/, '') + (/^(?:home|index)$/i.test(pathname) ? '' : '/' + pathname.split('/').map(encodeURIComponent).join('/')) });
    }
    if (git(root, ['rev-parse', 'HEAD']) !== revision || git(root, ['status', '--porcelain', '--untracked-files=all']) !== status) throw new Error(`Documentation changed during extraction: ${wiki.space}`);
    for (const input of hashes) if (digest(await fs.readFile(path.join(root, input.path))) !== input.sha256) throw new Error(`Documentation changed during extraction: ${wiki.space}`);
    inputs.push({ space: wiki.space, visibility: wiki.visibility, revision, dirty: Boolean(status), inputHash: digest(json(hashes)),
      baseUrl: base.toString(), componentPaths: rules, coverage: { markdownFiles: files.length, taggedPages: documents.filter(d => d.space === wiki.space && d.tagClaims.length).length } });
  }
  return { documents, inputs, diagnostics };
}
