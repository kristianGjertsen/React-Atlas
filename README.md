# Component Explorer

En VS Code-extension for å navigere React-kildekode gjennom sider og komponenttrær.

- Venstremenyen er et kompakt navigasjonstre i samme stil som Explorer i VS Code: 22 px rader og 12 px innrykk per nivå. `App` ligger øverst og er det eneste som er åpent første gang. Sider har blått ikon, delte komponenter har en liten lilla prikk, og layouts og verktøy er dempet. Hvilke grener som er åpne, huskes mellom navigeringer og økter. **Åpne kilde** og **Live Preview** vises når du holder musen over en rad, uten at raden flytter seg. Komponenter som ingen bruker, ligger i en egen lukket seksjon nederst, **Unreferenced**. Søk filtrerer treet og beholder stien ned til hvert treff.
- Dra i kanten mellom sidepanelet og grafen for å endre bredden. Dobbeltklikk på kanten setter bredden tilbake. Drar du helt til venstre, eller trykker skjul-knappen, skjules sidepanelet. Knappen øverst til venstre i grafen viser det igjen.
- Grafen til høyre er et kompakt tre fra venstre mot høyre. Noder viser bare navnet. Fil, sti, hvor komponenten brukes og handlingene (**Open source**, **Live Preview**, **Focus**) vises når du holder musen over noden.
- **Overview** viser arkitekturen, ikke hele treet. Røttene og grenene som leder til sider er åpne, og enkle wrappere som providers åpnes også. Sider og vanlige komponenttrær starter lukket med antall barn, og alle grener kan åpnes manuelt. Trær med komponenter som ingen bruker, ligger lukket under appen. **Reset to Architecture View** går tilbake til dette utgangspunktet.
- **Focus** gjør valgt komponent til rot og viser de direkte barna. Dypere nivåer åpner du selv. Forfedrene nås via brødsmulestien: et klikk på en forelder gjør den til ny rot. Klikker du i sidepanelet mens du er i Focus, blir den komponenten roten.
- Hvilke grener som er åpne, deles mellom Overview og Focus og huskes mellom økter.
- **Reveal in Component Explorer** hopper rett til en fils komponent i kartet. Du finner den ved å høyreklikke en `.tsx`-, `.jsx`-, `.ts`- eller `.js`-fil i Explorer, i Component Files, der den også er et ikon på raden, eller på en editorfane. Kartet åpnes om nødvendig, grenen åpnes i både treet og grafen, og komponenten velges og vises. Har filen flere komponenter, velges den som heter som filen. Er komponenten brukt flere steder, vises den korteste stien fra `App`. Filer uten komponenter gir en melding.
- Visningen står stille når du åpner og lukker grener eller bytter modus: noden du klikket på, blir værende på samme sted, og zoom og posisjon beholdes. Grafen tilpasses bare første gang den åpnes, og da bare så langt navnene fortsatt er lesbare. Ellers starter den ved roten. ⛶ tilpasser alt når du ber om det.
- Minikartknappen viser og skjuler et minikart som du kan dra og zoome i. Sider er blå i minikartet. Valget huskes.
- Semantisk zoom forenkler detaljer når du zoomer ut: merker og knapper skjules, og vanlige komponenter dempes. Navnene står alltid inne i nodene, så de overlapper aldri. Zoomen åpner og lukker aldri grener.
- Valg synkroniseres begge veier. Velger du i sidepanelet, åpnes grenen i grafen og noden sentreres. Klikker du i grafen, åpnes raden i treet. Brødsmulestien over grafen kan klikkes. Andre forekomster av samme komponent får stiplet ramme, og stien til valget markeres.
- Grener med barn har et merke med antall barn. Klikk for å folde ut, så flyttes resten automatisk uten overlapp. Dobbeltklikk åpner kilden og gjenbruker fanen som sist ble åpnet derfra.
- Semantisk zoom: zoomer du ut, skjules merker og ikoner først, deretter navnene på vanlige komponenter. Sider og `App` forblir lesbare.

Typer, alle ut fra kildeanalyse og med vanlig komponent som utgangspunkt når det er usikkert:

