import { parse } from 'java-parser';

export function children(node) {
  return Object.values(node?.children ?? {}).flat().filter(child => child.children);
}
export function nodes(node, name) {
  return [...(node?.name === name ? [node] : []), ...children(node).flatMap(child => nodes(child, name))];
}
function tokens(node) {
  if (!node) return [];
  if (!node.children) return [node];
  return Object.values(node.children).flat().flatMap(tokens).sort((a, b) => a.startOffset - b.startOffset);
}
function spelling(node) { return tokens(node).map(t => t.image).join(''); }
function decodeString(image) {
  let text;
  if (image.startsWith('"""')) {
    // JLS 3.10.6: normalize line endings, strip incidental indentation, then translate escapes.
    const lines = image.slice(3, -3).replaceAll('\r\n', '\n').replaceAll('\r', '\n').replace(/^[ \t\f]*\n/, '').split('\n');
    const indents = lines.filter((line, i) => /\S/.test(line) || i === lines.length - 1).map(line => /^[ \t\f]*/.exec(line)[0].length);
    const indent = Math.min(...indents);
    text = lines.map(line => line.slice(Math.min(indent, /^[ \t\f]*/.exec(line)[0].length)).replace(/[ \t\f]+$/, '')).join('\n');
  } else {
    if (!/^"(?:[^"\\]|\\.)*"$/s.test(image)) throw new Error('Unsupported Java string literal');
    text = image.slice(1, -1);
  }
  return text.replace(/\\(u+[a-f\d]{4}|[0-3][0-7]{0,2}|[4-7][0-7]?|[bstnfr"'\\]|\n)/gi, (_, escape) => {
    if (escape.startsWith('u')) return String.fromCharCode(parseInt(escape.replace(/^u+/, ''), 16));
    if (/^[0-7]/.test(escape)) return String.fromCharCode(parseInt(escape, 8));
    return { b: '\b', s: ' ', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', "'": "'", '\\': '\\', '\n': '' }[escape];
  });
}

// Evaluate only literal annotation data and same-class constants. Never execute source code.
function value(node, constants, stack = [], numericAsText = true) {
  const list = tokens(node);
  const images = list.map(t => t.image);
  if (images[0] === '{' && images.at(-1) === '}') {
    const array = nodes(node, 'elementValueArrayInitializer')[0];
    const initializer = nodes(node, 'arrayInitializer')[0];
    const entries = array?.children.elementValueList?.[0]?.children.elementValue
      ?? initializer?.children.variableInitializerList?.[0]?.children.variableInitializer ?? [];
    return entries.map(entry => value(entry, constants, stack, numericAsText));
  }
  if (images.length === 1 && images[0].startsWith('"')) return decodeString(images[0]);
  if (images.length === 1 && ['true', 'false'].includes(images[0])) return images[0] === 'true';
  // Java string concatenation; numbers are kept textual, without precision loss.
  if (images.length > 1 && images.every((image, i) => i % 2 ? image === '+' : image.startsWith('"'))) {
    return images.filter((_, i) => i % 2 === 0).map(decodeString).join('');
  }
  if (numericAsText && /^-?\d+(?:\.\d+)?[dDfFlL]?$/.test(images.join(''))) return images.join('').replace(/[dDfFlL]$/, '');
  const key = images.join('');
  if (constants.has(key) && !stack.includes(key)) return value(constants.get(key), constants, [...stack, key], numericAsText);
  throw new Error(`Unresolved constant expression: ${key.slice(0, 100)}`);
}

function annotationName(node) { return spelling(node.children.typeName?.[0]).split('.').at(-1); }
function annotations(modifiers) { return (modifiers ?? []).flatMap(m => m.children.annotation ?? []); }

// Resolve only finite syntax, never Java execution or arbitrary method calls.
function finiteStrings(node, constants, bindings = new Map(), stack = []) {
  const key = spelling(node);
  if (bindings.has(key)) {
    const values = bindings.get(key);
    if (!values) throw new Error(`Non-finite binding: ${key}`);
    return values;
  }
  if (constants.has(key) && !stack.includes(key)) return finiteStrings(constants.get(key), constants, bindings, [...stack, key]);
  if (/^new(?:java\.lang\.)?String\[\]\{/.test(key)) {
    const array = nodes(node, 'arrayInitializer')[0];
    return (array?.children.variableInitializerList?.[0]?.children.variableInitializer ?? []).flatMap(n => finiteStrings(n, constants, bindings, stack));
  }
  const primary = nodes(node, 'primary').find(n => spelling(n) === key);
  if (primary && /^(?:java\.util\.)?List\.of$/.test(spelling(primary.children.primaryPrefix?.[0])) && primary.children.primarySuffix?.length === 1) {
    const call = primary.children.primarySuffix[0].children.methodInvocationSuffix?.[0];
    if (call) return (call.children.argumentList?.[0]?.children.expression ?? []).flatMap(n => finiteStrings(n, constants, bindings, stack));
  }
  const raw = value(node, constants, [], false), values = Array.isArray(raw) ? raw : [raw];
  if (!values.length || values.some(v => typeof v !== 'string' || !v.trim())) throw new Error('Trigger names must be nonempty strings');
  return values;
}

function runtimeTriggerSite(className, method, expression, args) {
  const prefix = 'com.stelliusstudio.starscript.';
  if (className === prefix + 'trigger.TriggerDefinition') {
    if ((method === 'scheduled' && args.join(',') === 'name,true,false')
      || (method === 'consoleMessage' && args.join(',') === 'name,false,true')
      || (method === 'alias' && args.join(',') === 'alias,this')) return { factory: method };
  }
  const sites = [
    ['trigger.TriggerCatalog', 'createMythicBridge', ['canonicalName'], 'mythic-bridge', 'provider-registry', 'MythicMobs'],
    ['integration.instances.InstancesHook', 'register', ['trigger.name()', 'token'], 'instances-bridge', 'provider-registry', 'MythicInstances'],
    ['integration.rpg.RpgNativeTriggerService', 'register', ['trigger.name()'], 'rpg-bridge', 'provider-registry', 'MythicRPG'],
    ['trigger.compound.CompoundTriggerFactory', 'build', ['compound.getName()', 'TriggerCatalog.normalize(compound.getName())'], 'compound-trigger', 'user-configuration', null],
  ];
  const site = sites.find(s => className === prefix + s[0] && method === s[1] && s[2].includes(expression));
  return site ? { family: site[3], vocabulary: site[4], provider: site[5] } : null;
}

/**
 * Skill arguments are not declared anywhere: they are the config keys a component's constructor reads off
 * the skill line. Two shapes carry them:
 *
 *   mlc.getPlaceholderDouble(new String[]{"speed", "s"}, 1.0d)   several names, one default
 *   mlc.getString("name", null)                                  one name, only on the skill line itself
 *
 * The array form is unambiguous (`new String[]` beside a `get` is always a skill-line read), so its receiver
 * is matched loosely. The single-name form is not: most `get*("x")` calls read plugin YAML or some other
 * section, so it is limited to `mlc` and `event.getConfig()`. Pure text matching over the class body; no
 * source is ever executed. `text` must already have its comments blanked.
 */
export function configReads(text) {
  const found = [];
  const add = (names, rawType, rawDefault, offset) => {
    if (!names.length) return;
    const entry = { names, type: rawType || 'String', default: rawDefault === null || rawDefault === 'null' ? '' : rawDefault.replace(/^"|"$/g, ''), offset };
    // A key is often read twice, once to test for it and once with a fallback; the read with a default is the useful one.
    const at = found.findIndex(item => item.names[0] === names[0]);
    if (at === -1) found.push(entry);
    else if (found[at].default === '' && entry.default !== '') found[at] = entry;
  };
  for (const m of text.matchAll(/[\w.()]*\bget(\w+)\(\s*new String\[\]\s*\{([^}]*)\}\s*,\s*([^;)]*?)\s*\)/g)) {
    add(m[2].split(',').map(n => n.trim().replace(/^"|"$/g, '')).filter(Boolean), m[1], m[3], m.index);
  }
  for (const m of text.matchAll(/(?:\bmlc|event\.getConfig\(\))\.get(\w+)\(\s*"([^"]+)"\s*(?:,\s*([^;)]*?)\s*)?\)/g)) {
    add([m[2]], m[1], m[3] ?? null, m.index);
  }
  return found;
}

