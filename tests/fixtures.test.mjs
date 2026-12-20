import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fixtureFor, forgetSources } from '../runtime/fixtures.mjs';

test('date props get real dates, so formatting them does not throw "Invalid time value"', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'component-fixtures-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'src'));
  writeFileSync(path.join(root, 'src/Invoice.tsx'), `
    type Props = { title: string; dueDate: string; createdAt: string; fakturadato: string; startTime: string; issuedOn: string;
      paidAt: Date; month: string; update: string; amount: number; timestamp: number; to: string;
      timeZone: string; time_zone: string; locale: string; currency: string; currencyCode: string; countryCode: string; language: string };
    export function Invoice(props: Props) { return <p>{props.title}</p>; }`);
  const { props } = fixtureFor(root, 'src/Invoice.tsx', 'Invoice');
  for (const key of ['dueDate', 'createdAt', 'fakturadato', 'startTime', 'issuedOn', 'month']) {
    assert.ok(!Number.isNaN(new Date(props[key]).getTime()), `${key} = ${props[key]}`);
  }
  assert.deepEqual(props.paidAt, { __ra_date: '2025-03-14T10:30:00.000Z' }, 'Date becomes a marker the preview turns into a Date');
  assert.ok(!Number.isNaN(new Date(props.timestamp).getTime()));
  assert.equal(props.title, 'Example title');
  assert.equal(props.update, 'Example update', 'words that only end in "date" are not dates');
  assert.equal(props.to, 'Example to', 'router targets stay text');
  assert.equal(props.amount, 3);
  // Intl validates these and throws RangeError on sample text.
  for (const key of ['timeZone', 'time_zone']) assert.doesNotThrow(() => new Intl.DateTimeFormat('en', { timeZone: props[key] }), key);
  assert.doesNotThrow(() => new Intl.DateTimeFormat(props.locale));
  for (const key of ['currency', 'currencyCode']) assert.doesNotThrow(() => new Intl.NumberFormat('en', { style: 'currency', currency: props[key] }), key);
  assert.equal(props.countryCode, 'NO');
  assert.equal(props.language, 'TypeScript', 'language keeps its existing sample');
});

test('component props: the real component from usage or type, otherwise a placeholder', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'component-refs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file, text) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text); };
  write('node_modules/icon-pkg/package.json', JSON.stringify({ name: 'icon-pkg', types: 'index.d.ts' }));
  write('node_modules/icon-pkg/index.d.ts', 'export declare const User: { readonly $$typeof: symbol; displayName?: string };\nexport declare const Star: typeof User;');
  write('src/AnimatedIconButton.tsx', `
    import type { User } from "icon-pkg";
    type Glyph = typeof Local;
    function Local() { return <i />; }
    type Exotic = { readonly $$typeof: symbol };
    type Props = { icon: typeof User; glyph: Glyph; badge: Exotic; renderRow: () => Element; onPress: () => void; label: string };
    export function AnimatedIconButton(props: Props) { return <button>{props.label}</button>; }`);
  // Layer 2 and 3: from the type alone.
  let { props, components } = fixtureFor(root, 'src/AnimatedIconButton.tsx', 'AnimatedIconButton');
  assert.deepEqual(props.icon, { __ra_component: 'icon-pkg#User' });
  assert.deepEqual(props.glyph, { __ra_component: 'src/AnimatedIconButton.tsx#Local' }, 'a typeof through a type alias, defined in the same file');
  assert.deepEqual(props.badge, { __ra_component: 'placeholder' });
  assert.deepEqual(props.renderRow, { __ra_component: 'placeholder:function' });
  assert.deepEqual(props.onPress, { __ra_callback: true }, 'event handlers stay callbacks');
  assert.deepEqual(components.map(c => c.id).sort(), ['icon-pkg#User', 'src/AnimatedIconButton.tsx#Local']);
  assert.equal(components.find(c => c.id === 'icon-pkg#User').bare, 'icon-pkg');
  assert.equal(components.find(c => c.id.endsWith('#Local')).expose, 'Local');

  // Layer 1: the first real usage wins, with the import that file uses.
  write('src/icons/index.tsx', 'export function Bell() { return <svg />; }');
  write('src/Toolbar.tsx', `
    import { Star as Favorite } from "icon-pkg";
    import * as Icons from "./icons";
    import { AnimatedIconButton } from "./AnimatedIconButton";
    export function Toolbar() { return <AnimatedIconButton icon={Favorite} badge={Icons.Bell} label="Save" />; }`);
  forgetSources(root); // what the Vite watcher's add event does
  ({ props, components } = fixtureFor(root, 'src/AnimatedIconButton.tsx', 'AnimatedIconButton'));
  assert.deepEqual(props.icon, { __ra_component: 'icon-pkg#Star' }, 'renamed named import');
  assert.deepEqual(props.badge, { __ra_component: 'src/icons/index.tsx#Bell' }, 'namespace import of a project file');
  assert.equal(props.label, 'Save');
  const bell = components.find(c => c.id === 'src/icons/index.tsx#Bell');
  assert.equal(bell.file, realpathSync(path.join(root, 'src/icons/index.tsx')));
  assert.equal(bell.exportName, 'Bell');
  assert.equal(components.some(c => c.id === 'icon-pkg#User'), false, 'references no prop uses any more are not imported');
});

