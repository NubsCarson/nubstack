import type { Policy } from "@nubstack/core";
import type { PointerEvent } from "react";

export const POSTURE_INDICATOR: Readonly<Record<Policy.VaultPosture, string>> = {
  OpenVault: "bg-warn",
  Compartments: "bg-ok",
  Paranoid: "bg-foreground",
};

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
