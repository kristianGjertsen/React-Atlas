# Contributing

## Run the extension locally

```bash
npm install
npm run build
```

Open the project in VS Code, choose **Run extension against demo** in Run and Debug and press F5. In the Extension Development Host, run **React Atlas: Open Component Graph** from the Command Palette.

To try it on another React project, choose **Run extension (choose any React project)** and open that project's folder in the test window.

The demo app in `demo/` uses the runtime plugin straight from `runtime/`, so changes to the plugin take effect when Vite restarts. Changes to `runtime/bridge.js` reload the page.

## Commands

```bash
npm run watch       # rebuild the extension and webview on changes
npm run typecheck
npm test
npm run demo        # localhost demo for Live Preview and runtime inspection
npm run demo:build  # production build without runtime instrumentation
npm run package     # build a VSIX to install
```

Webview changes need **Developer: Reload Window** in the test window after building.

## Project layout

```text
src/extension.ts     VS Code panel and source navigation
src/fileExplorer.ts  The Component Files view (tree view, drag and drop, saved order)
src/fileOrder.ts     Sorting logic: component flow, manual order, files.exclude
src/livePreview.ts   Isolated component preview that follows the editor
src/analyzer.ts      Static analysis of component definitions and JSX references
src/model.ts         Shared data model and messages
webview/             Component tree (left) and component graph (right)
runtime/             Vite plugin for Live Preview and inspection on localhost, and the dev server launcher
```


## How Live Preview reaches a project

`runtime/` holds the Vite plugin. The build bundles it into `dist/runtime/vite-plugin.mjs` with TypeScript included, next to the files it reads at run time and TypeScript's `lib.*.d.ts`. **Start Dev Server** runs `dist/runtime/start-dev.mjs`, which loads the project's own Vite and calls `createServer` with the plugin and the options of the project's `dev` script (`runtime/dev-script.mjs`) added, so no file in the project changes.
