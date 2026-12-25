import * as path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';

/** Finds vite.config files in a workspace folder. */
export const SCAN_GLOB = '**/vite.config.{ts,mts,js,mjs,cts,cjs}';
export const CONFIG_NAMES = ['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs', 'vite.config.cts', 'vite.config.cjs'];

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';

export interface ViteProject {
  /** The vite.config file, or package.json in a project without one. */
  config: string;
  /** The folder of that file, where the plugin's discovery file is written. */
  root: string;
  /** The nearest folder with a package.json, where the dev server runs. */
  packageDir: string;
  name: string;
  react: boolean;
  /** vite.config already adds the plugin itself, as this repository's demo does. */
  inConfig: boolean;
  /** package.json has a `dev` script. */
  devScript: boolean;
}

/** Anything named React Atlas in vite.config: a copied runtime folder, or this repository's demo. */
export const usesPlugin = (source: string) => /react-?atlas/i.test(source);

const inside = (dir: string, stop: string) => dir === stop || dir.startsWith(stop + path.sep);

function readJson(file: string): Record<string, unknown> | undefined {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; }
}
const dependencies = (pkg: Record<string, unknown>) => ({
  ...(pkg.dependencies as object), ...(pkg.devDependencies as object), ...(pkg.peerDependencies as object),
}) as Record<string, string>;

/** Vite needs no config file: a folder with index.html whose package.json uses Vite is a project too. */
function usesVite(dir: string) {
  if (!existsSync(path.join(dir, 'index.html'))) return false;
  const pkg = readJson(path.join(dir, 'package.json'));
  if (!pkg) return false;
  const dev = (pkg.scripts as Record<string, unknown> | undefined)?.dev;
  return 'vite' in dependencies(pkg) || (typeof dev === 'string' && /\bvite\b/.test(dev));
}

/** The file that marks `dir` as a Vite project: its vite.config, or package.json when there is none. */
export function configIn(dir: string): string | undefined {
  const name = CONFIG_NAMES.find(name => existsSync(path.join(dir, name))) ?? (usesVite(dir) ? 'package.json' : undefined);
  return name && path.join(dir, name);
}

/** Yarn Plug'n'Play: there is no node_modules, and packages are found only by a Node that Yarn starts. */
export function usesPnp(dir: string): boolean {
  if (existsSync(path.join(dir, '.pnp.cjs'))) return true;
  const parent = path.dirname(dir);
  return parent !== dir && usesPnp(parent);
}

/** The Vite project a file from `configIn` belongs to, looking for package.json no higher than `stop`. */
export function projectAt(config: string, stop: string): ViteProject | undefined {
  const configless = path.basename(config) === 'package.json';
  if (configless && configIn(path.dirname(config)) !== config) return undefined;
  let source: string;
  try { source = readFileSync(config, 'utf8'); } catch { return undefined; }
  const root = path.dirname(config);
  let packageDir = root;
  while (!existsSync(path.join(packageDir, 'package.json'))) {
    const parent = path.dirname(packageDir);
    if (packageDir === stop || parent === packageDir || !inside(parent, stop)) return undefined;
    packageDir = parent;
  }
  const pkg = readJson(path.join(packageDir, 'package.json')) ?? {};
  const deps = dependencies(pkg);
  return {
    config, root, packageDir,
    name: typeof pkg.name === 'string' && pkg.name ? pkg.name : path.basename(packageDir),
    react: 'react' in deps || '@vitejs/plugin-react' in deps || '@vitejs/plugin-react-swc' in deps,
    inConfig: !configless && usesPlugin(source),
    devScript: typeof (pkg.scripts as Record<string, unknown> | undefined)?.dev === 'string',
  };
}

/** The vite.config, or package.json of a project without one, nearest above `file`, no higher than `stop`. */
export function configAbove(file: string, stop: string): string | undefined {
  let dir = path.dirname(file);
  while (inside(dir, stop)) {
    const config = configIn(dir);
    if (config) return config;
    if (dir === stop) break;
    dir = path.dirname(dir);
  }
  return undefined;
}

/** The package manager the project already uses: `packageManager` in package.json, then the lockfile. */
export function packageManagerFor(packageDir: string, stop: string): PackageManager {
  let dir = packageDir;
  while (inside(dir, stop)) {
    const declared = readJson(path.join(dir, 'package.json'))?.packageManager;
    if (typeof declared === 'string') {
      const name = declared.split('@')[0];
      if (name === 'pnpm' || name === 'yarn' || name === 'bun' || name === 'npm') return name;
    }
    if (existsSync(path.join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
    if (existsSync(path.join(dir, 'yarn.lock'))) return 'yarn';
    if (existsSync(path.join(dir, 'bun.lockb')) || existsSync(path.join(dir, 'bun.lock'))) return 'bun';
    if (existsSync(path.join(dir, 'package-lock.json'))) return 'npm';
    if (dir === stop) break;
    dir = path.dirname(dir);
  }
  return 'npm';
}

export interface ProcessInfo { pid: number; command: string; cwd?: string }

/** A Vite CLI process: `node …/node_modules/.bin/vite` or `…/node_modules/vite/bin/vite.js`, as npm, pnpm, yarn and bun run it. */
const viteCli = /[\\/]node_modules[\\/](?:\.bin[\\/]vite|vite[\\/]bin[\\/]vite\.js)(?=["'\s]|$)/;

/**
 * The Vite dev servers among running processes that belong to a project: run from one of its folders, or
 * with the Vite of its own node_modules. React Atlas's own launcher is not a Vite CLI process.
 */
export function viteServersIn(processes: readonly ProcessInfo[], dirs: readonly string[]): ProcessInfo[] {
  return processes.filter(process => viteCli.test(process.command)
    && dirs.some(dir => process.cwd === dir || process.command.includes(dir + path.sep + 'node_modules' + path.sep)));
}
