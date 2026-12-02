import { fromMarkdown } from 'mdast-util-from-markdown';

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const plain = node => node.type === 'html' ? '' : node.value ?? (node.children ?? []).map(plain).join('');
const idFor = (namespace, path) => `${namespace}:${path.map(s => encodeURIComponent(s.toLowerCase())).join(':')}`;

export const mythicComponentPaths = [
  { kind: 'auracomponent', prefix: 'Skills/Mechanics/AuraComponents' },
  { kind: 'mechanic', prefix: 'Skills/Mechanics' },
  { kind: 'condition', prefix: 'Skills/Conditions' },
  { kind: 'targeter', prefix: 'Skills/Targeters' },
  { kind: 'trigger', prefix: 'Skills/Triggers' },
  { kind: 'placeholder', prefix: 'Skills/Placeholders' },
  { kind: 'aigoal', prefix: 'Mobs/Custom-AI/AI-Goal-Selectors' },
  { kind: 'aitarget', prefix: 'Mobs/Custom-AI/AI-Target-Selectors' },
];

export function parseWikiMetadata(text, origin) {
  const tree = fromMarkdown(text);
  const tags = [], declaredTagClaims = [], annotations = [], diagnostics = [], aliases = [], headings = [];
  let section = '', description = '';
  const title = tree.children.find(n => n.type === 'heading' && n.depth === 1);
  for (const node of tree.children) {
    if (node.type === 'heading') {
      section = plain(node).trim().toLowerCase();
      headings.push({ title: plain(node).trim(), depth: node.depth, line: node.position.start.line });
    } else if (node.type === 'paragraph' && section === 'description' && !description) {
      description = plain(node).trim().slice(0, 1200);
    } else if (section === 'aliases' && node.type === 'list') {
      for (const item of node.children) {
        const value = plain(item).trim();
        const match = /^(?:\[[xX]\]\s*)?([^\s,]+)$/.exec(value);
        if (match) aliases.push(match[1]);
      }
    }
  }
  function visit(node) {
    if (['code', 'inlineCode', 'blockquote'].includes(node.type)) return;
    if (node.type === 'html' && /^(?:\s*<!--[\s\S]*?-->\s*)+$/.test(node.value)) {
      for (const match of node.value.matchAll(/<!--\s*(tag|type|extends|stellius-tags):([\s\S]*?)-->/g)) {
        const provenance = { ...origin, line: node.position.start.line + node.value.slice(0, match.index).split('\n').length - 1, extractor: 'mythic-wiki-comment' };
        const raw = match[2];
        if (match[1] === 'stellius-tags') {
          const values = raw.trim().split(/[\s,]+/).filter(Boolean);
          if (!values.length) diagnostics.push({ severity: 'error', code: 'invalid-stellius-tag', ...provenance, message: 'Stellius tag declaration is empty' });
          for (const tag of values) declaredTagClaims.push({ raw: tag, provenance: { ...provenance, extractor: 'stellius-wiki-comment' } });
          continue;
        }
        if (match[1] !== 'tag') {
          annotations.push({ kind: match[1], raw, value: raw.trim(), provenance });
          continue;
        }
        const path = raw.trim().split(':');
        if (!path.length || path.some(segment => !/^[\p{L}\p{N}_*\-]+$/u.test(segment))) {
          diagnostics.push({ severity: 'warning', code: 'invalid-wiki-tag', ...provenance, message: 'Unrecognized Mythic tag syntax; original page is preserved' });
          continue;
        }
        tags.push({ id: idFor('mythic', path), namespace: 'mythic', path, raw, provenance });
      }
    }
    for (const child of node.children ?? []) visit(child);
  }
  visit(tree);
  return { title: title ? plain(title).trim() : null, summary: description,
    aliases: [...new Set(aliases)], headings, tagClaims: tags, declaredTagClaims, annotations, diagnostics };
}

export function documentationBinding(file, rules = mythicComponentPaths) {
  const path = file.replace(/\.md$/i, '');
  for (const rule of [...rules].sort((a, b) => b.prefix.length - a.prefix.length || compare(a.prefix, b.prefix))) {
    const prefix = `${rule.prefix}/`;
    if (!path.toLowerCase().startsWith(prefix.toLowerCase())) continue;
    const leaf = path.slice(prefix.length);
    if (!rule.recursive && leaf.includes('/')) continue;
    const name = leaf.split('/').at(-1);
    if (name.toLowerCase() === 'index' || name.toLowerCase() === rule.prefix.split('/').at(-1).toLowerCase()) return null;
    return { kind: rule.kind, name };
  }
  return null;
}

