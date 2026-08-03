# Demoform Design System

## Theme

A cutting room after hours. Near-black surfaces reduce glare, dense controls stay legible, and every surface reads as film stock rather than a page: sprocket rails on the edges of a strip, a slate on an empty monitor, a fixed grain layer over the window.

## The dichroic rule

One rule carries the whole interface, and every card, lane, bar, badge, and diagram obeys it.

- **Warm coral is machine work.** Generated visuals, narration, b-roll, cards, and the primary action.
- **Cold cyan is yours.** Source footage, boundaries into the recording, and output verified against it, including a completed scene and a stored hash.

Amber and red are reserved for conditions the user must notice (fixture data, failures) and never label content. A project is therefore readable at a glance, before a single word is parsed.

## Color

- Background: `oklch(0.09 0.004 250)`, deep `oklch(0.055 0.004 250)`
- Raised surface: `oklch(0.132 0.005 250)`
- Panel: `oklch(0.172 0.006 250)`
- Ink: `oklch(0.95 0.004 250)`, muted `oklch(0.72 0.008 250)`, faint `oklch(0.58 0.01 250)`
- Signal, generated: `oklch(0.66 0.194 36)`
- Source, recorded: `oklch(0.79 0.126 203)`
- Warning: `oklch(0.83 0.145 82)`
- Error: `oklch(0.68 0.2 25)`

Status always carries a word or an icon as well as a colour.

## Typography

Three voices, no more.

- **Archivo**, compressed and uppercase, sets every structural title, micro label, and numeral (`.display`, `.label`, `.slate`). Scene ordinals set large in this face are the product's signature mark.
- **Inter** sets prose: body copy, scripts, field text.
- **Monospace** (`.meta`) is reserved for timecodes, hashes, object keys, run ids, and costs.

Both faces are self-hosted and blocking, so a packaged desktop build renders correctly with no network.

## Components

Controls share a 4px radius, 1px neutral borders, 28-40px target heights, visible focus rings, and 150-160ms transitions. Buttons and icon buttons compress slightly on press. Panels separate by border and a step in surface value, never by nested cards or drop shadow; shadow is used only to lift a modal, a drawer, or a lit monitor off the room.

## Layout

The editor keeps a fixed top bar, a program monitor with its transport, an inspector column, and a horizontally scrollable lane stack aligned to one shared scene-width grid. Scene cards derive their width from duration, so the lanes read as a cut. Supporting detail opens in a right drawer. At narrow widths, toolbar groups wrap and the drawer becomes full width.

The transport is the cut at page scale: one duration-proportional block per scene in its channel colour, comments pinned above, a playhead riding across. A transparent range input sits over it so keyboard seeking is unchanged.

## Provenance

Provenance is drawn before it is tabulated. `ProvenanceTrace` renders the chain that produced an asset (run, provider step, stored hash) as a line that draws itself, with a dashed arc for each retry. The step is warm because it is machine work; the hash is cold because it is the verifiable fact.

## Motion

Motion communicates state. Routes cross-dissolve through the view transition API. Cards settle in sequence on mount the way a cut assembles. A monitor irises open when a frame becomes available. Marketing sections reveal on the native scroll timeline, with no observer. The only looping motion in the product is a playhead crossing a strip and a pulse on work the pipeline is doing right now.

`Atmosphere` lights the marketing, generating, and watch surfaces: a painted dichroic base with a half-resolution WebGL haze layered over it. It pauses when the document is hidden, and a machine without WebGL still gets a lit room rather than an empty one.

All animation collapses under `prefers-reduced-motion`, including the grain layer and the shader.
