# Demoform Design System

## Theme

Late-evening post-production desk: neutral black surfaces reduce glare, dense controls stay legible, and a measured burnt-coral signal marks the exact place being changed. The color strategy is restrained.

## Color

- Background: `oklch(0.105 0 0)`
- Raised surface: `oklch(0.145 0.006 36)`
- Panel: `oklch(0.18 0.008 36)`
- Ink: `oklch(0.94 0.006 36)`
- Muted ink: `oklch(0.69 0.012 36)`
- Primary: `oklch(0.59 0.188 35.8)`
- Accent: `oklch(0.82 0.12 158)`
- Warning: `oklch(0.78 0.15 80)`
- Error: `oklch(0.65 0.2 25)`

Primary color is used only for active position, selection, and the main action. Status always includes text or an icon.

## Typography

Use Inter with the system sans-serif stack fallback. UI labels are 12-14px, body text is 14-16px, and page titles are 24-32px. Monospaced text is reserved for timestamps, hashes, object keys, and job identifiers.

## Components

Controls use a shared 8px radius, 1px neutral borders, 36-40px target heights, visible focus rings, and 160ms state transitions. Scene cards derive their width from duration. Panels are separated by borders and surface value rather than nested card decoration.

## Layout

The editor uses a fixed top bar, a preview region, and a horizontally scrollable lane stack aligned to one shared scene-width grid. Supporting detail opens in a right drawer. At narrow widths, toolbar groups wrap and the drawer becomes full width.

## Motion

Motion communicates state only: progress fills, drawer entry, menu appearance, and seek-position changes. All transitions collapse under `prefers-reduced-motion`.
