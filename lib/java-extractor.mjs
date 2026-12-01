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

export function extractJava(text, origin) {
  const tree = parse(text);
  const components = [], diagnostics = [];
  const consumed = new Set();
  const packageName = spelling(nodes(tree, 'packageDeclaration')[0]).replace(/^package|;$/g, '');
  function diagnostic(code, node, message) {
    diagnostics.push({ severity: 'error', code, ...origin, line: node.location.startLine, message });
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
  function walk(node, enclosing = []) {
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
      for (const child of children(body)) walk(child, [...enclosing, className]);
      return;
    }
    // Trigger catalog entries, including scheduler and console-message factory calls.
    let firstArgument;
    if (node.name === 'unqualifiedClassInstanceCreationExpression' && spelling(node.children.classOrInterfaceTypeToInstantiate?.[0]).split('.').at(-1) === 'TriggerDefinition') {
      firstArgument = node.children.argumentList?.[0]?.children.expression?.[0];
    } else if (node.name === 'primary' && /^TriggerDefinition\.(scheduled|consoleMessage)$/.test(spelling(node.children.primaryPrefix?.[0]))) {
      firstArgument = node.children.primarySuffix?.[0]?.children.methodInvocationSuffix?.[0]?.children.argumentList?.[0]?.children.expression?.[0];
    }
    if (firstArgument) {
      try {
        const raw = value(firstArgument, new Map());
        if (typeof raw !== 'string' || !raw.trim()) throw new Error('Trigger name must be a nonempty string');
        components.push({ name: `on${raw}`, aliases: [raw], kind: 'trigger',
          class: [...(packageName ? [packageName] : []), ...enclosing].join('.') + `#${raw}`,
          description: '', author: '', attributes: [],
          provenance: { ...origin, line: node.location.startLine, extractor: 'java-trigger-catalog' } });
      } catch (error) { diagnostic('unresolved-trigger', node, error.message); }
    }
    for (const child of children(node)) walk(child, enclosing);
  }
  walk(tree);
  for (const annotation of nodes(tree, 'annotation')) {
    if (/^(Mythic(Mechanic|Condition|Targeter|Placeholder)|ScriptedExtension|StelliusTags)$/.test(annotationName(annotation)) && !consumed.has(annotation)) {
      diagnostic('unsupported-declaration', annotation, 'Component annotation is not on a supported Java class declaration');
    }
  }
  return { components, diagnostics };
}
