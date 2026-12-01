# Design system

One accent on quiet neutrals. Color carries meaning; position and weight carry hierarchy.

- **Surfaces.** `background` is the page, `card` a raised panel, `popover` anything floating. `muted` and
  `secondary` are quiet fills, `accent` the hover and selection fill.
- **Text.** `foreground` by default, `muted-foreground` for what matters less. Every `x-foreground` is
  the text color on `x`, and each pair meets WCAG AA in both themes.
- **Edges.** `border` divides and may be faint. `input` is the edge of a control (a field, a checkbox, an
  outlined button): it and the focus `ring` stand at least 3:1 off `background` and `card` in both
  themes (WCAG 1.4.11).
- **Meaning.** `primary` is the one accent: the main action, links, the focus `ring`. `destructive`,
  `ok`, `warn` and `info` are states, never decoration.
- **Shape.** One `radius`; `rounded-sm`, `-md`, `-lg` and `-xl` derive from it. Three shadows, by elevation.
- **Motion.** `fast` for hover and press, `base` for most changes, `slow` for entering and leaving.
- **Dark.** Follows the system; a `.dark` or `.light` class on an ancestor overrides it.

Name a value by its token (`bg-primary`, `var(--primary)`), never by its value. Where a literal color
is unavoidable, such as a chart series or third-party markup, say why on the line above:
`// eslint-disable-next-line design-system/no-literal-colors -- chart series`.

## Changing it

`tokens.json` is the source; the CSS in `generated/` and the table below are built from it. Nothing reads
this prose into tokens. To change the design, describe it, and have the change written as a list in a file:

```json
[{ "path": "color.light.primary", "value": "oklch(0.45 0.2 277)", "reason": "deeper accent" }]
```

- `pnpm exec spec tokens apply changes.json` refuses an unknown path, an invalid value or a
  pair below AA, and prints each token before and after.
- The same with `--write` updates `tokens.json`, the CSS and the table.
- `pnpm build` regenerates; `pnpm check` fails on invalid tokens, low contrast or a stale table.

<!-- tokens:start -->
| Color | Light | Dark |
| --- | --- | --- |
| `background` | oklch(1 0 0) | oklch(0.06 0 0) |
| `foreground` | oklch(0.145 0 0) | oklch(0.98 0 0) |
| `card` | oklch(1 0 0) | oklch(0.115 0 0) |
| `card-foreground` | oklch(0.145 0 0) | oklch(0.98 0 0) |
| `popover` | oklch(1 0 0) | oklch(0.115 0 0) |
| `popover-foreground` | oklch(0.145 0 0) | oklch(0.98 0 0) |
| `primary` | oklch(0.145 0 0) | oklch(0.98 0 0) |
| `primary-foreground` | oklch(1 0 0) | oklch(0.06 0 0) |
| `secondary` | oklch(0.968 0 0) | oklch(0.17 0 0) |
| `secondary-foreground` | oklch(0.145 0 0) | oklch(0.98 0 0) |
| `muted` | oklch(0.968 0 0) | oklch(0.155 0 0) |
| `muted-foreground` | oklch(0.49 0 0) | oklch(0.64 0 0) |
| `accent` | oklch(0.955 0 0) | oklch(0.19 0 0) |
| `accent-foreground` | oklch(0.145 0 0) | oklch(0.98 0 0) |
| `destructive` | oklch(0.55 0.21 27) | oklch(0.64 0.19 24) |
| `destructive-foreground` | oklch(1 0 0) | oklch(0.98 0 0) |
| `border` | oklch(0.91 0 0) | oklch(0.21 0 0) |
| `input` | oklch(0.86 0 0) | oklch(0.26 0 0) |
| `ring` | oklch(0.145 0 0) | oklch(0.98 0 0) |
| `ok` | oklch(0.52 0.14 150) | oklch(0.74 0.17 148) |
| `warn` | oklch(0.6 0.14 65) | oklch(0.79 0.14 75) |
| `info` | oklch(0.45 0.02 260) | oklch(0.74 0.02 260) |

| Token | Value |
| --- | --- |
| `radius` | 0.5rem |
| `font.sans` | ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif |
| `font.mono` | ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace |
| `shadow.sm` | 0 1px 2px oklch(0 0 0 / 0.08) |
| `shadow.md` | 0 4px 12px oklch(0 0 0 / 0.12) |
| `shadow.lg` | 0 12px 32px oklch(0 0 0 / 0.18) |
| `breakpoint.sm` | 40rem |
| `breakpoint.md` | 48rem |
| `breakpoint.lg` | 64rem |
| `breakpoint.xl` | 80rem |
| `duration.fast` | 100ms |
| `duration.base` | 150ms |
| `duration.slow` | 300ms |
| `ease.standard` | cubic-bezier(0.4, 0, 0.2, 1) |
<!-- tokens:end -->
