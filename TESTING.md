# Validation

Current navigation redesign:

- `npm run typecheck`: passed.
- `npm run build`: passed.
- `npm test`: 29 tests passed, including Component Files ordering (flow order, manual order, drag-and-drop, persistence, renames, files.exclude, unchanged filesystem), plus earlier tests, covering analyzer behavior, runtime inspection, bridge reload, page candidates, collapse/expand, repeated references, recursive references, tree limits, local preview URL validation, explicit source navigation in the active editor group, VS Code host-frame messages, Option/Shift inspection, and the inspection toggle.

Desktop acceptance checks:

1. Reload Extension Development Host and open Component Explorer.
2. Choose a page or entry component; search for a component outside the initial list.
3. Expand and collapse branches. Repeated references under one parent should have one node with a count.
4. Click a node: the detail panel changes and no editor opens. Verify keyboard access to selection and branch buttons.
5. Click **Open source**: the definition opens in the same editor group. Return to the map tab.
6. Add a dedicated local component-preview URL. Verify it appears only after **Save & show** or **Show preview**, and disappears when hidden or another component is selected.
7. Check narrow-window layout and light/dark VS Code themes.
8. Check standalone Option/Alt and Option/Alt+Shift inspection on a localhost app using the runtime plugin.

The automated checks do not replace visual desktop verification or an actual browser-to-VS Code URL handoff check. The old full-page iframe smoke test and `docs/preview.png` describe the previous UI and are not evidence for this redesign.

Portfolio source analysis was also checked directly: 33 files, 25 components, 32 connections, approximately 0.8 seconds. Desktop delivery of the graph still needs verification in Extension Development Host.

Live Preview validation:

- Component selection by active file and cursor, including multiple definitions and wrappers.
- Local server discovery validation, real port registration and cleanup.
- Runtime preview bounds, layout updates, missing components and disabled inspection inside preview.
- Started a real Vite demo server, read its discovery record, fetched its HTML and preview-capable bridge, then closed the server.
- Actual VS Code preview cropping, focus-following and HMR visuals still require desktop verification.

Component Files validation:

- Flow order for the demo and Portfolio: `index.html → main → App → pages/components in JSX order`, about 0.6 s for Portfolio.
- Mocked VS Code API integration test: tree children, Flow → Manual on drag, file above folder, cross-folder drops refused, Alt+↓, persistence across restart, rename keeps slot, filesystem unchanged.
- Visual checks in Extension Development Host still needed: the view in the Explorer sidebar, drag feedback, light/dark themes, auto-reveal.

Isolated preview validation (headless Chrome against real Vite servers):

- Demo: Action, Hero, ProjectCard, Projects, Header, Footer and App render in isolation; Action uses its real `label` from Hero.
- Portfolio: ProjectBigCard (modal), ProjectSmallCard, Button, HoldButton, ContactForm, Cv, Layout, IntroanimationPage and Header render; MetaUpdater reports that it rendered nothing visible.
