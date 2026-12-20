import * as vscode from 'vscode';
import * as path from 'node:path';
import { componentsIn } from './previewTarget';
import { lensTitle, usageSummary, type UsageFile } from './usages';
import type { GraphStore } from './graphStore';

const SELECTOR: vscode.DocumentSelector = ['typescriptreact', 'javascriptreact', 'typescript', 'javascript'].map(language => ({ scheme: 'file', language }));
const SETTING = 'componentExplorer.codeLens.enabled';
const relative = (folder: vscode.WorkspaceFolder, file: string) => path.relative(folder.uri.fsPath, file).split(path.sep).join('/');

/**
 * "8 usages · 3 pages | Open in Graph | Live Preview" above every component definition. Counts come from
 * the shared component analysis; positions from the open document, so they follow unsaved edits.
 */
export function registerCodeLens(context: vscode.ExtensionContext, graphs: GraphStore, preview: (file: string, name: string) => Promise<void>) {
  const changed = new vscode.EventEmitter<void>();
  const provider: vscode.CodeLensProvider = {
    onDidChangeCodeLenses: changed.event,
    async provideCodeLenses(document, token) {
      if (!vscode.workspace.isTrusted || !vscode.workspace.getConfiguration().get<boolean>(SETTING, true)) return [];
      const folder = vscode.workspace.getWorkspaceFolder(document.uri);
      if (!folder) return [];
      // Parse the file first: files without components never start a scan.
      const components = componentsIn(document.getText(), document.uri.fsPath);
      if (!components.length) return [];
      const graph = await graphs.graphFor(folder);
      if (!graph || token.isCancellationRequested) return [];
      const file = relative(folder, document.uri.fsPath);
      const lenses: vscode.CodeLens[] = [];
      for (const { name, start } of components) {
        const summary = usageSummary(graph, file + '#' + name);
        if (!summary) continue; // a constant or context the analysis does not count as a component
        const position = document.positionAt(start);
        const range = new vscode.Range(position, position);
        const where = summary.pages.length ? `\nOn ${summary.pages.join(', ')}` : '';
        lenses.push(
          new vscode.CodeLens(range, summary.count
            ? { title: lensTitle(summary), command: 'componentExplorer.showUsages', arguments: [document.uri, name], tooltip: `Show where ${name} is used${where}` }
            : { title: lensTitle(summary), command: '', tooltip: summary.kind === 'root' ? `${name} is the application root` : `No component renders ${name}${where}` }),
          new vscode.CodeLens(range, { title: 'Open in Graph', command: 'componentExplorer.revealInMap', arguments: [document.uri, name], tooltip: `Select ${name} in the component graph` }),
          new vscode.CodeLens(range, { title: 'Live Preview', command: 'componentExplorer.previewComponent', arguments: [document.uri, name], tooltip: `Render ${name} on its own in Live Preview` }),
        );
      }
      return lenses;
    },
  };

  async function showUsages(uri: unknown, name: unknown) {
    if (!(uri instanceof vscode.Uri) || typeof name !== 'string') return;
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    const graph = folder && await graphs.graphFor(folder);
    const summary = folder && graph && usageSummary(graph, relative(folder, uri.fsPath) + '#' + name);
    if (!folder || !summary) return;
    if (!summary.count) { void vscode.window.showInformationMessage(`No component renders ${name}.`); return; }
    const side: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('split-horizontal'), tooltip: 'Open to the Side' };
    type FileItem = vscode.QuickPickItem & { entry: UsageFile };
    type LineItem = vscode.QuickPickItem & { file: vscode.Uri; line: number };
    const fileUri = (file: string) => vscode.Uri.file(path.join(folder.uri.fsPath, ...file.split('/')));

    /** Opens a usage at its `<Name` tag. */
    async function open(file: vscode.Uri, line: number, beside = false) {
      const document = await vscode.workspace.openTextDocument(file);
      const text = document.lineAt(Math.min(line - 1, document.lineCount - 1));
      const tag = text.text.indexOf('<' + name);
      const position = new vscode.Position(text.lineNumber, tag >= 0 ? tag + 1 : text.firstNonWhitespaceCharacterIndex);
      await vscode.window.showTextDocument(document, { selection: new vscode.Range(position, position), preview: !beside, viewColumn: beside ? vscode.ViewColumn.Beside : undefined });
    }
    async function lines(entry: UsageFile): Promise<LineItem[]> {
      const file = fileUri(entry.file);
      const document = await vscode.workspace.openTextDocument(file);
      return entry.usages.map(({ line, by }) => ({
        label: `$(symbol-misc) Line ${line}`,
        description: document.lineAt(Math.min(line - 1, document.lineCount - 1)).text.trim(),
        detail: `in ${by}`, file, line, buttons: [side],
      }));
    }

    const pick = vscode.window.createQuickPick<FileItem | LineItem>();
    const files: FileItem[] = summary.files.map(entry => ({
      label: `$(code) ${path.posix.basename(entry.file)}`,
      description: `×${entry.usages.length}   ${path.posix.dirname(entry.file)}`,
      detail: entry.usages.length > 1 ? undefined : `line ${entry.usages[0].line} · in ${entry.usages[0].by}`,
      entry, buttons: [side],
    }));
    const showFiles = () => {
      pick.title = `${name}: ${summary.count} ${summary.count === 1 ? 'usage' : 'usages'} in ${files.length} ${files.length === 1 ? 'file' : 'files'}`;
      pick.placeholder = summary.pages.length ? `On ${summary.pages.join(', ')} · choose a file` : 'Choose a file to open the usage';
      pick.buttons = [];
      pick.items = files;
    };
    const target = (item: FileItem | LineItem) => 'entry' in item ? { file: fileUri(item.entry.file), line: item.entry.usages[0].line } : item;
    showFiles();
    pick.matchOnDescription = true;
    pick.onDidTriggerButton(button => { if (button === vscode.QuickInputButtons.Back) showFiles(); });
    pick.onDidTriggerItemButton(async ({ item }) => { pick.hide(); const { file, line } = target(item); await open(file, line, true); });
    pick.onDidAccept(async () => {
      const item = pick.selectedItems[0];
      if (!item) return;
      // A file with several usages lists them, so you choose the line.
      if ('entry' in item && item.entry.usages.length > 1) {
        pick.title = `${name} in ${path.posix.basename(item.entry.file)}`;
        pick.placeholder = 'Choose a usage';
        pick.buttons = [vscode.QuickInputButtons.Back];
        pick.items = await lines(item.entry);
        return;
      }
      pick.hide();
      const { file, line } = target(item);
      await open(file, line);
    });
    pick.onDidHide(() => pick.dispose());
    pick.show();
  }

  context.subscriptions.push(
    changed,
    vscode.languages.registerCodeLensProvider(SELECTOR, provider),
    graphs.onDidChange(() => changed.fire()),
    vscode.workspace.onDidChangeConfiguration(event => { if (event.affectsConfiguration(SETTING)) changed.fire(); }),
    vscode.workspace.onDidGrantWorkspaceTrust(() => changed.fire()),
    vscode.commands.registerCommand('componentExplorer.showUsages', showUsages),
    vscode.commands.registerCommand('componentExplorer.previewComponent', (uri: unknown, name: unknown) => {
      if (uri instanceof vscode.Uri && typeof name === 'string') return preview(uri.fsPath, name);
    }),
  );
}
