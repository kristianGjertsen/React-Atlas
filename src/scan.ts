import * as vscode from 'vscode';
import { analyzeProject } from './analyzer';
import type { ComponentGraph } from './model';

export const SCAN_EXCLUDE = '**/{node_modules,dist,build,coverage,.git,.next,.vscode,out}/**';

/** Source files of one workspace folder, capped by componentExplorer.maxFiles. */
export async function findSources(workspace: vscode.WorkspaceFolder, glob = '**/*.{tsx,jsx,ts,js}') {
  const config = vscode.workspace.getConfiguration('componentExplorer', workspace.uri);
  const limit = Math.min(10000, Math.max(20, config.get<number>('maxFiles', 1500)));
  const files = await vscode.workspace.findFiles(new vscode.RelativePattern(workspace, glob), SCAN_EXCLUDE, limit + 1);
  return { files: files.slice(0, limit).map(f => f.fsPath), truncated: files.length > limit };
}

export async function scanWorkspace(workspace: vscode.WorkspaceFolder): Promise<ComponentGraph> {
  const { files, truncated } = await findSources(workspace);
  return analyzeProject(workspace.uri.fsPath, files, truncated);
}
