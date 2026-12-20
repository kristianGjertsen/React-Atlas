# Changelog

All notable changes to React Atlas are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-20

First release.

### Added

- **Component Graph:** a map of how the components in your project render each other, with a tree, Overview and Focus, a minimap and semantic zoom.
- **Component roles:** recognizes the app root, pages, layouts, wrappers and utilities from routes, relationships and source code.
- **Component Files:** a file explorer sorted by component flow, with manual ordering by drag and drop. Component and layout files get their own icons.
- **Reveal in React Atlas:** jumps from a file in the Explorer, Component Files or an editor tab to its component in the graph.
- **CodeLens above components:** shows usages and pages, with shortcuts to the graph and Live Preview.
- **Live Preview:** renders a single component on its own in the panel, an editor tab or a separate window, through Vite.
- **Start Dev Server:** starts the project's own Vite dev server with Live Preview added, without changing any files. Offers to stop a dev server that is already running.
