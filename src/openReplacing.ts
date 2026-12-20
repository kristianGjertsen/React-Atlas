import * as vscode from 'vscode';

/** The editor tab this extension opened last, unless the user already had that file open. */
let owned: vscode.Uri | undefined;

const tabUri = (tab: vscode.Tab) => {
  const input = tab.input as { uri?: vscode.Uri; modified?: vscode.Uri } | undefined;
  return input?.uri ?? input?.modified;
};
const tabsFor = (uri: vscode.Uri) =>
  (vscode.window.tabGroups?.all ?? []).flatMap(group => group.tabs).filter(tab => tabUri(tab)?.toString() === uri.toString());

/**
 * Opens a file in place of the file opened last from Component Explorer, so navigating never piles up tabs.
 * Tabs with unsaved changes, pinned tabs and files that were already open are left alone.
 */
export async function openReplacing(uri: vscode.Uri, options: vscode.TextDocumentShowOptions = {}) {
  const previous = owned;
  const alreadyOpen = tabsFor(uri).length > 0;
  const show = { preview: true, ...options };
  try {
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), show);
  } catch {
    // Images, PDFs and other binary files open in their own editors.
    await vscode.commands.executeCommand('vscode.open', uri, show);
  }
  owned = alreadyOpen ? undefined : uri;
  if (!previous || previous.toString() === uri.toString()) return;
  const stale = tabsFor(previous).filter(tab => !tab.isDirty && !tab.isPinned);
  if (stale.length) await vscode.window.tabGroups.close(stale, true);
}
