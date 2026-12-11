import { defineCommand } from "../runner.ts";
import {
  generateSelfSignedLanCert,
  inspectTlsCertificate,
  provisionTailscaleCert,
  resolveTlsPaths,
} from "../tls-helper.ts";
import { resolveDataDir, splitCsv } from "../vault-context.ts";

export const tlsCommand = defineCommand({
  name: "tls",
  summary: "Zero-EGPL MIT LAN HTTPS / TLS certificate helper (local self-signed SAN cert or Tailscale MagicDNS cert)",
  usage: "nubstack tls <status|self-signed|tailscale> [--data-dir <dir>] [--hosts <csv>] [--ips <csv>] [--days <n>] [--domain <fqdn>] [--cert <path>] [--key <path>] [--force] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Vault data directory (default ~/.nubstack)" },
    cert: { kind: "string", description: "Custom certificate PEM output/inspect path" },
    key: { kind: "string", description: "Custom private key PEM output/inspect path (0600 enforced)" },
    hosts: { kind: "string", description: "Additional DNS Subject Alternative Names (CSV)" },
    ips: { kind: "string", description: "Additional IP Subject Alternative Names (CSV)" },
    days: { kind: "string", description: "Self-signed certificate validity in days (1..825, default 365)" },
    domain: { kind: "string", description: "Explicit Tailscale MagicDNS FQDN for `tls tailscale`" },
    "tailscale-bin": { kind: "string", description: "Optional tailscale binary path override" },
    force: { kind: "boolean", description: "Overwrite existing certificate and private key files" },
  },
  run: ({ flags, positionals }, ctx) => {
    const action = (positionals[0] ?? "status").toLowerCase();
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);
    const paths = resolveTlsPaths(dataDir, flags.cert, flags.key);

    switch (action) {
      case "status": {
        const info = inspectTlsCertificate(paths.certPath, paths.keyPath, "status");
        return {
          ok: true,
          data: info,
          lines: [
            `TLS status (${paths.certPath}):`,
            `  cert: ${info.certExists ? "present" : "missing"}  key: ${info.keyExists ? `present (${info.keyModeOctal ?? "?"})` : "missing"}  secureKeyMode: ${String(info.keyPermissionsSecure)}`,
            ...(info.subject ? [`  subject: ${info.subject}`] : []),
            ...(info.subjectAltName ? [`  SANs: ${info.subjectAltName}`] : []),
            ...(info.validTo ? [`  validTo: ${info.validTo} (${String(info.daysRemaining ?? 0)}d remaining)`] : []),
            ...info.warnings.map((w) => `  warning: ${w}`),
            ...info.instructions.map((line) => `  next: ${line}`),
          ],
        };
      }
      case "self-signed":
      case "generate": {
        const parsedDays = flags.days !== undefined ? Number.parseInt(flags.days, 10) : 365;
        if (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > 825) {
          return {
            ok: false,
            exitCode: 2,
            message: "--days must be an integer between 1 and 825.",
          };
        }
        const info = generateSelfSignedLanCert({
          dataDir,
          ...(flags.cert ? { certPath: flags.cert } : {}),
          ...(flags.key ? { keyPath: flags.key } : {}),
          hosts: splitCsv(flags.hosts),
          ips: splitCsv(flags.ips),
          days: parsedDays,
          force: Boolean(flags.force),
        });
        return {
          ok: true,
          data: info,
          lines: [
            `Generated local self-signed SAN TLS certificate at ${info.certPath} (key mode ${info.keyModeOctal ?? "0600"})`,
            ...(info.subjectAltName ? [`  SANs: ${info.subjectAltName}`] : []),
            ...(info.fingerprint256 ? [`  SHA-256: ${info.fingerprint256}`] : []),
            ...info.instructions.map((line) => `  next: ${line}`),
          ],
        };
      }
      case "tailscale": {
        try {
          const info = provisionTailscaleCert({
            dataDir,
            ...(flags.domain ? { domain: flags.domain } : {}),
            ...(flags.cert ? { certPath: flags.cert } : {}),
            ...(flags.key ? { keyPath: flags.key } : {}),
            ...(flags["tailscale-bin"] ? { tailscaleBin: flags["tailscale-bin"] } : {}),
          });
          return {
            ok: true,
            data: info,
            lines: [
              `Provisioned Tailscale TLS certificate for ${info.domain} at ${info.certPath} (key mode ${info.keyModeOctal ?? "0600"})`,
              ...info.instructions.map((line) => `  next: ${line}`),
            ],
          };
        } catch (error: unknown) {
          const detail = error instanceof Error ? error.message : String(error);
          return {
            ok: false,
            exitCode: 1,
            message: `${detail} (To generate a local LAN SAN certificate instead, run \`nubstack tls self-signed\`.)`,
          };
        }
      }
      default:
        return {
          ok: false,
          exitCode: 2,
          message: `Unknown tls action "${action}". Use status, self-signed, or tailscale.`,
        };
    }
  },
});
