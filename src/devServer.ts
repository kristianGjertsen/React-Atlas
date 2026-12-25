import * as vscode from 'vscode';
import * as path from 'node:path';
import { readlink } from 'node:fs/promises';
import { discoveredServer } from './previewTarget';
import { execFile } from 'node:child_process';
import { CONFIG_NAMES, SCAN_GLOB, configAbove, configIn, packageManagerFor, projectAt, usesPnp, viteServersIn, type ProcessInfo, type ViteProject } from './viteProject';
import { SCAN_EXCLUDE } from './scan';

/** What Live Preview shows when no dev server with the plugin is running, with an optional button. */
export interface DevServerStatus {
  message: string;
  action?: { label: string; title: string; kind: 'dev'; config: string };
}
export interface DevServers {
  status(file: string | undefined): Promise<DevServerStatus>;
  act(kind: unknown, config: unknown): Promise<void>;
  /** Called when a dev server React Atlas started answers with Live Preview. */
  onReady(listener: () => void): void;
}

const folderOf = (file: string) => vscode.workspace.getWorkspaceFolder(vscode.Uri.file(file));

function run(command: string, args: string[]): Promise<string> {
  return new Promise(resolve => execFile(command, args, { maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout) => resolve(error ? '' : stdout)));
}

/** Running processes with their command lines, and where the OS can tell, their working folders. */
async function processes(): Promise<ProcessInfo[]> {
  if (process.platform === 'win32') {
    const out = await run('powershell.exe', ['-NoProfile', '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name='node.exe' or Name='bun.exe'\" | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }"]);
    return out.split(/\r?\n/).map(line => /^(\d+) (.*)$/.exec(line.trim())).filter(m => !!m).map(m => ({ pid: Number(m![1]), command: m![2] }));
  }
  const out = await run('ps', ['-axo', 'pid=,command=']);
  const listed = out.split('\n').map(line => /^\s*(\d+)\s+(.*)$/.exec(line)).filter(m => !!m).map(m => ({ pid: Number(m![1]), command: m![2] } as ProcessInfo));
  // Only Vite processes need a working folder, which tells servers run from a monorepo's shared node_modules apart.
  const candidates = listed.filter(p => /[\\/]node_modules[\\/]/.test(p.command) && /vite/.test(p.command));
  for (const candidate of candidates) {
    if (process.platform === 'linux') candidate.cwd = await readlink(`/proc/${candidate.pid}/cwd`).catch(() => undefined);
    else candidate.cwd = (await run('lsof', ['-a', '-p', String(candidate.pid), '-d', 'cwd', '-Fn'])).split('\n').find(line => line.startsWith('n'))?.slice(1);
  }
  return listed;
}

/** The plugin's discovery file exists while a dev server with Live Preview runs for the project. */
const running = async (project: ViteProject) => !!await discoveredServer(project.root);
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function stop(pids: number[]) {
  for (const pid of pids) { try { process.kill(pid, 'SIGTERM'); } catch {} }
  // Wait until the port is free, so the new server gets the same address.
  for (let waited = 0; waited < 5000 && pids.some(alive); waited += 100) await new Promise(resolve => setTimeout(resolve, 100));
}

export function registerDevServers(context: vscode.ExtensionContext): DevServers {
  /** Terminals React Atlas started a dev server in, per project config file. */
  const terminals = new Map<string, vscode.Terminal>();
  const readyListeners: (() => void)[] = [];
  let disposed = false;
  const launcher = vscode.Uri.joinPath(context.extensionUri, 'dist', 'runtime', 'start-dev.mjs').fsPath;

  function projectFor(config: string) {
    const folder = folderOf(config);
    return folder ? projectAt(config, folder.uri.fsPath) : undefined;
  }
  const managerFor = (project: ViteProject) => packageManagerFor(project.packageDir, folderOf(project.config)?.uri.fsPath ?? project.packageDir);
  const quote = (value: string) => process.platform === 'win32' ? `"${value}"` : `'${value.replace(/'/g, `'\\''`)}'`;

  async function start(project: ViteProject) {
    if (!vscode.workspace.isTrusted) { void vscode.window.showWarningMessage('Trust this workspace before React Atlas starts its dev server.'); return; }
    const existing = terminals.get(project.config);
    if (await running(project)) {
      existing?.show(true);
      void vscode.window.showInformationMessage(`The dev server for ${project.name} already runs with Live Preview.`);
      return;
    }
    // A terminal of ours without a running server: the server is still starting, stopped or failed. Start over.
    existing?.dispose();

    // A dev server of this project that runs without the plugin, for example from npm run dev.
    const others = viteServersIn(await processes(), [project.root, project.packageDir]);
    if (others.length) {
      const choice = await vscode.window.showInformationMessage(
        `A dev server for ${project.name} is already running without Live Preview. Stop it and start it again with Live Preview?`,
        { detail: others.map(p => `Process ${p.pid}: ${p.command}`).join('\n') },
        'Stop and Restart', 'Keep Both');
      if (!choice) return;
      if (choice === 'Stop and Restart') await stop(others.map(p => p.pid));
    }

    const terminal = vscode.window.createTerminal({ name: `React Atlas: ${project.name}`, cwd: project.root, iconPath: new vscode.ThemeIcon('eye') });
    terminals.set(project.config, terminal);
    terminal.show(true);
    // A project whose vite.config already adds the plugin runs its own dev script. Others get their Vite with the
    // plugin added, through the shell so the project's usual Node version (nvm, Volta, PATH) is used.
    const pnp = usesPnp(project.packageDir);
    if (project.inConfig) terminal.sendText(project.devScript ? `${managerFor(project)} run dev` : pnp ? 'yarn vite' : 'npx vite');
    else terminal.sendText(`${pnp ? 'yarn node' : 'node'} ${quote(launcher)} ${quote(project.root)}`);
    void waitUntilReady(project, terminal);
  }

  /** The terminal stays in view while the server starts. If it fails or is closed, nothing takes its place. */
  async function waitUntilReady(project: ViteProject, terminal: vscode.Terminal) {
    for (let waited = 0; waited < 120_000; waited += 500) {
      await new Promise(resolve => setTimeout(resolve, 500));
      if (disposed || terminals.get(project.config) !== terminal) return;
      if (await running(project)) { readyListeners.forEach(listener => listener()); return; }
    }
  }

  async function pick(): Promise<ViteProject | undefined> {
    const file = vscode.window.activeTextEditor?.document.uri.fsPath;
    const folder = file ? folderOf(file) : undefined;
    const nearest = file && folder ? configAbove(file, folder.uri.fsPath) : undefined;
    const fromEditor = nearest ? projectFor(nearest) : undefined;
    if (fromEditor) return fromEditor;
    const projects: ViteProject[] = [];
    for (const workspaceFolder of vscode.workspace.workspaceFolders ?? []) {
      const find = (glob: string, limit: number) => vscode.workspace.findFiles(new vscode.RelativePattern(workspaceFolder, glob), SCAN_EXCLUDE, limit);
      const configs = (await find(SCAN_GLOB, 20)).map(uri => uri.fsPath);
      // Projects without a vite.config.
      for (const uri of await find('**/package.json', 200)) if (configIn(path.dirname(uri.fsPath)) === uri.fsPath) configs.push(uri.fsPath);
      for (const config of configs) {
        const project = projectAt(config, workspaceFolder.uri.fsPath);
        if (project?.react) projects.push(project);
      }
    }
    if (projects.length <= 1) return projects[0];
    const picked = await vscode.window.showQuickPick(projects.map(project => ({ label: project.name, description: vscode.workspace.asRelativePath(project.config), project })),
      { placeHolder: 'Start the dev server for which project?' });
    return picked?.project;
  }

  context.subscriptions.push(
    { dispose() { disposed = true; } },
    vscode.window.onDidCloseTerminal(closed => { for (const [config, terminal] of terminals) if (terminal === closed) terminals.delete(config); }),
    vscode.commands.registerCommand('reactAtlas.startDevServer', async () => {
      const project = await pick();
      if (!project) { void vscode.window.showInformationMessage('Live Preview works with Vite projects, and React Atlas found none with React in this workspace.'); return; }
      await start(project);
    }),
  );

  return {
    onReady(listener) { readyListeners.push(listener); },
    async status(file) {
      const folder = file ? folderOf(file) : undefined;
      const config = file && folder ? configAbove(file, folder.uri.fsPath) : undefined;
      const project = config ? projectFor(config) : undefined;
      if (!project) return { message: 'Live Preview works with Vite projects. No Vite project was found for this file.' };
      if (terminals.has(project.config)) return {
        message: `Waiting for the dev server for ${project.name} in the terminal "React Atlas: ${project.name}". If it stopped, start it again.`,
        action: { label: 'Start Again', title: 'Close that terminal and start the dev server again', kind: 'dev', config: project.config },
      };
      return {
        message: project.inConfig
          ? `Start the dev server for ${project.name}. Live Preview connects automatically.`
          : `Start the dev server for ${project.name} from React Atlas to use Live Preview. It is your usual Vite dev server with Live Preview added. No files in the project change.`,
        action: { label: 'Start Dev Server', title: 'Start the dev server in a terminal, with Live Preview', kind: 'dev', config: project.config },
      };
    },
    async act(kind, config) {
      // The webview only names a config; it must still belong to a Vite project in this workspace.
      if (kind !== 'dev' || typeof config !== 'string' || ![...CONFIG_NAMES, 'package.json'].includes(path.basename(config))) return;
      const project = projectFor(config);
      if (project) await start(project);
    },
  };
}
