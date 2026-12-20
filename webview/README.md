# Webview

- `main.tsx`: starts React and loads the CSS.
- `App.tsx`: puts together the component tree on the left and the graph on the right, with a draggable divider that resizes and hides the side panel.
- `components/ComponentList.tsx`: the compact navigation tree for the whole app in VS Code style, with search that keeps the path to each match, keyboard navigation and row actions. Only `App` is open the first time, open branches are remembered, and components no one uses are under **Unreferenced**. State is saved with `patchState` in `lib/vscode.ts`.
- `components/GraphPane.tsx` and `MapNode.tsx`: the compact left-to-right graph with the architecture Overview, Focus with the selected component as root, shared expansion state, a stable view (the layout is anchored to the node you clicked, so the camera never moves), minimap, breadcrumbs, semantic zoom and hover cards.
- `components/KindIcon.tsx`: one icon per component type.
- `components/icons.tsx`: small SVG icons.
- `hooks/useExplorer.ts`: scanning, selection and messages from VS Code. A click selects and expands. Source opens only on double-click, Enter or the row icon.
- `lib/tree.ts`: tree rows for the whole app (with search), the overlap-free graph layout (`layoutGraph`) and the starting point for Overview (`architectureExpansion`).
- `lib/classify.ts`: root, page, layout, wrapper and utility from routes, relationships and source signals, plus shared components.
- `lib/vscode.ts`: acquires the VS Code API once.
- `styles/`: theme, layout, tree and graph.

Run `npm run watch` from the project root to rebuild automatically. Use **Developer: Reload Window** in the test window to load webview changes.