| Type | Gjenkjennes ved |
|---|---|
| **App-rot** | Første rot som rendrer andre komponenter |
| **Side** (aksentfarge, halvfet) | Brukes som route-element (`<Route element={…}>`, `{ path, element }`), er en filrute i Next.js som ingen annen komponent rendrer, eller heter `…Page` og ligger i en sidemappe |
| **Layout** (dempet) | Rendrer `children` eller `<Outlet>` og er det ytterste elementet i minst to sider, eller har et layoutnavn (`…Layout`, `…Shell`) |
| **Wrapper** (dempet, stiplet) | Rendrer bare `children`, uten egne elementer (providers, boundaries) |
| **Utility** (dempet, kursiv) | Rendrer ingen elementer, for eksempel `ScrollToTop` eller `MetaUpdater` |

**Delt** (lilla ikon) betyr at komponenten rendres av minst to ulike foreldrekomponenter, målt på kildeidentitet. Hver forekomst blir likevel værende der den rendres. `×N` betyr derimot at den samme forelderen rendrer komponenten flere ganger.


## Test extensionen lokalt

```bash
npm install
npm run build
```

Åpne prosjektet i VS Code. Velg **Run extension against demo** i Run and Debug og trykk F5 (eventuelt Fn + F5). I Extension Development Host: kjør **Component Explorer: Open Map** fra kommandopaletten.

For et annet React-prosjekt, bruk **Run extension (choose any React project)** og åpne prosjektmappen i testvinduet. Det statiske kartet trenger ingen utviklingsserver eller runtime-plugin. Lagrede kildefiler utløser ny analyse.

Når du åpner kildekode, blir kartet liggende som en egen fane. Velg fanen eller kjør **Component Explorer: Open Map** igjen for å gå tilbake.

## Component Files: filutforsker sortert etter komponentflyt

Explorer-sidepanelet får en ekstra seksjon, **Component Files**. Den ser ut og oppfører seg som den vanlige filutforskeren: samme filikoner, git-farger, klikk for å åpne, flervalg, *Collapse All*, og den markerer filen i aktiv editor (følger `explorer.autoReveal`). `files.exclude` respekteres.

Å åpne en fil fra Component Files eller **Open source** i kartet gjenbruker fanen som sist ble åpnet derfra, så det ikke hoper seg opp faner. Faner med ulagrede endringer, festede faner og filer du allerede hadde åpne, blir stående.

To sorteringsmodi, byttes med knappen i seksjonens tittellinje. Aktiv modus står ved siden av tittelen.

- **Component Flow** (standard): filene sorteres i appens leserekkefølge. Rekkefølgen starter i `index.html`, går videre til entry-modulen (`src/main.tsx` osv.), og følger deretter komponentene hver fil rendrer i JSX-rekkefølge, dybde først, før øvrige imports (CSS, hooks, data). En mappe sorteres etter sin tidligste fil. Filer som ikke inngår i flyten, kommer etter, alfabetisk. Rekkefølgen oppdateres når du lagrer.
- **Manual**: dra og slipp filer og mapper for å endre rekkefølgen. Mapper står først som standard, men du kan plassere en fil over en mappe. Nye filer havner sist og nye mapper etter de andre mappene. Høyreklikk eller **Alt+↑/↓** flytter med tastaturet. *Reset Order in Folder* og *Reset Manual Order* tilbakestiller.

Drar du i Component Flow, byttes det automatisk til Manual, og det du så, blir utgangspunktet for den mappen. Rekkefølgen gjelder kun innenfor samme mappe. Slipper du på en annen mappe, skjer ingenting, for filer flyttes aldri. Sorteringen lagres per workspace i VS Codes `workspaceState`. Filsystem, filnavn og imports endres ikke. Omdøping i VS Code beholder plasseringen.

## Bruk av komponenten, rett i koden

Over hver komponent i en `.tsx`-, `.jsx`-, `.ts`- eller `.js`-fil viser VS Code en linje med CodeLens:

```
8 usages · 3 pages | Open in Graph | Live Preview
export function Button({ children }) {
```

- **8 usages · 3 pages** sier hvor mange JSX-bruk komponenten har i andre komponenter, og hvor mange sider den havner på. Sider er rute-komponenter, ikke `App`. Et klikk åpner en liste øverst med filene der den brukes, flest bruk først, for eksempel `FrontPage.tsx ×3`. Har en fil flere bruk, velger du linjen i neste steg. Knappen **Open to the Side** på en rad åpner bruken i en editor ved siden av. Verktøytipset viser hvilke sider det gjelder.
- Sider viser ruten sin, for eksempel `Page /about · 1 usage`. App-roten viser `App root`, og en komponent som ingen rendrer, viser `No usages`.
- **Open in Graph** åpner kartet med akkurat denne komponenten valgt, også når filen har flere.
- **Live Preview** viser komponenten alene i Live Preview, uten å flytte markøren.

