import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';

type Dataset = { components: unknown[]; diagnostics: unknown[]; complete: boolean };
const engine = require('./dataset.cjs') as {
    buildDataset(config: unknown, base: string): Promise<Dataset>;
    publishBundle(dataset: Dataset, output: string, options: { preview: boolean }): Promise<{ directory: string }>;
};

export function activate(context: vscode.ExtensionContext): void {
    for (const preview of [false, true]) {
        context.subscriptions.push(vscode.commands.registerCommand(
            preview ? 'stelliusChecker.previewDatasets' : 'stelliusChecker.generateDatasets',
            async () => {
                const workspace = vscode.workspace.workspaceFolders?.[0];
                if (!workspace) {
                    void vscode.window.showErrorMessage('StelliusChecker needs an open workspace.');
                    return;
                }
                const config = vscode.workspace.getConfiguration('stelliusChecker');
                const resolve = (setting: string) => path.resolve(workspace.uri.fsPath, config.get<string>(setting)!);
                try {
                    let registry: unknown;
                    let base = workspace.uri.fsPath;
                    if (config.get<string>('registryFile')) {
                        const file = resolve('registryFile');
                        base = path.dirname(file);
                        registry = JSON.parse(await fs.readFile(file, 'utf8'));
                    } else {
                        const sources = [
                            { setting: 'mythicInstancesSource', id: 'stellius/mythicinstances', name: 'MythicInstances' },
                            { setting: 'starScriptSource', id: 'stellius/starscript', name: 'StarScript' },
                        ].map(source => {
                            const root = resolve(source.setting);
                            const repository = execFileSync('git', ['-C', root, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
                            return { id: source.id, name: source.name, visibility: 'restricted', repository,
                                javaRoots: [path.relative(repository, root)] };
                        });
                        registry = { schemaVersion: 1, audience: 'restricted', sources,
                            syntax: path.join(context.extensionPath, 'data', 'syntax-schemas.json') };
                    }
                    const dataset = await engine.buildDataset(registry, base);
                    const bundle = await engine.publishBundle(dataset, resolve('datasetDirectory'), { preview });
                    // Keep the installed standalone Scribe compatible, only after a clean validated release.
                    if (!preview) {
                        const output = resolve('datasetOutput');
                        await fs.mkdir(path.dirname(output), { recursive: true });
                        const temporary = path.join(path.dirname(output), `.dataset-${randomUUID()}.json`);
                        try {
                            await fs.copyFile(path.join(bundle.directory, 'stellius-components.json'), temporary);
                            await fs.rename(temporary, output);
                        } finally { await fs.rm(temporary, { force: true }); }
                    }
                    void vscode.window.showInformationMessage(
                        `${preview ? 'Dataset preview' : 'Dataset'}: ${dataset.components.length} components, ${dataset.diagnostics.length} issues.`,
                        'Open dataset'
                    ).then(action => {
                        if (action) void vscode.window.showTextDocument(vscode.Uri.file(path.join(bundle.directory, 'dataset.json')));
                    });
                } catch (error) {
                    void vscode.window.showErrorMessage(`Stellius dataset generation failed: ${String(error)}`);
                }
            }
        ));
    }
}
