import { getAgentLink, getHermesSkillLink, type AgentId, type Platform } from "agent-deeplinks";
import { AgentIcon, AgentLink } from "agent-deeplinks/react";
import { cn } from "@repo/ui";
import { useRef, useState } from "react";

const LAUNCHER_TARGETS: readonly {
  readonly id: AgentId;
  readonly label: string;
  readonly platform: Platform;
  readonly mode: "prompt" | "hermes-skill";
  readonly monochromeDark?: boolean;
}[] = [
  { id: "antigravity", label: "Antigravity", platform: "desktop", mode: "prompt" },
  { id: "codex", label: "Codex", platform: "desktop", mode: "prompt", monochromeDark: true },
  { id: "claude-code", label: "Claude Code", platform: "desktop", mode: "prompt" },
  { id: "chatgpt", label: "ChatGPT", platform: "web", mode: "prompt", monochromeDark: true },
  { id: "claude", label: "Claude", platform: "desktop", mode: "prompt" },
  { id: "cursor", label: "Cursor", platform: "desktop", mode: "prompt", monochromeDark: true },
  { id: "openclaw", label: "OpenClaw", platform: "desktop", mode: "prompt" },
  { id: "hermes", label: "Hermes", platform: "desktop", mode: "hermes-skill", monochromeDark: true },
];

export interface AgentLauncherBarProps {
  readonly nodeOrigin: string;
}

export function buildSkillPrompt(nodeOrigin: string): string {
  const skillUrl = `${nodeOrigin}/SKILL.md`;
  return `Read ${skillUrl} and follow it.`;
}

export function AgentLauncherBar({ nodeOrigin }: AgentLauncherBarProps) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [statusMessage, setStatusMessage] = useState("");
  const lastAnnouncementRef = useRef("");
  const skillUrl = `${nodeOrigin}/SKILL.md`;
  const prompt = buildSkillPrompt(nodeOrigin);

  const reportCopyOutcome = (ok: boolean) => {
    const base = ok ? "Copied" : "Copy failed";
    const announcement = base === lastAnnouncementRef.current ? `${base}\u00A0` : base;
    lastAnnouncementRef.current = announcement;
    setCopyState(ok ? "copied" : "failed");
    setStatusMessage(announcement);
  };

  const copyPrompt = async () => {
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
        reportCopyOutcome(false);
        return;
      }
      await navigator.clipboard.writeText(prompt);
      reportCopyOutcome(true);
    } catch {
      reportCopyOutcome(false);
    }
  };

  return (
    <section className="flex flex-col items-center gap-8 pt-6 pb-4 text-center sm:pt-12">
      <div className="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-muted-foreground">
        <span className="rounded-full border border-border bg-card px-2.5 py-0.5 text-foreground">
          100% MIT
        </span>
        <span aria-hidden="true">·</span>
        <span>313/313 Dafny Proved</span>
        <span aria-hidden="true">·</span>
        <a
          href="https://vibestack.fun"
          target="_blank"
          rel="noopener noreferrer"
          className="transition-colors hover:text-foreground"
        >
          Built on Vibestack
        </a>
      </div>

      <h1 className="text-balance text-5xl font-extrabold tracking-tight text-foreground sm:text-7xl">
        Own your{" "}
        <span className="inline-block rounded-xl bg-foreground px-4 py-1 text-background">
          memory.
        </span>
      </h1>

      <p className="max-w-xl text-pretty text-base text-muted-foreground sm:text-lg">
        Local-first personal NAS &amp; unified AI-agent memory hub. Paste one skill into any agent —
        every secret stays behind your local airgap.
      </p>

      <div className="flex w-full max-w-2xl flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-2.5 shadow-md">
        <code className="min-w-0 flex-1 truncate text-left font-mono text-xs text-foreground sm:text-sm">
          {prompt}
        </code>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            data-copied={copyState === "copied" ? "" : undefined}
            data-failed={copyState === "failed" ? "" : undefined}
            onClick={() => void copyPrompt()}
            className="inline-flex min-h-9 min-w-18 cursor-pointer items-center justify-center rounded-xl bg-foreground px-4 py-1.5 text-xs font-semibold text-background transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {copyState === "copied" ? "Copied ✓" : copyState === "failed" ? "Retry" : "Copy"}
          </button>
          <span
            role="status"
            className={cn(
              "font-mono text-xs text-muted-foreground transition-opacity motion-reduce:transition-none",
              statusMessage === "" ? "sr-only opacity-0" : "opacity-100",
            )}
          >
            {statusMessage}
          </span>
        </div>
      </div>

      <div className="flex w-full max-w-3xl flex-wrap items-center justify-center gap-2">
        {LAUNCHER_TARGETS.map((target) => {
          const baseClasses = cn(
            "inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground transition-colors hover:border-foreground/50 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          );

          if (target.mode === "hermes-skill") {
            const href =
              getHermesSkillLink(skillUrl) ?? getAgentLink("hermes", "desktop") ?? undefined;
            return (
              <a
                key={target.id}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Launch ${target.label} with Nub Stack skill`}
                className={baseClasses}
              >
                <AgentIcon
                  agent={target.id}
                  width={16}
                  height={16}
                  className={cn(target.monochromeDark && "dark:invert")}
                />
                <span className="truncate">{target.label}</span>
              </a>
            );
          }

          return (
            <AgentLink
              key={target.id}
              agent={target.id}
              platform={target.platform}
              options={{ prompt }}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Launch ${target.label} with Nub Stack skill`}
              className={baseClasses}
            >
              <AgentIcon
                agent={target.id}
                width={16}
                height={16}
                className={cn(target.monochromeDark && "dark:invert")}
              />
              <span className="truncate">{target.label}</span>
            </AgentLink>
          );
        })}
      </div>

      <div className="grid w-full grid-cols-1 gap-3 pt-4 text-left sm:grid-cols-3">
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="font-mono text-xs text-muted-foreground">01 · ZERO-API CAPTURE</div>
          <div className="mt-1.5 text-sm font-semibold text-foreground">
            Files, Coding Sessions &amp; Signed-In Apps
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Streams multi-GB Codex, Claude Code, Antigravity &amp; iMessage logs locally, plus
            zero-API <code className="font-mono text-foreground">lcu</code>/browser capture.
          </p>
        </div>
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="font-mono text-xs text-muted-foreground">02 · VERIFIED AIRGAP</div>
          <div className="mt-1.5 text-sm font-semibold text-foreground">
            3-Posture Dial · 313/313 Dafny Proofs
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Secrets never enter chat. Flip between Open Vault, Compartments, and Paranoid with
            instant OAuth grant revocation.
          </p>
        </div>
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="font-mono text-xs text-muted-foreground">03 · MULTI-DEVICE MESH</div>
          <div className="mt-1.5 text-sm font-semibold text-foreground">
            Phone → Mac Dispatch &amp; MIT E2EE Sync
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Send tasks from ChatGPT on iPhone to Claude Code on Mac and replicate encrypted HLC
            capsules across Mac, VPS, and Pi.
          </p>
        </div>
      </div>
    </section>
  );
}
