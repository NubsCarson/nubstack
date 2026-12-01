import { cn, focusRing } from "@repo/ui";
import type { PointerEvent, ReactNode } from "react";

export function trackSpotlight(event: PointerEvent<HTMLElement>): void {
  const rect = event.currentTarget.getBoundingClientRect();
  event.currentTarget.style.setProperty("--mx", `${String(Math.round(event.clientX - rect.left))}px`);
  event.currentTarget.style.setProperty("--my", `${String(Math.round(event.clientY - rect.top))}px`);
}

export function BrandMark({ className }: { readonly className: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 32 32" className={className}>
      <path
        d="M9 7V25H13.5V15C13.5 13.5 14.5 12.5 16 12.5C17.5 12.5 18.5 13.5 18.5 15V25H23V14C23 10 20.5 8 17.5 8C15.5 8 14 8.8 12.5 10.5V7H9Z"
        fill="currentColor"
      />
    </svg>
  );
}

const FOOTER_LINK_CLASS =
  "text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground";

export function AppShell({
  onConsolePage,
  statusSlot,
  children,
}: {
  readonly onConsolePage: boolean;
  readonly statusSlot?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div data-nub="stage" className="min-h-screen text-foreground">
      <div aria-hidden="true" data-nub="dots" />
      <header className="sticky top-0 z-20 px-4 pt-4 sm:px-6">
        <div
          data-nub="nav"
          className="mx-auto flex max-w-5xl items-center justify-between gap-4 rounded-xl border border-border bg-card/85 px-4 py-2.5 backdrop-blur-md"
        >
          <a
            href="/"
            aria-label="nubstack Home"
            className={cn("flex items-center gap-3 rounded-lg transition-opacity hover:opacity-85", focusRing)}
          >
            <BrandMark className="size-7 shrink-0 rounded-lg border border-border bg-secondary text-foreground" />
            <span className="font-mono text-sm font-bold tracking-tight">
              <span className="text-muted-foreground">&lt;</span>
              <span className="text-foreground">nubstack</span>
              <span className="text-muted-foreground">/&gt;</span>
            </span>
          </a>

          <nav aria-label="Primary navigation" className="hidden items-center gap-5 text-xs text-muted-foreground sm:flex">
            {!onConsolePage ? (
              <a href="#demo" className="transition-colors hover:text-foreground">
                Demo
              </a>
            ) : null}
            <a
              href="/SKILL.md"
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono transition-colors hover:text-foreground"
            >
              SKILL.md
            </a>
            <a
              href="https://github.com/NubsCarson/nubstack/blob/main/ROADMAP.md"
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-foreground"
            >
              Roadmap
            </a>
          </nav>

          <div className="flex items-center gap-2">
            {statusSlot}
            <a
              href="https://x.com/nubsvault"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Follow Nubs on X"
              data-nub="press"
              className={cn(
                "inline-flex size-8 items-center justify-center rounded-lg border border-border bg-secondary text-foreground transition-colors hover:border-foreground/50 hover:bg-accent",
                focusRing,
              )}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="size-3.5 fill-current">
                <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
              </svg>
            </a>
            <a
              href="https://github.com/NubsCarson/nubstack"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Star nubstack on GitHub"
              data-nub="press"
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-secondary px-3 text-xs font-medium text-foreground transition-colors hover:border-foreground/50 hover:bg-accent",
                focusRing,
              )}
            >
              <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 fill-current">
                <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
              </svg>
              <span>Star</span>
              <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 fill-current text-warn">
                <path d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z" />
              </svg>
            </a>
          </div>
        </div>
      </header>

      {children}

      <footer className="border-t border-border px-4 py-6 text-center font-mono text-xs text-muted-foreground sm:px-6">
        Handcrafted (mostly) by{" "}
        <a href="https://x.com/nubsvault" target="_blank" rel="noopener noreferrer" className={FOOTER_LINK_CLASS}>
          Nubs
        </a>
        {" · 100% MIT · Built on "}
        <a href="https://vibestack.fun" target="_blank" rel="noopener noreferrer" className={FOOTER_LINK_CLASS}>
          Vibestack
        </a>
        {" · Written in "}
        <a href="https://vibelang.sh" target="_blank" rel="noopener noreferrer" className={FOOTER_LINK_CLASS}>
          VibeLang
        </a>
      </footer>
    </div>
  );
}
