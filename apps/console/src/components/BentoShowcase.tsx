import { cn } from "@repo/ui";
import { useState, type PointerEvent } from "react";

type DemoPostureId = "open" | "balanced" | "paranoid";

const MATRIX_ROWS: readonly (readonly (0 | 1 | 2 | 3)[])[] = [
  [0, 1, 2, 1, 0, 1, 2, 3, 2, 1, 0, 1, 2, 1, 0, 1, 2, 1],
  [1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 2, 1, 0, 1, 2, 3, 2],
  [0, 1, 2, 3, 2, 1, 2, 1, 2, 3, 2, 1, 2, 3, 2, 1, 2, 1],
  [1, 0, 1, 2, 3, 2, 1, 2, 1, 2, 3, 2, 1, 2, 3, 2, 1, 0],
  [0, 1, 0, 1, 2, 1, 0, 1, 2, 1, 2, 3, 2, 1, 0, 1, 2, 1],
];

const SOURCE_CHIPS = ["Files", "Messages", "Notes", "Codex", "Claude"] as const;

const POSTURE_MODES: readonly {
  readonly id: DemoPostureId;
  readonly label: string;
  readonly dotClass: string;
  readonly badge: string;
  readonly summary: string;
}[] = [
  {
    id: "open",
    label: "Open",
    dotClass: "bg-warn",
    badge: "Fastest",
    summary: "Max speed. Your trusted AIs read your vault smoothly.",
  },
  {
    id: "balanced",
    label: "Balanced",
    dotClass: "bg-ok",
    badge: "Per-AI rules",
    summary: "Pick exact folders & apps each AI is allowed to see.",
  },
  {
    id: "paranoid",
    label: "Paranoid",
    dotClass: "bg-foreground",
    badge: "Ask every time",
    summary: "Encrypted on disk + asks your permission on every read.",
  },
];

function trackSpotlight(event: PointerEvent<HTMLElement>): void {
  const rect = event.currentTarget.getBoundingClientRect();
  event.currentTarget.style.setProperty("--mx", `${String(Math.round(event.clientX - rect.left))}px`);
  event.currentTarget.style.setProperty("--my", `${String(Math.round(event.clientY - rect.top))}px`);
}