export function extractJava(text, origin, { triggerProfile = null } = {}) {
  if (triggerProfile && triggerProfile !== 'starscript-v1') throw new Error('Unknown trigger extraction profile');
  const tree = parse(text);
  // The same text with every comment replaced by spaces, so offsets still line up but commented-out code is not read.
  let uncommented = text;
  for (const comment of [...(tree.comments ?? [])].sort((a, b) => b.startOffset - a.startOffset)) {
    uncommented = uncommented.slice(0, comment.startOffset) + comment.image.replace(/[^\r\n]/g, ' ') + uncommented.slice(comment.endOffset + 1);
  }
  const components = [], diagnostics = [], runtimeComponents = [], extractionNotes = [], registrations = [];
  const consumed = new Set();
  const packageName = spelling(nodes(tree, 'packageDeclaration')[0]).replace(/^package|;$/g, '');
  const imports = new Map(nodes(tree, 'importDeclaration').map(n => spelling(n).replace(/^import|;$/g, '')).filter(n => !n.includes('*')).map(n => [n.split('.').at(-1), n]));
  const resolveType = name => imports.get(name) ?? (name.startsWith('com.') ? name : `${packageName}.${name}`);
  function diagnostic(code, node, message, severity = 'error') {
    diagnostics.push({ severity, code, ...origin, line: node.location.startLine, message });
  }
  function readAnnotation(annotation, constants) {
    const result = {};
    for (const pair of annotation.children.elementValuePairList?.[0]?.children.elementValuePair ?? []) {
      const key = pair.children.Identifier[0].image;
      try {
        const expression = pair.children.elementValue[0];
        const type = key === 'type' && /^ExtensionType\.(MECHANIC|CONDITION|TARGETER)$/.exec(spelling(expression));
        result[key] = type ? type[1].toLowerCase() : value(expression, constants);
      }
      catch (error) { diagnostic('unresolved-annotation', pair, `${annotationName(annotation)}.${key}: ${error.message}`); }
    }
    for (const key of ['name', 'placeholder', 'description', 'author', 'defValue', 'version']) {
      if (result[key] !== undefined && typeof result[key] !== 'string') {
        diagnostic('invalid-metadata', annotation, `${annotationName(annotation)}.${key} must be a string`);
        delete result[key];
      }
    }
    if (result.premium !== undefined && typeof result.premium !== 'boolean') {
      diagnostic('invalid-metadata', annotation, 'premium must be boolean');
      delete result.premium;
    }
    return result;
  }
  function strings(data, key, node) {
    const raw = data[key] ?? [];
    const list = Array.isArray(raw) ? raw : [raw];
    if (list.some(v => typeof v !== 'string' || !v.trim())) {
      diagnostic('invalid-metadata', node, `${key} must contain nonempty strings`);
      return [];
    }
    return [...new Set(list)];
  }
  function walk(node, enclosing = [], context = {}) {
    if (node.name === 'classDeclaration' && node.children.normalClassDeclaration) {
      const declaration = node.children.normalClassDeclaration[0];
      const className = spelling(declaration.children.typeIdentifier[0]);
      const qualifiedClass = [...(packageName ? [packageName] : []), ...enclosing, className].join('.');
      const body = declaration.children.classBody[0];
      const members = body.children.classBodyDeclaration ?? [];
      const fields = members.flatMap(member => member.children.classMemberDeclaration ?? [])
        .flatMap(member => member.children.fieldDeclaration ?? []);
      const constants = new Map();
      for (const field of fields) {
        const modifiers = (field.children.fieldModifier ?? []).map(spelling);
        if (!modifiers.includes('static') || !modifiers.includes('final')) continue;
        for (const variable of nodes(field, 'variableDeclarator')) {
          const name = spelling(variable.children.variableDeclaratorId[0]);
          if (variable.children.variableInitializer) {
            constants.set(name, variable.children.variableInitializer[0]);
            constants.set(`${className}.${name}`, variable.children.variableInitializer[0]);
          }
        }
      }
      const attributes = [];
      const declaredTagClaims = [];
      for (const annotation of annotations(node.children.classModifier).filter(a => annotationName(a) === 'StelliusTags')) {
        consumed.add(annotation);
        const pair = annotation.children.elementValuePairList?.[0]?.children.elementValuePair;
        const expression = pair?.length === 1 && pair[0].children.Identifier[0].image === 'value'
          ? pair[0].children.elementValue[0] : !pair ? annotation.children.elementValue?.[0] : null;
        try {
          if (!expression) throw new Error('Expected @StelliusTags({"category:tag"}) or value=...');
          const raw = value(expression, constants, [], false), list = Array.isArray(raw) ? raw : [raw];
          if (!list.length || list.some(tag => typeof tag !== 'string' || !tag.trim())) throw new Error('Tags must be nonempty string literals or same-class constants');
          for (const tag of new Set(list)) declaredTagClaims.push({ raw: tag,
            provenance: { ...origin, line: annotation.location.startLine, extractor: 'stellius-source-annotation' } });
        } catch (error) { diagnostic('invalid-source-tags', annotation, error.message); }
      }
      // Only the immediately preceding Javadoc belongs to this declaration.
      // Lexer comments exclude strings and other apparent comments in examples.
      const comment = (tree.comments ?? []).filter(c => c.endOffset < node.location.startOffset
        && !text.slice(c.endOffset + 1, node.location.startOffset).trim()).at(-1);
      if (comment?.image.startsWith('/**')) {
        let example = false;
        for (const [offset, rawLine] of comment.image.split(/\r?\n/).entries()) {
          const line = rawLine.replace(/^\s*(?:\/\*\*|\*)?\s?/, '').replace(/\*\/\s*$/, '').trim();
          if (/^```/.test(line)) { example = !example; continue; }
          if (/^<pre\b/i.test(line)) { example = true; continue; }
          if (/^<\/pre>/i.test(line)) { example = false; continue; }
          const match = !example && /^@stellius\.tags(?:\s+(.*))?$/.exec(line);
          if (match && !match[1]?.trim()) { diagnostic('invalid-source-tags', node, 'Javadoc @stellius.tags declaration is empty'); continue; }
          if (match) for (const tag of match[1].split(/[\s,]+/).filter(Boolean)) declaredTagClaims.push({ raw: tag,
            provenance: { ...origin, line: comment.startLine + offset, extractor: 'stellius-source-javadoc' } });
        }
      }
      if (declaredTagClaims.length && !annotations(node.children.classModifier).some(a => /^(Mythic(Mechanic|Condition|Targeter|Placeholder)|ScriptedExtension)$/.test(annotationName(a)))) {
        diagnostic('orphan-source-tags', node, 'Stellius tags require a supported component declaration on the same class');
      }
      for (const field of fields) {
        for (const top of annotations(field.children.fieldModifier)) {
          const fields = annotationName(top) === 'MythicFields' ? nodes(top, 'annotation').slice(1) : [top];
          for (const annotation of fields.filter(a => annotationName(a) === 'MythicField')) {
            const data = readAnnotation(annotation, constants);
            if (typeof data.name !== 'string' || !data.name.trim()) {
              diagnostic('missing-field-name', annotation, 'MythicField requires an explicit name');
              continue;
            }
            attributes.push({ name: data.name, aliases: strings(data, 'aliases', annotation),
              type: spelling(field.children.unannType[0]), description: data.description ?? '',
              default: data.defValue ?? '', since: data.version ?? '', premium: data.premium ?? false,
              provenance: { ...origin, line: annotation.location.startLine, extractor: 'java-annotation' } });
          }
        }
      }
      // Arguments the constructor reads off the skill line, for anything not already declared on a field.
      const bodyStart = body.location.startOffset;
      const known = new Set(attributes.flatMap(a => [a.name, ...a.aliases].map(n => n.toLowerCase())));
      for (const read of configReads(uncommented.slice(bodyStart, body.location.endOffset + 1))) {
        if (read.names.some(n => known.has(n.toLowerCase()))) continue;
        read.names.forEach(n => known.add(n.toLowerCase()));
        const line = text.slice(0, bodyStart + read.offset).split('\n').length;
        attributes.push({ name: read.names[0], aliases: read.names.slice(1), type: read.type, description: '', default: read.default,
          since: '', premium: false, provenance: { ...origin, line, extractor: 'java-config-read' } });
      }
      for (const annotation of annotations(node.children.classModifier)) {
        const match = /^Mythic(Mechanic|Condition|Targeter|Placeholder)$/.exec(annotationName(annotation));
        const scripted = annotationName(annotation) === 'ScriptedExtension';
        if (!match && !scripted) continue;
        consumed.add(annotation);
        const data = readAnnotation(annotation, constants);
        if (match?.[1] === 'Placeholder') data.name = data.placeholder ?? data.name;
        if (scripted && !['mechanic', 'condition', 'targeter'].includes(data.type)) {
          diagnostic('missing-extension-type', annotation, 'ScriptedExtension requires a resolved ExtensionType');
          continue;
        }
        if (typeof data.name !== 'string' || !data.name.trim()) {
          diagnostic('missing-component-name', annotation, 'Component requires a resolved nonempty name');
          continue;
        }
        components.push({ name: data.name, aliases: strings(data, 'aliases', annotation), kind: scripted ? data.type : match[1].toLowerCase(),
          class: qualifiedClass, description: data.description ?? '', author: data.author ?? '', attributes, declaredTagClaims,
          provenance: { ...origin, line: annotation.location.startLine, extractor: 'java-annotation' } });
      }
      for (const child of children(body)) walk(child, [...enclosing, className], { constants, className: qualifiedClass, classNode: node, bindings: new Map() });
      return;
    }
    if (node.name === 'methodDeclaration') {
      const declarator = node.children.methodHeader?.[0]?.children.methodDeclarator?.[0];
      context = { ...context, method: spelling(declarator?.children.Identifier?.[0]), methodNode: node };
    }
    if (triggerProfile && node.name === 'ifStatement') {
      const expression = spelling(node.children.expression[0]);
      const guard = /^(!?)(?:com\.stelliusstudio\.starscript\.platform\.)?Platform\.isPaper\(\)$/.exec(expression);
      if (guard && (expression.includes('com.stelliusstudio.starscript.platform.Platform') || resolveType('Platform') === 'com.stelliusstudio.starscript.platform.Platform')) {
        const evidence = { ...origin, line: node.location.startLine, condition: expression };
        for (const [i, statement] of node.children.statement.entries()) {
          const branch = Boolean(guard[1]) !== Boolean(i) ? 'spigot' : 'paper';
          walk(statement, enclosing, { ...context, platform: context.platform && context.platform !== branch ? 'conflicting-guards' : branch, platformEvidence: evidence });
        }
        return;
      }
    }
    if (node.name === 'enhancedForStatement') {
      const variable = spelling(nodes(node.children.localVariableDeclaration[0], 'variableDeclaratorId')[0]);
      const bindings = new Map(context.bindings ?? []);
      try {
        const bodyTokens = node.children.statement.flatMap(tokens);
        if (bodyTokens.some((t, i) => t.image === variable && ['=', '+=', '++', '--'].includes(bodyTokens[i + 1]?.image))) throw new Error('Mutable loop variable');
        bindings.set(variable, finiteStrings(node.children.expression[0], context.constants ?? new Map(), bindings));
      }
      catch { bindings.set(variable, null); }
      for (const statement of node.children.statement) walk(statement, enclosing, { ...context, bindings });
      return;
    }
    if (triggerProfile && node.name === 'primary') {
      const call = spelling(node.children.primaryPrefix?.[0]).match(/^(.+)\.(register|acquisition)$/);
      if (call && node.children.primarySuffix?.[0]?.children.methodInvocationSuffix) registrations.push({
        class: resolveType(call[1]), method: call[2], platform: context.platform ?? null,
        caller: { class: context.className, method: context.method ?? '<init>' },
        provenance: { ...origin, line: node.location.startLine }, guard: context.platformEvidence ?? null });
    }
    // Trigger catalog entries, including scheduler and console-message factory calls.
    let firstArgument;
    if (node.name === 'unqualifiedClassInstanceCreationExpression' && spelling(node.children.classOrInterfaceTypeToInstantiate?.[0]).split('.').at(-1) === 'TriggerDefinition') {
      firstArgument = node.children.argumentList?.[0]?.children.expression?.[0];
    } else if (node.name === 'primary' && /^TriggerDefinition\.(scheduled|consoleMessage)$/.test(spelling(node.children.primaryPrefix?.[0]))) {
      firstArgument = node.children.primarySuffix?.[0]?.children.methodInvocationSuffix?.[0]?.children.argumentList?.[0]?.children.expression?.[0];
    }
    if (firstArgument) {
      const expression = spelling(firstArgument);
      const args = (node.children.argumentList?.[0]?.children.expression ?? []).map(spelling);
      const site = triggerProfile && runtimeTriggerSite(context.className, context.method, expression, args);
      if (site) {
        const provenance = { ...origin, line: node.location.startLine, extractor: 'starscript-trigger-profile' };
        if (site.factory) extractionNotes.push({ kind: 'delegating-trigger-factory', factory: site.factory, class: context.className, provenance });
        else {
          runtimeComponents.push({ ...site, kind: 'trigger', class: context.className, method: context.method, expression, provenance });
          diagnostic('runtime-trigger-family', node, `${site.family}: names supplied by ${site.provider ?? 'user configuration'}; reported separately from finite declarations`, 'warning');
        }
      } else {
      try {
        let names;
        try { names = finiteStrings(firstArgument, context.constants ?? new Map(), context.bindings); }
        catch (initial) {
          // A private static helper with an unchanged String parameter can be
          // expanded only when every same-class call supplies a finite value.
          const method = context.methodNode;
          const modifiers = method?.children.methodModifier?.map(spelling) ?? [];
          const declarator = method?.children.methodHeader?.[0]?.children.methodDeclarator?.[0];
          const parameters = nodes(declarator, 'formalParameter');
          const index = parameters.findIndex(p => spelling(nodes(p, 'variableDeclaratorId')[0]) === expression);
          if (!modifiers.includes('private') || !modifiers.includes('static') || index < 0
            || spelling(nodes(parameters[index], 'unannType')[0]) !== 'String'
            || tokens(method).some((t, i, all) => t.image === expression && ['=', '+=', '++', '--'].includes(all[i + 1]?.image))) throw initial;
          const declarations = nodes(context.classNode, 'methodDeclarator').filter(n => spelling(n.children.Identifier?.[0]) === context.method);
          if (declarations.filter(n => nodes(n, 'formalParameter').length === parameters.length).length !== 1) throw initial;
          const candidates = nodes(context.classNode, 'primary')
            .filter(p => [context.method, `${context.className.split('.').at(-1)}.${context.method}`, `${context.className}.${context.method}`].includes(spelling(p.children.primaryPrefix?.[0])));
          const classTokens = tokens(context.classNode);
          if (classTokens.some((t, i) => t.image === '::' && classTokens[i + 1]?.image === context.method)
            || classTokens.filter((t, i) => t.image === context.method && classTokens[i + 1]?.image === '(').length !== candidates.length + declarations.length) throw initial;
          const calls = candidates.filter(p => p.location.startOffset < method.location.startOffset || p.location.endOffset > method.location.endOffset)
            .map(p => p.children.primarySuffix?.[0]?.children.methodInvocationSuffix?.[0]?.children.argumentList?.[0]?.children.expression)
            .filter(a => a?.length === parameters.length);
          if (!calls.length) throw initial;
          names = calls.flatMap(a => finiteStrings(a[index], context.constants ?? new Map()));
        }
        if (!names.length || names.length > 512) throw new Error('Trigger expansion must contain 1–512 finite names');
        for (const raw of new Set(names)) {
        components.push({ name: `on${raw}`, aliases: [raw], kind: 'trigger',
          class: [...(packageName ? [packageName] : []), ...enclosing].join('.') + `#${raw}`,
          description: '', author: '', attributes: [],
          registration: { expression, method: context.method ?? null, finiteExpansion: names.length > 1 },
          provenance: { ...origin, line: node.location.startLine, extractor: 'java-trigger-catalog' } });
        }
      } catch (error) { diagnostic('unresolved-trigger', node, error.message); }
      }
    }
    for (const child of children(node)) walk(child, enclosing, context);
  }
  walk(tree);
  for (const annotation of nodes(tree, 'annotation')) {
    if (/^(Mythic(Mechanic|Condition|Targeter|Placeholder)|ScriptedExtension|StelliusTags)$/.test(annotationName(annotation)) && !consumed.has(annotation)) {
      diagnostic('unsupported-declaration', annotation, 'Component annotation is not on a supported Java class declaration');
    }
  }
  return { components, diagnostics, runtimeComponents, extractionNotes, registrations };
}

