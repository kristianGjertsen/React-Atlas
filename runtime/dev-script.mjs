// Reads the Vite command in a package.json `dev` script, so the launcher can start Vite with the same options.
// The script itself is never run.
import path from 'node:path';

const assignment = /^([A-Za-z_][A-Za-z0-9_]*)=([^]*)$/;
/** Commands that only run the command after them. */
const runners = new Set(['env', 'cross-env', 'cross-env-shell', 'npx', 'bunx', 'pnpx', 'npm', 'pnpm', 'yarn', 'bun', 'exec', 'dlx', 'x']);

/** The commands of a script, each as its words. Quotes, escapes and $NAME are handled as a shell does. */
function commands(script, env) {
  const list = [[]];
  let word;
  let quote = '';
  const end = () => { if (word !== undefined) list.at(-1).push(word); word = undefined; };
  for (let i = 0; i < script.length; i++) {
    const char = script[i];
    const next = script[i + 1];
    const variable = char === '$' && quote !== "'" && /^\$(?:(\w+)|\{(\w+)\})/.exec(script.slice(i));
    if (variable) { word = (word ?? '') + (env[variable[1] ?? variable[2]] ?? ''); i += variable[0].length - 1; }
    else if (char === '\\' && quote !== "'" && next && /["'\\$\s]/.test(next)) { word = (word ?? '') + next; i++; }
    else if (quote) { if (char === quote) quote = ''; else word += char; }
    else if (char === '"' || char === "'") { quote = char; word ??= ''; }
    else if (/\s/.test(char)) end();
    else if (/[;|&]/.test(char) && !word?.endsWith('>')) { end(); if (list.at(-1).length) list.push([]); }
    else word = (word ?? '') + char;
  }
  end();
  return list;
}

const camel = name => name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
const short = { c: 'config', l: 'logLevel', m: 'mode', d: 'debug', f: 'filter' };
const withValue = new Set(['config', 'base', 'logLevel', 'mode', 'configLoader', 'port', 'filter']);
const optionalValue = new Set(['host', 'open', 'debug']);
const used = new Set(['config', 'base', 'logLevel', 'mode', 'configLoader', 'port', 'host', 'open', 'clearScreen', 'cors', 'strictPort', 'force']);

/** The options of a Vite command, read the way Vite's own command line reads them. */
function viteOptions(args) {
  const options = {};
  const ignored = [];
  let root;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (/^\d*[<>]/.test(arg)) break;
    if (arg === '--') continue;
    const flag = /^(?:--([^=]+)|-([a-z]))(?:=([^]*))?$/i.exec(arg);
    if (!flag) { if (arg.startsWith('-')) ignored.push(arg); else root ??= arg; continue; }
    let name = flag[1] ? camel(flag[1]) : short[flag[2]] ?? flag[2];
    let value = flag[3];
    const next = args[i + 1];
    const free = next !== undefined && !next.startsWith('-');
    if (value === undefined) {
      if (flag[1]?.startsWith('no-')) { name = camel(flag[1].slice(3)); value = false; }
      else if (free && (withValue.has(name) || optionalValue.has(name) || /^(true|false)$/.test(next))) { value = next; i++; }
      else value = true;
    }
    if (!optionalValue.has(name) && !withValue.has(name)) value = value === 'false' ? false : value === 'true' ? true : value;
    if (name === 'port') value = /^\d+$/.test(value) ? Number(value) : undefined;
    if (!used.has(name) || value === undefined || (withValue.has(name) && value === true)) ignored.push(arg);
    else options[name] = value;
  }
  return { root, options, ignored };
}

/** The first command in `script` that starts Vite's dev server, with the variables set for it. */
export function viteCommand(script, processEnv = process.env) {
  const exported = {};
  for (const words of commands(script, processEnv)) {
    if (words[0] === 'export' || words[0] === 'set') {
      for (const word of words.slice(1)) { const set = assignment.exec(word); if (set) exported[set[1]] = set[2]; }
      continue;
    }
    const env = { ...exported };
    let at = 0;
    for (let runner = false; at < words.length; at++) {
      const set = assignment.exec(words[at]);
      if (set) env[set[1]] = set[2];
      else if (runners.has(words[at])) runner = true;
      else if (!runner || !words[at].startsWith('-')) break;
    }
    if (!/^vite(?:\.js|\.cmd)?$/.test(words[at]?.split(/[\\/]/).at(-1) ?? '')) continue;
    let args = words.slice(at + 1);
    if (/^(build|preview|optimize)$/.test(args[0])) continue;
    if (/^(dev|serve)$/.test(args[0])) args = args.slice(1);
    return { env, ...viteOptions(args) };
  }
  return undefined;
}

/**
 * What the `dev` script in `packageDir` adds to a dev server for `root`: variables, and config for createServer.
 * Undefined when the script does not start Vite for that folder.
 */
export function devScriptConfig(script, packageDir, root, processEnv = process.env) {
  const command = viteCommand(script, processEnv);
  if (!command) return undefined;
  const { config, base, logLevel, mode, configLoader, clearScreen, force, ...server } = command.options;
  const configFile = config === undefined || config === false ? config : path.resolve(packageDir, config);
  if (path.resolve(packageDir, command.root ?? '.') !== root && !(configFile && path.dirname(configFile) === root)) return undefined;
  const inline = { base, logLevel, mode, configLoader, clearScreen, configFile, server, optimizeDeps: force === undefined ? undefined : { force } };
  return { env: command.env, ignored: command.ignored, config: Object.fromEntries(Object.entries(inline).filter(([, value]) => value !== undefined)) };
}
