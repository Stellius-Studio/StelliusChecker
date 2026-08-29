import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';

type ComponentKind = 'mechanic' | 'condition' | 'targeter' | 'placeholder' | 'trigger';

interface Component {
    name: string;
    aliases: string[];
    kind: ComponentKind;
    source: 'MythicInstances' | 'StarScript';
    file: string;
    description?: string;
}

interface Dataset {
    schemaVersion: 1;
    generatedAt: string;
    components: Component[];
    syntax: unknown;
}

export function activate(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
        vscode.commands.registerCommand('stelliusChecker.generateDatasets', async () => {
            const workspace = vscode.workspace.workspaceFolders?.[0];
            if (!workspace) {
                void vscode.window.showErrorMessage('StelliusChecker needs an open workspace.');
                return;
            }
            const config = vscode.workspace.getConfiguration('stelliusChecker');
            const resolve = (setting: string) =>
                path.resolve(workspace.uri.fsPath, config.get<string>(setting)!);
            try {
                const sources = [
                    { root: resolve('mythicInstancesSource'), source: 'MythicInstances' as const },
                    { root: resolve('starScriptSource'), source: 'StarScript' as const },
                ];
                const components = (await Promise.all(sources.map(async entry =>
                    scanSource(entry.root, entry.source)))).flat();
                const dataset: Dataset = {
                    schemaVersion: 1,
                    generatedAt: new Date().toISOString(),
                    components: deduplicate(components),
                    syntax: JSON.parse(await fs.readFile(path.join(context.extensionPath, 'data', 'syntax-schemas.json'), 'utf8')),
                };
                const output = resolve('datasetOutput');
                await fs.mkdir(path.dirname(output), { recursive: true });
                await fs.writeFile(output, `${JSON.stringify(dataset, null, 2)}\n`, 'utf8');
                void vscode.window.showInformationMessage(
                    `Stellius dataset generated: ${dataset.components.length} components.`
                );
            } catch (error) {
                void vscode.window.showErrorMessage(`Stellius dataset generation failed: ${String(error)}`);
            }
        })
    );
}

async function scanSource(root: string, source: Component['source']): Promise<Component[]> {
    const files = await findJavaFiles(root);
    const results = await Promise.all(files.map(async file => parseJavaFile(file, source)));
    return results.flat();
}

async function findJavaFiles(directory: string): Promise<string[]> {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    const children = await Promise.all(entries.map(async entry => {
        const target = path.join(directory, entry.name);
        if (entry.isDirectory()) return findJavaFiles(target);
        return entry.isFile() && entry.name.endsWith('.java') ? [target] : [];
    }));
    return children.flat();
}

async function parseJavaFile(file: string, source: Component['source']): Promise<Component[]> {
    const text = await fs.readFile(file, 'utf8');
    const components: Component[] = [];
    const annotation = /@Mythic(Mechanic|Condition|Targeter|Placeholder)\s*\(([\s\S]*?)\)\s*(?:public\s+)?(?:final\s+)?class\s+(\w+)/g;
    for (const match of text.matchAll(annotation)) {
        const kind = match[1].toLowerCase() as ComponentKind;
        const body = match[2];
        const name = /\bname\s*=\s*"([^"]+)"/.exec(body)?.[1];
        if (!name) continue;
        const aliases = [...(body.match(/\baliases\s*=\s*\{([^}]*)\}/)?.[1] ?? '').matchAll(/"([^"]+)"/g)]
            .map(alias => alias[1]);
        const description = /\bdescription\s*=\s*"([^"]+)"/.exec(body)?.[1];
        components.push({ name, aliases, kind, source, file, description });
    }
    for (const match of text.matchAll(/new\s+TriggerDefinition\s*\(\s*"([^"]+)"/g)) {
        components.push({ name: `on${match[1]}`, aliases: [match[1]], kind: 'trigger', source, file });
    }
    return components;
}

function deduplicate(components: Component[]): Component[] {
    const seen = new Map<string, Component>();
    for (const component of components) {
        const key = `${component.kind}:${component.name.toLowerCase()}`;
        if (!seen.has(key)) seen.set(key, component);
    }
    return [...seen.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
}
