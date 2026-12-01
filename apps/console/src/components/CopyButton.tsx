import { cn } from "@repo/ui";
import { useRef, useState } from "react";

export interface CopyButtonProps {
  readonly text: string;
  readonly variant?: "primary" | "subtle";
}

export function CopyButton({ text, variant = "primary" }: CopyButtonProps) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [copyCycle, setCopyCycle] = useState(0);
  const [statusMessage, setStatusMessage] = useState("");
  const lastAnnouncementRef = useRef("");

  const reportCopyOutcome = (ok: boolean) => {
    const base = ok ? "Copied" : "Copy failed";
    const announcement = base === lastAnnouncementRef.current ? `${base}\u00A0` : base;
    lastAnnouncementRef.current = announcement;
    setCopyCycle((n) => n + 1);
    setCopyState(ok ? "copied" : "failed");
    setStatusMessage(announcement);
  };

  const handleCopy = async () => {
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
        reportCopyOutcome(false);
        return;
      }
      await navigator.clipboard.writeText(text);
      reportCopyOutcome(true);
    } catch {
      reportCopyOutcome(false);
    }
  };

  const resetFeedback = () => {
    setCopyState("idle");
    setStatusMessage("");
  };

  return (
    <span className="inline-flex shrink-0 items-center">
      <button
        type="button"
        data-nub="press"
        data-copied={copyState === "copied" ? "" : undefined}
        data-failed={copyState === "failed" ? "" : undefined}
        onClick={() => void handleCopy()}
        className={cn(
          "inline-flex cursor-pointer items-center justify-center font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          variant === "primary"
            ? "min-h-9 min-w-24 rounded-lg px-4 py-1.5 text-xs"
            : "min-h-7 min-w-20 rounded-md border px-2.5 py-1 font-mono text-xs",
          copyState === "copied"
            ? variant === "primary"
              ? "bg-ok text-background"
              : "border-ok/40 bg-ok/15 text-ok"
            : copyState === "failed"
              ? variant === "primary"
                ? "bg-destructive text-destructive-foreground"
                : "border-destructive/40 bg-destructive/15 text-destructive"
              : variant === "primary"
                ? "bg-foreground text-background hover:opacity-90"
                : "border-border bg-card text-foreground transition-colors hover:border-foreground/40",
        )}
      >
        {copyState === "idle" ? (
          "Copy"
        ) : (
          <span key={copyCycle} data-nub="copy-timer" onAnimationEnd={resetFeedback}>
            {copyState === "copied" ? "Copied ✓" : "Copy failed"}
          </span>
        )}
      </button>
      <span role="status" className="sr-only">
        {statusMessage}
      </span>
    </span>
  );
}
