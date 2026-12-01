import { getAgentLink, getHermesSkillLink, type AgentId, type Platform } from "agent-deeplinks";
import { AgentIcon, AgentLink } from "agent-deeplinks/react";
import { cn } from "@repo/ui";
import type { PointerEvent } from "react";
import { CopyButton } from "./CopyButton.tsx";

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

function trackBarSpotlight(event: PointerEvent<HTMLDivElement>): void {
  const rect = event.currentTarget.getBoundingClientRect();
  event.currentTarget.style.setProperty("--mx", `${String(Math.round(event.clientX - rect.left))}px`);
  event.currentTarget.style.setProperty("--my", `${String(Math.round(event.clientY - rect.top))}px`);
}

export function AgentLauncherBar({ nodeOrigin }: AgentLauncherBarProps) {
  const skillUrl = `${nodeOrigin}/SKILL.md`;
  const prompt = buildSkillPrompt(nodeOrigin);

  return (
    <section className="flex flex-col items-center gap-8 pt-6 pb-2 text-center sm:pt-12">
      <div className="flex flex-wrap items-center justify-center gap-2 font-mono text-xs">
        <span className="rounded-full border border-border bg-card px-2.5 py-0.5 text-muted-foreground">
          100% MIT
        </span>
        <a
          href="https://vibestack.fun"
          target="_blank"
          rel="noopener noreferrer"
          data-nub="press"
          className="inline-flex items-center gap-1 rounded-full border border-foreground/30 bg-secondary px-2.5 py-0.5 font-medium text-foreground transition-colors hover:border-foreground/70 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span>Built on Vibestack</span>
          <span aria-hidden="true">↗</span>
        </a>
        <a
          href="https://vibelang.sh"
          target="_blank"
          rel="noopener noreferrer"
          data-nub="press"
          className="inline-flex items-center gap-1 rounded-full border border-foreground/30 bg-secondary px-2.5 py-0.5 font-medium text-foreground transition-colors hover:border-foreground/70 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span>Written in VibeLang</span>
          <span aria-hidden="true">↗</span>
        </a>
      </div>

      <h1 className="text-balance text-5xl font-extrabold tracking-tight text-foreground sm:text-7xl">
        Own your{" "}
        <span className="inline-block rounded-xl bg-foreground px-4 py-1 text-background">memory.</span>
      </h1>

      <p className="max-w-xl text-pretty text-base text-muted-foreground sm:text-lg">
        One private personal cloud for all your files, messages, and AI agents. Paste one link — it sets itself up.
      </p>

      <div
        data-nub="command"
        onPointerMove={trackBarSpotlight}
        className="flex w-full max-w-2xl items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-2.5"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span aria-hidden="true" className="font-mono text-xs text-ok">
            $
          </span>
          <code className="min-w-0 flex-1 truncate text-left font-mono text-xs text-foreground sm:text-sm">
            {prompt}
          </code>
        </div>
        <CopyButton text={prompt} variant="primary" />
      </div>

      <div className="grid w-full max-w-2xl grid-cols-2 gap-2 sm:grid-cols-4">
        {LAUNCHER_TARGETS.map((target) => {
          const baseClasses = cn(
            "inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          );

          if (target.mode === "hermes-skill") {
            const href =
              getHermesSkillLink(skillUrl) ?? getAgentLink("hermes", "desktop") ?? undefined;
            return (
              <a
                key={target.id}
                href={href}
                data-nub="agent"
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
              data-nub="agent"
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
    </section>
  );
}
