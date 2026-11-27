# Gumdrup Workspace Rules

## Editing & Collaboration
- Always read an existing file before modifying it, and prefer targeted edits over full-file overwrites.
- If the user has removed or manually changed code, components, or styles, never re-introduce or revert their changes unless explicitly asked.

## Visual Design & Branding (Overrides PRD where noted)
- **Flat tonal surfaces:** Never use decorative CSS gradients (`linear-gradient`, `radial-gradient`), drop shadows (`box-shadow`), or borders around cards, inputs, or buttons. Separate surfaces with tonal contrast (`--color-bg` vs `--color-surface`), keeping hairlines only for structural dividers like table rows.
- **Theme tokens:** Define all colors in `src/app/tokens.css` (never scatter hex codes across components or CSS modules). Never use red anywhere. Use brand pink (`#FF77B3`) for buttons, progress, and selected borders with blush-white (`#FFF7F8`) text on primary buttons, plum (`#3B1230`) for headings/body text, and berry (`#B8205F`) for links and small accents in light mode. Page background is blush-white (`#FFF7F8`) with white (`#FFFFFF`) cards, blush (`#F9DAE0`) panels/sections, and `#F2C9D3` lines; dark mode uses `#1F0F18` background, `#2D1823` cards, `#FBEAF0` text, and brand pink accent. Peach (`#FFC9A3`) and lavender (`#D9CCE8`) stay as secondary accents, sage for Gifted, honey for held.
- **Typography:** Use **Bodoni Moda** for headings and brand text, and **Onest** for body copy and all admin screens (self-hosted via `next/font/google`, preserving the `₦` currency fallback). This supersedes the PRD's Fredoka + Manrope note.
- **Brand name & assets:** Always capitalize **Gumdrup** in visible copy (never lowercase `gumdrup`). Reuse the generated brand assets in `public/brand/` and optimize any new photography (e.g. WebP) before adding it to `public/`.
- **Mobile-first + desktop admin:** Design every admin screen to work effortlessly at 360px width (single column, `>=44px` touch targets, stacked cards instead of wide tables, zero horizontal overflow) while also scaling to a clean, structured desktop layout at `>=768px`.
