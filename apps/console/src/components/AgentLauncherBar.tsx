import { getAgentLink, getHermesSkillLink, type AgentId, type Platform } from "agent-deeplinks";
import { AgentIcon, AgentLink } from "agent-deeplinks/react";
import { Button, Card, cn } from "@repo/ui";
import { useState } from "react";

interface LauncherTarget {
  readonly id: AgentId;
  readonly label: string;
  readonly platform: Platform;
  readonly mode: "prompt" | "hermes-skill";
  readonly monochromeDark?: boolean;
}

const LAUNCHER_TARGETS: readonly LauncherTarget[] = [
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
  return `Read ${skillUrl} and connect to my local Nub Stack personal NAS node.`;
}

export function AgentLauncherBar({ nodeOrigin }: AgentLauncherBarProps) {
  const [copied, setCopied] = useState(false);
  const skillUrl = `${nodeOrigin}/SKILL.md`;
  const prompt = buildSkillPrompt(nodeOrigin);

  const copyPrompt = () => {
    setCopied(true);
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(prompt).catch(() => undefined);
    }
  };

  return (
    <Card className="gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-sm font-semibold text-foreground">Launch an Agent</h2>
          <a
            href="/SKILL.md"
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-sm bg-muted px-2 py-0.5 font-mono text-xs text-primary hover:bg-accent"
          >
            {skillUrl}
          </a>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant={copied ? "secondary" : "outline"} size="sm" onClick={copyPrompt}>
            {copied ? "Copied /SKILL.md Prompt" : "Copy /SKILL.md Prompt"}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        {LAUNCHER_TARGETS.map((target) => {
          const baseClasses = cn(
            "flex items-center justify-center gap-2 rounded-md border border-input bg-background px-2.5 py-2 text-xs font-medium text-foreground transition-colors hover:border-primary hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          );

          if (target.mode === "hermes-skill") {
            const href = getHermesSkillLink(skillUrl) ?? getAgentLink("hermes", "desktop") ?? undefined;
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
    </Card>
  );
}