Kildekoden endres ikke. Tallene kommer fra den samme analysen som kartet og oppdateres litt etter at du har lagret. Plasseringen følger det du skriver, også før du lagrer. Filer uten komponenter starter ingen analyse. Slå av med innstillingen `componentExplorer.codeLens.enabled`.

## Live Preview

Åpne en `.tsx`- eller `.jsx`-fil og trykk **Live Preview**-ikonet øverst til høyre i editoren. Alternativt: kjør **Component Explorer: Live Preview** fra kommandopaletten.

Previewen åpnes som standard i panelet nederst, som en egen fane ved siden av Terminal. Du kan flytte den dit du vil:

- **Dra fanen** til sidepanelet, det sekundære sidepanelet eller en annen plass i panelet. VS Code husker plasseringen.
- **Open in New Window** (↗ i previewens tittellinje) løfter den ut i et eget, frittstående vindu som kan ligge på en annen skjerm.
- **Open as Editor Tab** viser den som en vanlig fane ved siden av koden.
- **Move to Panel** i tittellinjen sender den tilbake. Det gjør også **Move back here** i panelet, eller å lukke fanen eller vinduet.

Bare én preview er aktiv om gangen. Mens den ligger i eget vindu, viser panelet en knapp for å flytte den tilbake. Innstillingen `componentExplorer.livePreview.location` (`panel`, `editor` eller `window`) bestemmer hvor den åpnes. Standard er `panel`.

Fire ikoner i previewens verktøylinje bestemmer hva previewen viser når du navigerer i editoren:

- **Smart Follow** (standard, tre-ikon): previewen beholder komponenten den viser, så lenge du redigerer komponenter den rendrer, direkte eller lenger ned. Åpner du en komponent utenfor dette undertreet, bytter den. Komponenten i previewen er alltid roten, ikke siden den tilhører. Undertreet hentes fra komponentgrafen og sammenlignes på fil og navn, så to komponenter med samme navn blandes ikke. Delte komponenter og sykluser håndteres. Verktøytipset på navnet viser hvilken barnekomponent du redigerer.
- **Follow Editor** (markør-ikon): viser alltid komponenten ved markøren.
- **Page** (side-ikon med rød ramme): viser siden komponenten ved markøren brukes på, ikke `App` eller `main`, med komponenten markert med rød ramme. Siden er den nærmeste rute-komponenten over komponenten i grafen, for eksempel `<Route path="/invoices" element={<InvoicesPage />} />`, en filbasert rute eller en `…Page` i en `pages`-mappe. Brukes en delt komponent på flere sider, beholdes siden som allerede vises. Navigerer du mellom komponenter på samme side, står siden stille og bare rammen flytter seg. En komponent som ingen side rendrer, for eksempel en navbar direkte i `App`, vises alene med `· no page` etter navnet.
- **Locked** (lås): beholder previewen uansett hvor du navigerer.

En side som er et rute-element, rendres på ruten sin inne i en `MemoryRouter`. Rute-parametre får eksempelverdier, så `/companies/:companyId` blir `/companies/1` og `useParams()` gir en verdi. Gjelder React Router v6 og v7 når prosjektet ikke har egen `component-explorer.preview.tsx`.

I Smart Follow, Page og Locked får komponenten du har åpen i editoren en **rød ramme** overalt der den rendres i previewen, sammen med filnavnet, for eksempel `Card.tsx · 2 places`. **Hide outline** skjuler rammen til du åpner en annen komponent. Rammen tegnes i et eget lag over previewen og påvirker ikke layouten. Er komponenten ikke synlig i previewen, vises ingen ramme.

Trykker du **Live Preview** på en komponent, i editoren eller i Component Explorer, byttes previewen i alle modusene. Øyet i Component Explorer viser komponenten uten å åpne filen, så kartet blir værende. Previewen følger editoren igjen først når du flytter markøren til en annen komponent. CSS, hooks, konfigurasjon og andre filer uten React-komponenter endrer aldri previewen. Vite HMR oppdaterer den i alle modusene, også når den er låst. Props du har endret, beholdes så lenge du navigerer innenfor undertreet. Valgt modus huskes mellom økter i VS Code.

Det kreves ingen manuell URL. Runtime-pluginen registrerer Vite-serverens faktiske port i `node_modules/.cache/component-explorer/server.json`, og extensionen finner den automatisk.