export function enrichMetadata(components, documents, taxonomy = null, taxonomyOrigin = null) {
  const definitions = new Map(), diagnostics = [], bindings = [], unmatched = [];
  function define(namespace, path, extra = {}) {
    for (let i = 1; i <= path.length; i++) {
      const segments = path.slice(0, i), id = idFor(namespace, segments);
      if (!definitions.has(id)) definitions.set(id, { id, namespace, path: segments, label: segments.at(-1),
        parent: i > 1 ? idFor(namespace, segments.slice(0, -1)) : null });
      if (i === path.length) Object.assign(definitions.get(id), extra);
    }
  }
  for (const document of documents) for (const claim of document.tagClaims.filter(c => c.namespace === 'mythic')) define(claim.namespace, claim.path);
  if (taxonomy) {
    if (taxonomy.schemaVersion !== 1 || !Array.isArray(taxonomy.tags)) throw new Error('Expected tag taxonomy schemaVersion 1');
    if ((taxonomy.documentRules !== undefined && !Array.isArray(taxonomy.documentRules))
      || (taxonomy.rules !== undefined && !Array.isArray(taxonomy.rules))
      || (taxonomy.mappings !== undefined && !Array.isArray(taxonomy.mappings))
      || (taxonomy.symbols !== undefined && (!taxonomy.symbols || typeof taxonomy.symbols !== 'object' || Array.isArray(taxonomy.symbols)))) throw new Error('Invalid taxonomy mappings or symbols');
    const ids = new Set();
    for (const tag of taxonomy.tags) {
      if (!Array.isArray(tag.path) || !tag.path.length || tag.path.some(s => typeof s !== 'string' || !s.trim())
        || tag.id !== idFor('stellius', tag.path) || ids.has(tag.id)) throw new Error(`Invalid or duplicate Stellius tag: ${tag.id}`);
      ids.add(tag.id);
      if (tag.aliases && (!Array.isArray(tag.aliases) || tag.aliases.some(s => typeof s !== 'string' || !s.trim()))) throw new Error(`Invalid tag aliases: ${tag.id}`);
      if (tag.description !== undefined && typeof tag.description !== 'string') throw new Error(`Invalid tag description: ${tag.id}`);
      define('stellius', tag.path, { description: tag.description ?? '', aliases: tag.aliases ?? [] });
    }
    for (const mapping of taxonomy.mappings ?? []) {
      if (typeof mapping.from !== 'string' || !/^mythic:[^\s]+$/.test(mapping.from) || !definitions.has(mapping.to) || !mapping.to.startsWith('stellius:')) throw new Error('Invalid Mythic-to-Stellius tag mapping');
    }
    for (const [symbol, overlay] of Object.entries(taxonomy.symbols ?? {})) {
      if (!overlay || !Array.isArray(overlay.tags) || overlay.tags.some(id => definitions.get(id)?.namespace !== 'stellius')
        || (overlay.excludeTags !== undefined && (!Array.isArray(overlay.excludeTags) || overlay.excludeTags.some(id => definitions.get(id)?.namespace !== 'stellius')))) throw new Error(`Unknown or invalid Stellius tags on ${symbol}`);
    }
    const documentRules = new Set();
    for (const rule of taxonomy.documentRules ?? []) {
      const validPath = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._/-]*$/.test(value)
        && !value.split('/').some(s => !s || s === '.' || s === '..');
      if (!rule || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(rule.id ?? '') || documentRules.has(rule.id)
        || (rule.space !== undefined && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(rule.space))
        || !Array.isArray(rule.prefixes) || rule.prefixes.some(p => !validPath(p))
        || (rule.files !== undefined && (!Array.isArray(rule.files) || rule.files.some(p => !validPath(p))))
        || !(rule.prefixes.length || rule.files?.length)
        || !Array.isArray(rule.tags) || !rule.tags.length || rule.tags.some(id => definitions.get(id)?.namespace !== 'stellius')) throw new Error(`Invalid document tag rule: ${rule?.id}`);
      documentRules.add(rule.id);
    }
    const rules = new Set();
    for (const rule of taxonomy.rules ?? []) {
      if (!rule || typeof rule.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(rule.id) || rules.has(rule.id)
        || !/^[a-z0-9-]+\/[a-z0-9-]+$/.test(rule.source ?? '')
        || !Array.isArray(rule.kinds) || !rule.kinds.length || rule.kinds.some(k => !['mechanic', 'condition', 'targeter', 'trigger', 'placeholder', 'aigoal', 'aitarget', 'auracomponent'].includes(k))
        || (rule.classPrefix !== undefined && !/^(?:[A-Za-z_$][\w$]*\.)+$/.test(rule.classPrefix))
        || !Array.isArray(rule.tags) || !rule.tags.length || rule.tags.some(id => definitions.get(id)?.namespace !== 'stellius')) throw new Error(`Invalid Stellius tag rule: ${rule?.id}`);
      rules.add(rule.id);
    }
  }
  function declared(record) {
    const result = [];
    record.unresolvedTagClaims = [];
    for (const claim of record.declaredTagClaims ?? []) {
      const value = claim.raw.trim().toLowerCase().replace(/^stellius:/, '');
      const id = `stellius:${value}`;
      if (!/^[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*)*$/.test(value) || !definitions.has(id)) {
        record.unresolvedTagClaims.push(claim);
        diagnostics.push({ severity: 'error', code: 'unknown-stellius-tag', ...claim.provenance,
          message: `Unknown Stellius tag ${JSON.stringify(claim.raw)}; add it to the controlled taxonomy or correct the declaration` });
        continue;
      }
      const tag = definitions.get(id);
      result.push({ ...claim, id, namespace: 'stellius', path: tag.path });
    }
    return result;
  }
  function rulesFor(component) {
    return (taxonomy?.rules ?? []).flatMap((rule, i) => {
      if (rule.source !== component.plugin || !rule.kinds.includes(component.kind)
        || (rule.classPrefix && !component.class?.startsWith(rule.classPrefix))) return [];
      return rule.tags.map(id => ({ id, namespace: 'stellius', path: definitions.get(id).path, rule: rule.id,
        provenance: { ...taxonomyOrigin, pointer: `/rules/${i}`, extractor: 'source-tag-rule', source: component.plugin,
          declaration: component.provenance } }));
    });
  }
  function expand(claims, symbol) {
    const result = [...claims];
    for (const [i, mapping] of (taxonomy?.mappings ?? []).entries()) {
      if (claims.some(c => c.id === mapping.from)) {
        const tag = definitions.get(mapping.to);
        result.push({ id: tag.id, namespace: 'stellius', path: tag.path, via: mapping.from,
          provenance: { ...taxonomyOrigin, pointer: `/mappings/${i}`, extractor: 'explicit-tag-mapping' } });
      }
    }
    const excluded = new Set(taxonomy?.symbols?.[symbol]?.excludeTags ?? []);
    const retained = result.filter(c => !excluded.has(c.id) || !['source-tag-rule', 'document-tag-rule', 'explicit-tag-mapping'].includes(c.provenance?.extractor));
    for (const id of taxonomy?.symbols?.[symbol]?.tags ?? []) {
      const tag = definitions.get(id);
      if (!tag || tag.namespace !== 'stellius') throw new Error(`Unknown Stellius tag on ${symbol}: ${id}`);
      retained.push({ id: tag.id, namespace: 'stellius', path: tag.path,
        provenance: { ...taxonomyOrigin, pointer: `/symbols/${symbol.replaceAll('~', '~0').replaceAll('/', '~1')}/tags`, extractor: 'manual-tag-overlay' } });
    }
    return retained;
  }
  const lookup = new Map();
  for (const component of components) {
    component.tags = component.tags.filter(t => t.startsWith('plugin:') || t.startsWith('kind:'));
    component.tagClaims = [...declared(component), ...rulesFor(component)];
    component.documentation = [];
    for (const name of new Set([component.name, ...component.aliases].map(n => n.toLowerCase()))) {
      const key = `${component.plugin}/${component.kind}/${name}`;
      if (!lookup.has(key)) lookup.set(key, new Set());
      lookup.get(key).add(component);
    }
  }
  for (const document of documents) {
    const imported = document.tagClaims.filter(c => c.namespace === 'mythic');
    const authored = declared(document);
    const file = document.provenance.path.toLowerCase();
    const derived = (taxonomy?.documentRules ?? []).flatMap((rule, i) => {
      if ((rule.space && rule.space !== document.space)
        || !(rule.files?.includes(file) || rule.prefixes.some(prefix => file.startsWith(prefix + '/')))) return [];
      return rule.tags.map(id => ({ id, namespace: 'stellius', path: definitions.get(id).path, rule: rule.id,
        provenance: { ...taxonomyOrigin, pointer: `/documentRules/${i}`, extractor: 'document-tag-rule', declaration: document.provenance } }));
    });
    document.tagClaims = expand([...imported, ...authored, ...derived], document.id);
    document.tags = [...new Set(document.tagClaims.map(c => c.id))].sort(compare);
    if (!document.binding) continue;
    const matches = new Set([document.binding.name, ...document.aliases].flatMap(name => [...lookup.get(`${document.plugin}/${document.binding.kind}/${name.toLowerCase()}`) ?? []]));
    if (matches.size !== 1) {
      const outcome = matches.size ? 'ambiguous' : 'unmatched';
      unmatched.push({ document: document.id, plugin: document.plugin, kind: document.binding.kind, name: document.binding.name, outcome });
      if (imported.length || authored.length || matches.size) diagnostics.push({ severity: 'warning', code: `${outcome}-wiki-binding`, ...document.provenance, line: 1,
        message: `Wiki metadata has ${outcome} source identity: ${document.binding.kind}/${document.binding.name}` });
      continue;
    }
    const component = [...matches][0];
    component.tagClaims.push(...imported, ...authored, ...derived);
    component.documentation.push(document.id);
    bindings.push({ document: document.id, symbol: component.id });
  }
  for (const component of components) {
    component.tagClaims = expand(component.tagClaims, component.id);
    component.tags = [...new Set([...component.tags, ...component.tagClaims.map(c => c.id)])].sort(compare);
  }
  const index = new Map([...definitions.keys()].map(tag => [tag, { tag, symbols: new Set(), documents: new Set(), directSymbols: new Set(), directDocuments: new Set() }]));
  for (const [records, field, direct] of [[components, 'symbols', 'directSymbols'], [documents, 'documents', 'directDocuments']]) {
    for (const record of records) {
      for (const id of new Set(record.tagClaims.map(c => c.id))) {
        index.get(id)[direct].add(record.id);
        for (let current = id; current; current = definitions.get(current).parent) index.get(current)[field].add(record.id);
      }
    }
  }
  const tagIndex = [...index.values()].sort((a, b) => compare(a.tag, b.tag)).map(entry => ({ tag: entry.tag,
    symbols: [...entry.symbols].sort(compare), documents: [...entry.documents].sort(compare),
    directSymbols: [...entry.directSymbols].sort(compare), directDocuments: [...entry.directDocuments].sort(compare) }));
  const tagCoverage = [...new Set([...components, ...documents].map(c => c.plugin))].sort(compare).map(plugin => {
    const records = components.filter(c => c.plugin === plugin);
    const pages = documents.filter(c => c.plugin === plugin);
    const tagged = records.filter(c => c.tagClaims.some(t => t.namespace === 'stellius'));
    return { plugin, total: records.length, tagged: tagged.length, untagged: records.length - tagged.length,
      declared: records.filter(c => c.tagClaims.some(t => ['stellius-source-annotation', 'stellius-source-javadoc', 'stellius-wiki-comment'].includes(t.provenance?.extractor))).length,
      byRule: records.filter(c => c.tagClaims.some(t => t.provenance?.extractor === 'source-tag-rule')).length,
      unresolved: records.filter(c => c.unresolvedTagClaims.length).length,
      documents: pages.length, taggedDocuments: pages.filter(d => d.tagClaims.some(c => c.namespace === 'stellius')).length,
      unresolvedDocuments: pages.filter(d => d.unresolvedTagClaims.length).length };
  });
  return { tagDefinitions: [...definitions.values()].sort((a, b) => compare(a.id, b.id)), tagCoverage, documentationBindings: bindings,
    tagIndex, unmatchedDocumentation: unmatched, diagnostics };
}
