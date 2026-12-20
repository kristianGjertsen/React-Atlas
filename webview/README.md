# Webview

- `main.tsx`: starter React og laster CSS.
- `App.tsx`: setter sammen komponenttreet til venstre og grafen til høyre, med en kant du kan dra for å endre bredden og skjule sidepanelet.
- `components/ComponentList.tsx`: kompakt navigasjonstre. Bare `App` er åpent første gang, åpne grener huskes, og komponenter som ingen bruker, ligger i seksjonen **Unreferenced**. Tilstanden lagres med `patchState` i `lib/vscode.ts`.
- `components/ComponentList.tsx`: hele appen som tre i VS Code-stil, med søk som beholder stien til treffene, tastaturnavigasjon og radhandlinger.
- `components/GraphPane.tsx` og `MapNode.tsx`: kompakt venstre-til-høyre-graf med arkitektur-Overview, Focus med valgt komponent som rot, delt utvidelsestilstand, stabil visning (layouten forankres i noden du klikket på, så kameraet aldri flyttes), minikart, brødsmulesti, semantisk zoom og hover-kort.
- `components/KindIcon.tsx`: ikon per komponenttype.
- `components/icons.tsx`: små SVG-ikoner.
- `hooks/useExplorer.ts`: skanning, valg og meldinger fra VS Code. Klikk velger og folder ut. Kildekode åpnes bare med dobbeltklikk, Enter eller radikonet.
- `lib/tree.ts`: trerader for hele appen (med søk) og graflayout uten overlapp (`layoutGraph`) og arkitekturutgangspunktet for Overview (`architectureExpansion`).
- `lib/classify.ts`: rot, side, layout, wrapper og utility ut fra ruter, relasjoner og kildesignaler, samt delte komponenter.
- `lib/vscode.ts`: oppretter VS Code API én gang.
- `styles/`: tema, layout, tre og graf.

Kjør `npm run watch` fra prosjektroten for automatisk bygging. Bruk **Developer: Reload Window** i testvinduet for å laste webview-endringene.
