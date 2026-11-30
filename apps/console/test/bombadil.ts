// spec/policy/index.md, "Story: Protect credentials and enforce three vault security postures"; spec/projection/index.md, "Story: Draft PII-scrubbed projection capsules without exposing raw vault items"
import { always } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";

export * from "@antithesishq/bombadil/browser/defaults";

const postureLabel = extract((state) => {
  const output = state.document.querySelector('output[aria-label="Active posture"]');
  return output?.textContent ?? "";
});

const bodyText = extract((state) => state.document.body?.innerText ?? "");

const launcherCount = extract(
  (state) => state.document.querySelectorAll('a[aria-label*="with Nub Stack skill"]').length,
);

export const postureAlwaysValid = always(
  () =>
    postureLabel.current.includes("OpenVault") ||
    postureLabel.current.includes("Compartments") ||
    postureLabel.current.includes("Paranoid"),
);

export const sealedSecretsNeverLeakToDom = always(
  () =>
    !bodyText.current.includes("sealed-local-hardware-enclave-key") &&
    !bodyText.current.includes("sealed-imessage-read-cursor") &&
    !bodyText.current.includes("sealed-discord-read-token") &&
    !bodyText.current.includes("sealed-fastmail-imap-token") &&
    !bodyText.current.includes("private-vault-context-never-disclosed"),
);

export const allEightAgentLaunchersStayVisible = always(() => launcherCount.current === 8);