Vinduet rendrer den valgte komponenten **isolert**, uansett om den finnes på siden som vises akkurat nå. Det gjelder også modaler, komponenter bak ruter og komponenter som ikke brukes noe sted. Vite-serveren lager en egen preview-side som importerer bare komponenten (også en som ikke eksporteres, så lenge den er definert på toppnivå i filen), appens globale CSS og eventuell i18n-oppsett. Appens entry og `App` monteres ikke.

Props fylles slik:

1. Literal-verdier fra første faktiske bruk i prosjektet, for eksempel `<Action label="Explore our work" />`.
2. Ellers eksempeldata generert fra TypeScript-typen: tekst, tall, boolske verdier, lister, nestede objekter, bilder og tomme callbacks. Props med navn som `dueDate`, `created_at` eller `fakturadato` får ekte datoer, en `Date` blir et ekte `Date`-objekt, og tidssone, språk og valuta får gyldige verdier, så `Intl` og `Date` ikke krasjer.

Props som tar en komponent, for eksempel `icon`, `as` eller `component`, fylles i tre lag:

1. **Fra første bruk:** `<AnimatedIconButton icon={User} />` gjør at previewen importerer `User` slik filen som bruker den gjør. Det gjelder npm-pakker, relative stier, alias, navnerom (`Icons.User`) og komponenter i samme fil.
2. **Fra typen:** `icon: typeof User`, også gjennom en typealias, importerer `User`.
3. **Plassholder:** ellers rendres en liten stiplet boks. Den tar imot `ref` og `size`. DOM-metoder virker, og andre metoder, som `startAnimation()`, gjør ingenting, så komponenten ikke krasjer.

Importene lastes hver for seg. Feiler en av dem, blir bare den propen en plassholder. I props-panelet vises slike props som ◇ med navnet på komponenten.

**{ }** i verktøylinjen åpner props-panelet til høyre. Der endrer du verdiene som felter eller JSON og trykker **Apply**. Endringen huskes for komponenten i preview-økten. **Reset** går tilbake til genererte props. Lagring i editoren oppdaterer previewen.

Bruker prosjektet `react-router-dom`, pakkes komponenten i en `MemoryRouter`. Trenger komponenten andre providers (tema, query client, auth), lager du `component-explorer.preview.tsx` i prosjektroten med en default-eksportert wrapper:

```tsx
export default function Wrapper({ children }: { children: React.ReactNode }) {
  return <ThemeProvider><QueryClientProvider client={client}>{children}</QueryClientProvider></ThemeProvider>;
}
```

**Varianter.** Har komponenten varianter, får verktøylinjen bryteren **Preview | Variants (4)**:

- **Variants** viser alle verdiene side om side i kort, med samme props ellers. Hvert kort har tittel, for eksempel «Primary», og koden under, `variant="primary"`. Kolonnene tilpasser seg det bredeste kortets naturlige bredde. Knapper havner gjerne i 2 × 2, mens et langt felt får hele bredden. Radene balanseres, så fire kort som får plass tre i bredden, blir 2 × 2. **↗** på et kort viser bare den varianten.
- **Preview** viser komponenten én gang. Nedtrekkslisten ved siden av velger hvilken variant du ser. Valget settes i propsene, så du kan fortsatt endre resten i inspektøren. **Default** fjerner propen igjen, så komponentens egen standardverdi gjelder. Den står i parentes når den er kjent.
- Har komponenten flere slike props, for eksempel både `variant` og `size`, velger nedtrekkslisten i Variants hvilken prop kortene varierer.

Varianter oppdages på to måter. Den første er props i prosjektets egen kode med et fast sett verdier, for eksempel `variant?: 'primary' | 'secondary' | 'ghost'` eller `step?: 1 | 2 | 3`. HTML-attributter som `type="button"` fra `@types/react` regnes ikke med. Den andre er ulike verdier en kjent variant-prop (`variant`, `tone`, `size`, `kind` og lignende) får i JSX-bruk i prosjektet. Det dekker JavaScript og props som bare er typet som `string`. Finnes ingen varianter, vises ikke bryteren. Valget mellom Preview og Variants huskes.

Hold **Option** (Alt på Windows/Linux) i previewen for å markere komponenten under pekeren, akkurat som i nettleseren. **Option-klikk** åpner komponentdefinisjonen, og **Option+Shift-klikk** åpner den nøyaktige JSX-linjen til elementet. Filen åpnes i editoren ved siden av previewen, uten å gå via `vscode://` og uten tillatelsesdialog. Bare filer i arbeidsområdet åpnes. Også elementene til selve komponenten i previewen kan klikkes, ikke bare barna.