function CaptureCard() {
  return (
    <article
      data-nub="bento"
      onPointerMove={trackSpotlight}
      className="flex flex-col justify-between gap-6 rounded-xl border border-border p-6 lg:col-span-7"
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-xs tracking-wider text-muted-foreground">01 · ONE VAULT</span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-ok/30 bg-ok/10 px-2.5 py-0.5 font-mono text-xs text-ok">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-ok" />
            100% Local
          </span>
        </div>

        <div className="flex flex-col gap-3 rounded-lg border border-border bg-background/80 p-4">
          <div
            aria-hidden="true"
            className="grid gap-1.5"
            style={{ gridTemplateColumns: "repeat(18, minmax(0, 1fr))" }}
          >
            {MATRIX_ROWS.flatMap((row, rIdx) =>
              row.map((level, cIdx) => (
                <span
                  key={`${String(rIdx)}-${String(cIdx)}`}
                  data-matrix={String(level)}
                  className="aspect-square w-full"
                />
              )),
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {SOURCE_CHIPS.map((chip) => (
                <span
                  key={chip}
                  className="rounded-md border border-border bg-card px-2 py-0.5 font-mono text-xs text-muted-foreground"
                >
                  {chip}
                </span>
              ))}
            </div>
            <span className="inline-flex items-center gap-1.5 font-mono text-xs text-foreground">
              <span aria-hidden="true" className="text-muted-foreground">
                →
              </span>
              <span className="rounded-md bg-foreground px-1.5 py-0.5 font-bold text-background">n</span>
              <span>Vault</span>
            </span>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <h2 className="text-lg font-semibold tracking-tight text-foreground">
          All your apps. Zero API keys.
        </h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Pulls your files, messages, notes, and AI chats together right on your own computer — no exports or setup
          headaches.
        </p>
      </div>
    </article>
  );
}

function AirgapCard() {
  const [selectedPosture, setSelectedPosture] = useState<DemoPostureId>("balanced");
  const active = POSTURE_MODES.find((m) => m.id === selectedPosture) ?? POSTURE_MODES[1];

  return (
    <article
      data-nub="bento"
      onPointerMove={trackSpotlight}
      className="flex flex-col justify-between gap-6 rounded-xl border border-border p-6 lg:col-span-5"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 120 120"
        className="pointer-events-none absolute -right-6 -bottom-6 size-40 rotate-12 text-foreground opacity-[0.04]"
      >
        <path
          d="M60 10L104 26V58C104 86 85 104 60 112C35 104 16 86 16 58V26L60 10Z"
          fill="currentColor"
        />
      </svg>

      <div className="relative flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-xs tracking-wider text-muted-foreground">02 · PRIVACY</span>
          <a
            href="https://github.com/NubsCarson/nubstack/blob/main/spec/lock.json"
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-full border border-border bg-secondary px-2.5 py-0.5 font-mono text-xs text-foreground transition-colors hover:border-foreground/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            313/313 Proved ↗
          </a>
        </div>

        <div className="flex flex-col gap-3 rounded-lg border border-border bg-background/80 p-3.5">
          <div role="group" aria-label="Preview security posture dial" className="grid grid-cols-3 gap-1.5">
            {POSTURE_MODES.map((mode) => {
              const isSelected = mode.id === selectedPosture;
              return (
                <button
                  key={mode.id}
                  type="button"
                  data-nub="press"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedPosture(mode.id)}
                  className={cn(
                    "flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isSelected
                      ? "border-foreground bg-foreground text-background"
                      : "border-border bg-card text-muted-foreground hover:border-foreground/40 hover:text-foreground",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn("size-1.5 shrink-0 rounded-full", isSelected ? "bg-background" : mode.dotClass)}
                  />
                  {mode.label}
                </button>
              );
            })}
          </div>

          <div className="flex min-h-14 items-center justify-between gap-3 rounded-md border border-border/70 bg-card/80 px-3 py-2.5">
            <p className="text-xs leading-relaxed text-muted-foreground">{active.summary}</p>
            <span className="shrink-0 rounded-md bg-secondary px-2 py-0.5 font-mono text-xs text-foreground">
              {active.badge}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-xs text-muted-foreground">
            <span>Passwords stay off chat</span>
            <span className="text-destructive">1-click Kill Switch</span>
          </div>
        </div>
      </div>

      <div className="relative flex flex-col gap-1.5">
        <h2 className="text-lg font-semibold tracking-tight text-foreground">Your rules. One click.</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Control what each AI sees, keep every password airgapped, and revoke access instantly.
        </p>
      </div>
    </article>
  );
}

function MeshCard() {
  return (
    <article
      data-nub="bento"
      onPointerMove={trackSpotlight}
      className="flex flex-col justify-between gap-6 rounded-xl border border-border p-6 lg:col-span-8"
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-xs tracking-wider text-muted-foreground">03 · EVERY DEVICE</span>
          <span className="font-mono text-xs text-muted-foreground">End-to-end encrypted</span>
        </div>

        <div className="relative flex flex-col items-center justify-between gap-2 rounded-lg border border-border bg-background/80 px-5 py-5 sm:flex-row sm:gap-4">
          <div className="flex w-full max-w-56 items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5 sm:w-auto sm:max-w-none">
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-ok" />
            <div className="flex flex-col text-left">
              <span className="text-xs font-semibold text-foreground">iPhone · ChatGPT</span>
              <span className="font-mono text-xs text-muted-foreground">Anywhere</span>
            </div>
          </div>

          <svg aria-hidden="true" viewBox="0 0 24 28" className="h-6 w-6 text-ok sm:hidden">
            <line
              x1="12"
              y1="2"
              x2="12"
              y2="26"
              stroke="currentColor"
              strokeWidth="2"
              data-nub="mesh"
            />
          </svg>

          <svg
            aria-hidden="true"
            viewBox="0 0 140 24"
            className="hidden h-6 flex-1 text-ok sm:block"
            preserveAspectRatio="none"
          >
            <line
              x1="4"
              y1="12"
              x2="136"
              y2="12"
              stroke="currentColor"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
              data-nub="mesh"
            />
          </svg>

          <div className="flex w-full max-w-56 items-center gap-3 rounded-lg border border-foreground/40 bg-card px-3.5 py-2.5 sm:w-auto sm:max-w-none">
            <span className="rounded-md bg-foreground px-1.5 py-0.5 font-mono text-xs font-bold text-background">
              n
            </span>
            <div className="flex flex-col text-left">
              <span className="text-xs font-semibold text-foreground">Mac · Home</span>
              <span className="font-mono text-xs text-muted-foreground">Your vault</span>
            </div>
          </div>

          <svg aria-hidden="true" viewBox="0 0 24 28" className="h-6 w-6 text-muted-foreground sm:hidden">
            <line
              x1="12"
              y1="2"
              x2="12"
              y2="26"
              stroke="currentColor"
              strokeWidth="2"
              data-nub="mesh"
            />
          </svg>

          <svg
            aria-hidden="true"
            viewBox="0 0 140 24"
            className="hidden h-6 flex-1 text-muted-foreground sm:block"
            preserveAspectRatio="none"
          >
            <line
              x1="4"
              y1="12"
              x2="136"
              y2="12"
              stroke="currentColor"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
              data-nub="mesh"
            />
          </svg>

          <div className="flex w-full max-w-56 items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5 sm:w-auto sm:max-w-none">
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-foreground/60" />
            <div className="flex flex-col text-left">
              <span className="text-xs font-semibold text-foreground">VPS</span>
              <span className="font-mono text-xs text-muted-foreground">Always on</span>
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <h2 className="text-lg font-semibold tracking-tight text-foreground">Phone to Mac. Anywhere.</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Message ChatGPT on your phone to search your notes or run tasks straight on your Mac at home — synced
          encrypted across all your devices.
        </p>
      </div>
    </article>
  );
}

function OpenSourceTile() {
  return (
    <a
      href="https://github.com/NubsCarson/nubstack"
      target="_blank"
      rel="noopener noreferrer"
      data-nub="bento"
      onPointerMove={trackSpotlight}
      className="group flex flex-col justify-between gap-6 rounded-xl border border-border p-6 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:col-span-4"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 32 32"
        className="pointer-events-none absolute -right-5 -bottom-5 size-40 -rotate-12 text-foreground opacity-[0.05] transition-transform duration-300 group-hover:scale-105"
      >
        <path
          d="M9 7V25H13.5V15C13.5 13.5 14.5 12.5 16 12.5C17.5 12.5 18.5 13.5 18.5 15V25H23V14C23 10 20.5 8 17.5 8C15.5 8 14 8.8 12.5 10.5V7H9Z"
          fill="currentColor"
        />
      </svg>

      <div className="relative flex items-center justify-between gap-2">
        <span className="rounded-full border border-border bg-secondary px-2.5 py-0.5 font-mono text-xs text-foreground">
          100% MIT
        </span>
        <span
          aria-hidden="true"
          className="font-mono text-base text-muted-foreground transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground"
        >
          ↗
        </span>
      </div>

      <div className="relative flex flex-col gap-1.5">
        <div className="font-mono text-xs text-muted-foreground">github.com/NubsCarson/nubstack</div>
        <h2 className="text-lg font-semibold tracking-tight text-foreground">Free. Yours forever.</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          No cloud lock-in, no subscriptions. Runs on your own hardware and stays 100% open source.
        </p>
      </div>
    </a>
  );
}

export function BentoShowcase() {
  return (
    <section
      aria-label="Core capabilities"
      className="grid w-full grid-cols-1 gap-4 text-left lg:grid-cols-12"
    >
      <CaptureCard />
      <AirgapCard />
      <MeshCard />
      <OpenSourceTile />
    </section>
  );
}
