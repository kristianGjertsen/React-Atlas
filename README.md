# React Atlas

See how your React app is put together. React Atlas maps your pages and components, sorts your files in the order the app renders them, and previews any component on its own, right inside VS Code.

## Features

### Component Graph

Run **React Atlas: Open Component Graph** from the Command Palette, or click the graph icon in the editor title bar.

- A tree of your whole app on the left and a graph on the right, both starting at `App`.
- **Overview** shows the architecture: the root and the branches that lead to your pages. **Focus** makes any component the root.
- Hover a node for its actions: **Open source**, **Live Preview** and **Focus**. Select it to see its role and where it is used in the toolbar.
- Search, a minimap and semantic zoom make large apps easy to get around.
- Components no one renders are collected under **Unreferenced**.
- Right-click a file in the Explorer or an editor tab and choose **Reveal in React Atlas** to jump to its component.

React Atlas recognizes each component's role from your routes and source code:

| Type | Recognized by |
|---|---|
| **App root** | The first root that renders other components |
| **Page** | A route element (`<Route element={…}>`, `{ path, element }`), a Next.js file route, or a `…Page` in a pages folder |
| **Layout** | Renders `children` or `<Outlet>` and wraps several pages, or has a layout name (`…Layout`, `…Shell`) |
| **Wrapper** | Only wraps its children, such as providers and boundaries |
| **Utility** | Renders no elements, such as `ScrollToTop` |

A component rendered by two or more different parents is marked as **shared**.

### Component Files

Click the **React Atlas** icon in the Activity Bar to open **Component Files**, which shows your files in the order the app renders them. It starts at `index.html` and the entry module, then follows the components each file renders.

- Component files and layout files get their own icons, so they stand out from pages and other files.
- Switch to **Manual** order in the section's title bar and drag files and folders where you want them. **Alt+↑/↓** moves the selected item. Your order is saved per workspace. Reordering never moves or renames files.
- Right-click a file and choose **Delete**, or press **Cmd+Backspace** (Delete on Windows and Linux), to move it to the trash.

### Usages in your code

Each component gets a line above its definition:

```
8 usages · 3 pages | Open in Graph | Live Preview
export function Button({ children }) {
```

Click **usages** to see the files that render the component and jump to each one. **Open in Graph** shows the component in the graph.

### Live Preview

Open a `.tsx` or `.jsx` file and click the **Live Preview** icon in the editor title bar. The component at your cursor renders on its own, with no need to find it in your running app.

- Props are filled in from how the component is used in your project, or with sample data that matches their TypeScript types. Edit them with **{ }** in the toolbar.
- If a prop has a fixed set of values, such as `variant: 'primary' | 'secondary'`, **Variants** shows them all side by side.
- **Smart Follow** keeps the preview on the component you are working inside. **Page** shows the whole page with your component outlined. **Locked** keeps the preview where it is.
- With Live Preview open, click a component in the graph to see it there. Page mode shows its page, and Locked keeps the preview where it is.
- Hold **Option** (Alt on Windows and Linux) and click in the preview to open a component's source. Add **Shift** to open the exact JSX line.
- See how it looks on other screens: **Panel** renders at the width of the panel, **Desktop** as on a 1280 px wide screen and **Mobile** as on a 390 px wide phone, so breakpoints and media queries apply. It only zooms out when the component does not fit: a full-width header shrinks to fit the panel, while a button stays at full size.
- Place the preview in the bottom panel, as an editor tab or in its own window, for example on a second screen.

#### Starting Live Preview

Live Preview works with projects that use [Vite](https://vite.dev). Everything else in React Atlas works without any setup.

Click **Start Dev Server** in the Live Preview panel, or run **React Atlas: Start Dev Server with Live Preview** from the Command Palette. React Atlas starts your project's own Vite dev server in a terminal, from your own `vite.config` if you have one, with Live Preview added. The terminal shows while the server starts, and Live Preview comes back when it is ready. Nothing in your project changes, so there is nothing to install, commit or push.

It is your usual dev server: open its localhost address in the browser as always. There you can also hold **Option** (Alt on Windows and Linux) to highlight a component and click to open it in VS Code.

If the project's dev server is already running, for example from `npm run dev`, React Atlas offers to stop it and start it again with Live Preview.

Options and environment variables for Vite in your `dev` script, such as `vite --port 3000` or `--mode staging`, are used too. The script itself is not run, so other commands in it, such as an API server, are not started. If Vite is started through another tool, such as `concurrently`, its options are not read: the terminal says so, and you can put them in `vite.config` instead.

Yarn Plug'n'Play works as well: React Atlas then starts the server through `yarn node`.

If your components need providers such as a theme, a query client or auth, create `react-atlas.preview.tsx` in the project root that exports a wrapper by default:

```tsx
export default function Wrapper({ children }: { children: React.ReactNode }) {
  return <ThemeProvider>{children}</ThemeProvider>;
}
```

Projects that use `react-router-dom` are wrapped in a `MemoryRouter` automatically.

## Settings

| Setting | Default | Description |
|---|---|---|
| `reactAtlas.livePreview.location` | `panel` | Where Live Preview opens: `panel`, `editor` or `window` |
| `reactAtlas.codeLens.enabled` | `true` | Show usages above each component |
| `reactAtlas.maxFiles` | `1500` | The most source files analyzed in one workspace |

## Privacy

React Atlas analyzes your code inside VS Code. It sends no telemetry and makes no network requests. Live Preview connects only to your own local dev server.

## Feedback

Found a bug or have an idea? [Open an issue](https://github.com/kristianGjertsen/React-Atlas/issues).

## License

[MIT](LICENSE)
