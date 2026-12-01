// spec/policy/index.md, "Story: Protect credentials and enforce three vault security postures"; spec/projection/index.md, "Story: Draft PII-scrubbed projection capsules without exposing raw vault items"
import { always } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";

export * from "@antithesishq/bombadil/browser/defaults";

const bodyText = extract((state) => state.document.body?.innerText ?? "");

const launcherCount = extract(
  (state) => state.document.querySelectorAll('a[aria-label*="with Nub Stack skill"]').length,
);

const homeHref = extract(
  (state) => state.document.querySelector('a[aria-label="Nub Stack Home"]')?.getAttribute("href") ?? "",
);

export const homeBrandAlwaysLinksToRoot = always(() => homeHref.current === "/");

export const allEightAgentLaunchersStayVisible = always(() => launcherCount.current === 8);

export const zeroMockDataLeaksToPublicLanding = always(
  () =>
    !bodyText.current.includes("Sandbox Mode") &&
    !bodyText.current.includes("ElizaOS · iPhone") &&
    !bodyText.current.includes("cred-imessage-ro") &&
    !bodyText.current.includes("mk-mac-enclave-01") &&
    !bodyText.current.includes("shawmakesmagic"),
);