Feil vises i previewen sammen med et hint. Rendrer komponenten ingenting synlig, sier statuslinjen fra om det.

Start prosjektets Vite-server med runtime-pluginen. Previewen kobler seg til automatisk.

## Inspiser direkte på localhost-siden

Runtime-pluginen er valgfri og uavhengig av kartet. Den gir inspeksjon på appens vanlige localhost-side:

- Hold **Option** på Mac eller **Alt** på Windows/Linux for å markere komponenten under pekeren og vise navnet.
- **Option/Alt + klikk** åpner komponentdefinisjonen i VS Code via `vscode://file`.
- **Option/Alt + Shift + klikk** åpner den konkrete JSX-linjen til DOM-elementet under pekeren. Markeringen viser da elementet og linjenummeret.
- Den lille **Inspector on/off**-knappen øverst til venstre slår inspeksjonen av og på. Valget huskes i nettleserfanen når session storage er tilgjengelig.
- Slipp tasten for å fjerne markeringen. Vanlige klikk og navigasjon fungerer ellers som før.

Nettleseren kan be om tillatelse til å åpne VS Code første gang. Operativsystemet velger VS Code-instans; det er ikke nødvendigvis Extension Development Host-vinduet. Komponenter uten instrumenterte DOM-elementer har ingen egen trefflate.

Pluginen må stå før React-pluginen i appens Vite-konfigurasjon:

```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import componentExplorer from './runtime/vite-plugin.mjs';

export default defineConfig({
  plugins: [componentExplorer(), react()],
});
```

Ved vanlig installasjon kopierer du hele `runtime/`-mappen og har `typescript` som dev dependency. Pluginen kjører bare på utviklingsserveren og legger ikke inspeksjonskode i produksjonsbygget.

For lokal utvikling av extensionen bør appen importere runtime-kilden direkte. Portfolio bruker `../../component-explorer/runtime/vite-plugin.mjs`, som forutsetter dagens lokale mappestruktur. Vite følger plugin-endringer og restarter; endringer i `runtime/bridge.js` laster nettsiden på nytt. Full reload nullstiller midlertidig app-state. Appens egne komponenter bruker vanlig Vite HMR.

## Ytelse

Extensionen gjør lite når du ikke jobber. Når du lagrer, skjer det så lite arbeid som mulig:

- Kartet, Live Preview og CodeLens deler én analyse av prosjektet. Den kjøres på nytt først når lagringene har stoppet et øyeblikk (1,5 s), så Auto Save og formatering ved lagring gir én analyse, ikke mange. Et skjult kart venter til det vises igjen.
- Analysen gjenbruker filene som ikke er endret, og leser bare den lagrede filen på nytt. I et prosjekt med 140 komponenter tar en ny analyse etter en lagring rundt 30 ms, mot rundt 400 ms for en analyse fra bunnen.
- Live Preview sjekker Vite-serveren bare mens previewen er synlig.
- I Vite-pluginen regnes eksempeldata og varianter ut på nytt med bufrede filer. Previewen lastes bare på nytt når de faktisk endret seg. Andre endringer kommer med vanlig Vite HMR, og tilstanden i previewen beholdes.
- Previewen følger bare med på endringer i siden mens en rød ramme vises, så animerte sider ikke koster noe ellers.

## Utvikling

```bash
npm run watch       # bygg extension/webview ved endringer
npm run typecheck
npm test
npm run demo        # valgfri localhost-demo for runtime-inspeksjon
npm run demo:build  # produksjonsbygg uten runtime-instrumentering
npm run package     # bygg en VSIX for installasjon
```

Webview-endringer krever **Developer: Reload Window** i testvinduet etter bygging.

```text
src/extension.ts    VS Code-panel og eksplisitt kildekodenavigasjon
src/fileExplorer.ts Component Files-visningen (TreeView, dra-og-slipp, lagring)
src/fileOrder.ts    Ren sorteringslogikk: komponentflyt, manuell rekkefølge, files.exclude
src/livePreview.ts  Isolert komponent-preview som følger editoren
src/analyzer.ts     Statisk analyse av komponentdefinisjoner og JSX-referanser
src/model.ts        Felles datamodell og meldinger
webview/           Komponenttre (venstre) og komponentgraf (høyre)
runtime/           Valgfri utviklingsplugin for inspeksjon på localhost
```
