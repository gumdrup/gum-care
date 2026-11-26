# Gumdrup Workspace Rules

## Editing & Collaboration
- Always read an existing file before modifying it, and prefer targeted edits over full-file overwrites.
- If the user has removed or manually changed code, components, or styles, never re-introduce or revert their changes unless explicitly asked.

## Visual Design & Branding (Overrides PRD where noted)
- **Flat tonal surfaces:** Never use decorative CSS gradients (`linear-gradient`, `radial-gradient`), drop shadows (`box-shadow`), or borders around cards, inputs, or buttons. Separate surfaces with tonal contrast (`--color-bg` vs `--color-surface`), keeping hairlines only for structural dividers like table rows.
- **Theme tokens:** Define all colors in `src/app/tokens.css` (never scatter hex codes across components or CSS modules). Never use red anywhere. Keep dark forest text (`#14301f`) on peach (`#ffc9a3`) primary buttons.
- **Typography:** Use **Bodoni Moda** for headings and brand text, and **Onest** for body copy and all admin screens (self-hosted via `next/font/google`, preserving the `₦` currency fallback). This supersedes the PRD's Fredoka + Manrope note.
- **Brand name & assets:** Always capitalize **Gumdrup** in visible copy (never lowercase `gumdrup`). Reuse the generated brand assets in `public/brand/` and optimize any new photography (e.g. WebP) before adding it to `public/`.
- **Mobile-first + desktop admin:** Design every admin screen to work effortlessly at 360px width (single column, `>=44px` touch targets, stacked cards instead of wide tables, zero horizontal overflow) while also scaling to a clean, structured desktop layout at `>=768px`.