export function reconcileTriggerVariants(components, registrations) {
  const result = [], groups = new Map();
  for (const component of components) {
    if (!groups.has(component.id)) groups.set(component.id, []);
    groups.get(component.id).push(component);
  }
  const evidence = (name, platform, method = 'register', stack = []) => {
    const key = `${name}.${method}`;
    if (stack.includes(key) || stack.length > 8) return null;
    const calls = registrations.filter(r => r.class === name && r.method === method);
    if (!calls.length) return null;
    const proof = [];
    for (const call of calls) {
      if (call.platform === platform) proof.push(call);
      else if (call.platform) return null;
      else {
        const parent = call.caller && evidence(call.caller.class, platform, call.caller.method, [...stack, key]);
        if (!parent) return null;
        proof.push(call, ...parent);
      }
    }
    return proof;
  };
  for (const group of groups.values()) {
    if (group.length !== 2 || group.some(c => c.kind !== 'trigger' || c.provenance.extractor !== 'java-trigger-catalog')) { result.push(...group); continue; }
    const fallback = group.find(c => c.class.startsWith('com.stelliusstudio.starscript.platform.'));
    const primary = group.find(c => c.class.startsWith('com.stelliusstudio.starscript.trigger.catalog.'));
    const spigotEvidence = fallback && evidence(fallback.class.split('#')[0], 'spigot');
    const paperEvidence = primary && evidence(primary.class.split('#')[0], 'paper');
    if (!spigotEvidence || !paperEvidence) { result.push(...group); continue; }
    result.push({ ...primary, aliases: [...new Set(group.flatMap(c => c.aliases))], platforms: ['paper', 'spigot'],
      variants: [[primary, 'paper', paperEvidence], [fallback, 'spigot', spigotEvidence]].map(([c, platform, guards]) => ({
        platform, class: c.class, provenance: c.provenance, registration: c.registration, guards })) });
  }
  return result;
}
