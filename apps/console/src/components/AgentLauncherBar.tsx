import { getAgentLink, getHermesSkillLink, type AgentId, type Platform } from "agent-deeplinks";
import { AgentIcon, AgentLink } from "agent-deeplinks/react";
import { Card, cn } from "@repo/ui";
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
    <Card className="gap-5 p-6 sm:p-8">
      <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-4 text-center">
        <div className="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-muted-foreground">
          <span className="rounded-sm bg-muted px-2 py-0.5 text-foreground">100% MIT</span>
          <span aria-hidden>·</span>
          <span>313/313 Dafny Proved</span>
          <span aria-hidden>·</span>
          <span>Node 26 SQLite + OAuth 2.1 MCP</span>
        </div>

        <h2 className="text-balance text-3xl font-bold tracking-tight text-foreground sm:text-5xl">
          Own your{" "}
          <span className="inline-block rounded-lg bg-foreground px-3 py-0.5 text-background">
            memory.
          </span>
        </h2>

        <p className="max-w-xl text-pretty text-sm text-muted-foreground sm:text-base">
          Your local-first personal NAS &amp; unified AI-agent memory hub — paste one skill into any
          agent and keep every secret behind your local airgap.
        </p>

        <div className="flex w-full max-w-2xl flex-wrap items-center justify-between gap-2 rounded-xl border border-input bg-background px-3 py-2 shadow-sm">
          <code className="min-w-0 flex-1 truncate text-left font-mono text-xs text-foreground sm:text-sm">
            {prompt}
          </code>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              data-copied={copyState === "copied" ? "" : undefined}
              data-failed={copyState === "failed" ? "" : undefined}
              onClick={() => void copyPrompt()}
              className="inline-flex min-h-8 min-w-16 cursor-pointer items-center justify-center rounded-lg bg-foreground px-3.5 py-1.5 text-xs font-semibold text-background transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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

        <div className="flex w-full flex-wrap items-center justify-center gap-2">
          {LAUNCHER_TARGETS.map((target) => {
            const baseClasses = cn(
              "inline-flex items-center justify-center gap-2 rounded-lg border border-input bg-background px-3 py-2 text-xs font-medium text-foreground transition-colors hover:border-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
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

        <div className="flex flex-wrap items-center justify-center gap-4 text-xs text-muted-foreground">
          <a
            href="/SKILL.md"
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono underline-offset-4 hover:text-foreground hover:underline"
          >
            {skillUrl}
          </a>
          <span aria-hidden>·</span>
          <a
            href="https://github.com/NubsCarson/nubstack"
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono underline-offset-4 hover:text-foreground hover:underline"
          >
            github.com/NubsCarson/nubstack
          </a>
        </div>
      </div>
    </Card>
  );
}