test('variants: finite literal props in the project, values from usages, and defaults; not HTML attributes', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'component-variants-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file, text) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text); };
  write('node_modules/ui-types/package.json', JSON.stringify({ name: 'ui-types', types: 'index.d.ts' }));
  write('node_modules/ui-types/index.d.ts', "export interface ButtonAttributes { type?: 'button' | 'submit' | 'reset'; }");
  write('src/Button.tsx', `import type { ButtonAttributes } from 'ui-types';
    type Props = ButtonAttributes & { align?: 'start' | 'end'; variant?: 'primary' | 'secondary' | 'ghost'; size?: 'sm' | 'md'; label: string; step?: 1 | 2 | 3; mixed?: 'a' | number };
    export function Button({ variant = 'primary', size, label }: Props) { return <button>{label}</button>; }`);
  write('src/Tag.jsx', 'export function Tag({ tone, children }) { return <span className={tone}>{children}</span>; }');
  write('src/App.jsx', `import { Tag } from './Tag'; import { Button } from './Button';
    export function App() { return <><Tag tone="info">A</Tag><Tag tone="danger">B</Tag><Tag tone={'info'}>C</Tag><Tag label="x" />
      <Button label="a" type="submit" /><Button label="b" type="button" /></>; }`);
  const button = fixtureFor(root, 'src/Button.tsx', 'Button').variants;
  assert.deepEqual(button.map(axis => axis.prop), ['variant', 'size', 'align', 'step'], 'well-known names first; HTML type from node_modules is not a variant');
  assert.deepEqual(button[0], { prop: 'variant', values: ['primary', 'secondary', 'ghost'], from: 'type', default: 'primary' });
  assert.deepEqual(button[3].values, [1, 2, 3]);
  // Untyped JavaScript: the values the app passes.
  assert.deepEqual(fixtureFor(root, 'src/Tag.jsx', 'Tag').variants, [{ prop: 'tone', values: ['info', 'danger'], from: 'usage' }]);
  assert.deepEqual(fixtureFor(root, 'src/App.jsx', 'App').variants, []);
});

test('fixtures computed again after a save see the change, with cached programs and sources', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'component-refixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'src/Badge.tsx');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, "export function Badge({ tone }: { tone: 'info' | 'danger' }) { return <span>{tone}</span>; }");
  assert.deepEqual(fixtureFor(root, 'src/Badge.tsx', 'Badge').variants[0].values, ['info', 'danger']);
  writeFileSync(file, "export function Badge({ tone }: { tone: 'info' | 'danger' | 'success' }) { return <span>{tone}</span>; }");
  utimesSync(file, new Date(), new Date(Date.now() + 5000));
  assert.deepEqual(fixtureFor(root, 'src/Badge.tsx', 'Badge').variants[0].values, ['info', 'danger', 'success']);
});
