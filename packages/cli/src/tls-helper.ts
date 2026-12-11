import { execFileSync } from "node:child_process";
import { randomBytes, X509Certificate } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

export interface TlsPaths {
  readonly tlsDir: string;
  readonly certPath: string;
  readonly keyPath: string;
}

export interface TlsSanList {
  readonly commonName: string;
  readonly dnsNames: readonly string[];
  readonly ipAddresses: readonly string[];
}

export interface TlsCertificateInfo {
  readonly certPath: string;
  readonly keyPath: string;
  readonly certExists: boolean;
  readonly keyExists: boolean;
  readonly keyModeOctal?: string;
  readonly keyPermissionsSecure: boolean;
  readonly subject?: string;
  readonly issuer?: string;
  readonly subjectAltName?: string;
  readonly fingerprint256?: string;
  readonly validFrom?: string;
  readonly validTo?: string;
  readonly daysRemaining?: number;
  readonly expired?: boolean;
  readonly selfSigned?: boolean;
  readonly warnings: readonly string[];
  readonly instructions: readonly string[];
}

export interface TlsKeypair {
  readonly certPath: string;
  readonly keyPath: string;
  readonly certPem: string;
  readonly keyPem: string;
  readonly keyModeOctal: string;
  readonly keyPermissionsSecure: boolean;
  readonly warnings: readonly string[];
}

export type ExecCommandFn = (bin: string, args: readonly string[]) => string;

function defaultExecCommand(bin: string, args: readonly string[]): string {
  return execFileSync(bin, [...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 30_000,
  });
}

export function isValidDnsSan(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 253) {
    return false;
  }
  if (/[\r\n\0,\s]/.test(trimmed) || trimmed.startsWith("-")) {
    return false;
  }
  return /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(trimmed);
}

export function isValidIpSan(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /[\r\n\0,\s]/.test(trimmed)) {
    return false;
  }
  return net.isIP(trimmed) !== 0;
}

export function resolveTlsPaths(
  dataDir: string,
  certFlag?: string,
  keyFlag?: string,
): TlsPaths {
  const tlsDir = path.join(dataDir, "tls");
  const certPath = certFlag ? path.resolve(certFlag) : path.join(tlsDir, "server.crt");
  const keyPath = keyFlag ? path.resolve(keyFlag) : path.join(tlsDir, "server.key");
  return { tlsDir, certPath, keyPath };
}

export function collectDefaultLanSans(
  extraHosts: readonly string[] = [],
  extraIps: readonly string[] = [],
): TlsSanList {
  const dnsSet = new Set<string>(["localhost"]);
  const rawHost = os.hostname().trim().toLowerCase();
  if (isValidDnsSan(rawHost)) {
    dnsSet.add(rawHost);
    const shortHost = rawHost.replace(/\.local$/i, "");
    if (isValidDnsSan(`${shortHost}.local`)) {
      dnsSet.add(`${shortHost}.local`);
    }
  }
  for (const host of extraHosts) {
    const cleaned = host.trim().toLowerCase().replace(/\.$/, "");
    if (!isValidDnsSan(cleaned)) {
      throw new Error(`Invalid DNS SAN hostname "${host}"`);
    }
    dnsSet.add(cleaned);
  }

  const ipSet = new Set<string>(["127.0.0.1", "::1"]);
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const iface of entries ?? []) {
      if (!iface.internal && iface.family === "IPv4" && isValidIpSan(iface.address)) {
        ipSet.add(iface.address);
      }
    }
  }
  for (const ip of extraIps) {
    const cleaned = ip.trim();
    if (!isValidIpSan(cleaned)) {
      throw new Error(`Invalid IP SAN address "${ip}"`);
    }
    ipSet.add(cleaned);
  }

  const dnsNames = [...dnsSet];
  const ipAddresses = [...ipSet];
  const commonName = extraHosts[0]?.trim().toLowerCase().replace(/\.$/, "") || "localhost";
  return { commonName, dnsNames, ipAddresses };
}

export function buildOpenSslSanConfig(sans: TlsSanList): string {
  if (!isValidDnsSan(sans.commonName)) {
    throw new Error(`Invalid certificate Common Name "${sans.commonName}"`);
  }
  const altLines: string[] = [];
  sans.dnsNames.forEach((dns, index) => {
    if (!isValidDnsSan(dns)) {
      throw new Error(`Invalid DNS SAN "${dns}"`);
    }
    altLines.push(`DNS.${String(index + 1)} = ${dns}`);
  });
  sans.ipAddresses.forEach((ip, index) => {
    if (!isValidIpSan(ip)) {
      throw new Error(`Invalid IP SAN "${ip}"`);
    }
    altLines.push(`IP.${String(index + 1)} = ${ip}`);
  });
  return [
    "[req]",
    "default_bits = 2048",
    "prompt = no",
    "default_md = sha256",
    "x509_extensions = v3_req",
    "distinguished_name = dn",
    "",
    "[dn]",
    `CN = ${sans.commonName}`,
    "O = nubstack local LAN TLS",
    "",
    "[v3_req]",
    "basicConstraints = CA:FALSE",
    "keyUsage = critical, digitalSignature, keyEncipherment",
    "extendedKeyUsage = serverAuth",
    "subjectAltName = @alt_names",
    "",
    "[alt_names]",
    ...altLines,
    "",
  ].join("\n");
}

export function buildTlsInstructions(
  mode: "self-signed" | "tailscale" | "status",
  certPath: string,
  keyPath: string,
  primaryHost = "localhost",
): readonly string[] {
  const serveCmd = `nubstack serve --tls --tls-cert "${certPath}" --tls-key "${keyPath}" --issuer https://${primaryHost}:4180`;
  if (mode === "tailscale") {
    return [
      `Start HTTPS MCP & Console server: ${serveCmd}`,
      `Or proxy via Tailscale Serve on 443: tailscale serve --https=443 https+insecure://127.0.0.1:4180 (or HTTP loopback)`,
      `Connect ChatGPT / Claude Mobile Remote MCP to: https://${primaryHost}/mcp`,
    ];
  }
  return [
    `Start LAN HTTPS server: ${serveCmd}`,
    `Trust on macOS Keychain: sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain "${certPath}"`,
    `Trust in Node/CLI clients: NODE_EXTRA_CA_CERTS="${certPath}" curl --cacert "${certPath}" https://127.0.0.1:4180/health`,
    `For trusted public CA certs on iPhone/ChatGPT Mobile, run: nubstack tls tailscale`,
  ];
}

function formatOctalMode(mode: number): string {
  return `0${(mode & 0o777).toString(8).padStart(3, "0")}`;
}

export function enforceTlsFilePermissions(certPath: string, keyPath: string): void {
  if (fs.existsSync(keyPath)) {
    fs.chmodSync(keyPath, 0o600);
  }
  if (fs.existsSync(certPath)) {
    fs.chmodSync(certPath, 0o644);
  }
}

export function inspectTlsCertificate(
  certPath: string,
  keyPath: string,
  mode: "self-signed" | "tailscale" | "status" = "status",
): TlsCertificateInfo {
  const certExists = fs.existsSync(certPath);
  const keyExists = fs.existsSync(keyPath);
  const warnings: string[] = [];

  if (!certExists) {
    warnings.push(`Certificate file not found at ${certPath}`);
  }
  if (!keyExists) {
    warnings.push(`Private key file not found at ${keyPath}`);
  }

  let keyModeOctal: string | undefined;
  let keyPermissionsSecure = false;
  if (keyExists) {
    const stat = fs.statSync(keyPath);
    keyModeOctal = formatOctalMode(stat.mode);
    keyPermissionsSecure = (stat.mode & 0o077) === 0;
    if (!keyPermissionsSecure) {
      warnings.push(`Private key ${keyPath} has overly broad permissions (${keyModeOctal}); run chmod 0600 "${keyPath}"`);
    }
  }

  if (!certExists) {
    return {
      certPath,
      keyPath,
      certExists,
      keyExists,
      ...(keyModeOctal !== undefined ? { keyModeOctal } : {}),
      keyPermissionsSecure,
      warnings,
      instructions: [
        "Generate a local LAN SAN certificate: nubstack tls self-signed",
        "Or provision a Tailscale MagicDNS certificate: nubstack tls tailscale",
      ],
    };
  }

  const certPem = fs.readFileSync(certPath, "utf8");
  const parsed = new X509Certificate(certPem);
  const validToMs = Date.parse(parsed.validTo);
  const daysRemaining = Number.isFinite(validToMs)
    ? Math.floor((validToMs - Date.now()) / 86_400_000)
    : undefined;
  const expired = daysRemaining !== undefined && daysRemaining < 0;
  if (expired) {
    warnings.push("TLS certificate is expired; regenerate with `nubstack tls self-signed --force` or `nubstack tls tailscale`");
  } else if (daysRemaining !== undefined && daysRemaining <= 14) {
    warnings.push(`TLS certificate expires in ${String(daysRemaining)} day(s)`);
  }

  const cnMatch = /CN=([^\n,]+)/.exec(parsed.subject);
  const primaryHost = cnMatch?.[1]?.trim() || "localhost";
  const selfSigned = parsed.subject === parsed.issuer;

  return {
    certPath,
    keyPath,
    certExists,
    keyExists,
    ...(keyModeOctal !== undefined ? { keyModeOctal } : {}),
    keyPermissionsSecure,
    subject: parsed.subject,
    issuer: parsed.issuer,
    ...(parsed.subjectAltName ? { subjectAltName: parsed.subjectAltName } : {}),
    fingerprint256: parsed.fingerprint256,
    validFrom: parsed.validFrom,
    validTo: parsed.validTo,
    ...(daysRemaining !== undefined ? { daysRemaining } : {}),
    expired,
    selfSigned,
    warnings,
    instructions: buildTlsInstructions(mode, certPath, keyPath, primaryHost),
  };
}

export interface GenerateSelfSignedCertOptions {
  readonly dataDir: string;
  readonly certPath?: string;
  readonly keyPath?: string;
  readonly hosts?: readonly string[];
  readonly ips?: readonly string[];
  readonly days?: number;
  readonly force?: boolean;
  readonly opensslBin?: string;
  readonly execCmd?: ExecCommandFn;
}

export function generateSelfSignedLanCert(options: GenerateSelfSignedCertOptions): TlsCertificateInfo {
  const { certPath, keyPath } = resolveTlsPaths(options.dataDir, options.certPath, options.keyPath);
  if (!options.force && (fs.existsSync(certPath) || fs.existsSync(keyPath))) {
    throw new Error(
      `TLS certificate or key already exists at ${certPath}. Pass --force to overwrite.`,
    );
  }
  const days = options.days ?? 365;
  if (!Number.isInteger(days) || days < 1 || days > 825) {
    throw new Error("--days must be an integer between 1 and 825");
  }

  const sans = collectDefaultLanSans(options.hosts ?? [], options.ips ?? []);
  const opensslConfig = buildOpenSslSanConfig(sans);
  const certDir = path.dirname(certPath);
  const keyDir = path.dirname(keyPath);
  fs.mkdirSync(certDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(keyDir, { recursive: true, mode: 0o700 });

  const suffix = randomBytes(8).toString("hex");
  const tmpConf = path.join(certDir, `.openssl-${suffix}.cnf`);
  const tmpCert = path.join(certDir, `.server-${suffix}.crt.tmp`);
  const tmpKey = path.join(keyDir, `.server-${suffix}.key.tmp`);
  const execCmd = options.execCmd ?? defaultExecCommand;
  const opensslBin = options.opensslBin ?? "openssl";

  try {
    fs.writeFileSync(tmpConf, opensslConfig, { encoding: "utf8", mode: 0o600 });
    execCmd(opensslBin, [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-sha256",
      "-nodes",
      "-days",
      String(days),
      "-keyout",
      tmpKey,
      "-out",
      tmpCert,
      "-config",
      tmpConf,
    ]);
    fs.chmodSync(tmpKey, 0o600);
    fs.chmodSync(tmpCert, 0o644);
    fs.renameSync(tmpKey, keyPath);
    fs.renameSync(tmpCert, certPath);
    enforceTlsFilePermissions(certPath, keyPath);
  } finally {
    for (const tempFile of [tmpConf, tmpCert, tmpKey]) {
      if (fs.existsSync(tempFile)) {
        fs.rmSync(tempFile, { force: true });
      }
    }
  }

  return inspectTlsCertificate(certPath, keyPath, "self-signed");
}

export interface ProvisionTailscaleCertOptions {
  readonly dataDir: string;
  readonly domain?: string;
  readonly certPath?: string;
  readonly keyPath?: string;
  readonly tailscaleBin?: string;
  readonly execCmd?: ExecCommandFn;
}

export function detectTailscaleDomain(
  tailscaleBin = "tailscale",
  execCmd: ExecCommandFn = defaultExecCommand,
): string | undefined {
  const raw = execCmd(tailscaleBin, ["status", "--json"]);
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return undefined;
  }
  const selfNode = (parsed as { readonly Self?: unknown }).Self;
  if (typeof selfNode !== "object" || selfNode === null || Array.isArray(selfNode)) {
    return undefined;
  }
  const dnsName = (selfNode as { readonly DNSName?: unknown }).DNSName;
  if (typeof dnsName !== "string") {
    return undefined;
  }
  const cleaned = dnsName.trim().replace(/\.$/, "").toLowerCase();
  return isValidDnsSan(cleaned) && cleaned.includes(".") ? cleaned : undefined;
}

export function provisionTailscaleCert(options: ProvisionTailscaleCertOptions): TlsCertificateInfo & {
  readonly domain: string;
} {
  const { certPath, keyPath } = resolveTlsPaths(options.dataDir, options.certPath, options.keyPath);
  const execCmd = options.execCmd ?? defaultExecCommand;
  const tailscaleBin = options.tailscaleBin ?? "tailscale";

  let domain = options.domain?.trim().replace(/\.$/, "").toLowerCase();
  if (domain !== undefined && domain.length > 0) {
    if (!isValidDnsSan(domain) || !domain.includes(".")) {
      throw new Error(`Invalid Tailscale MagicDNS domain "${options.domain ?? ""}"`);
    }
  } else {
    domain = detectTailscaleDomain(tailscaleBin, execCmd);
    if (!domain) {
      throw new Error(
        "Unable to detect Tailscale MagicDNS hostname from `tailscale status --json`. Enable MagicDNS + HTTPS Certificates in Tailscale Admin or pass --domain <node.tailnet.ts.net>.",
      );
    }
  }

  fs.mkdirSync(path.dirname(certPath), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.dirname(keyPath), { recursive: true, mode: 0o700 });

  execCmd(tailscaleBin, [
    "cert",
    "--cert-file",
    certPath,
    "--key-file",
    keyPath,
    domain,
  ]);
  enforceTlsFilePermissions(certPath, keyPath);

  const info = inspectTlsCertificate(certPath, keyPath, "tailscale");
  return {
    ...info,
    domain,
  };
}

export function loadTlsKeypair(certPath: string, keyPath: string): TlsKeypair {
  if (!fs.existsSync(certPath) || !fs.existsSync(keyPath)) {
    throw new Error(
      `TLS certificate or key not found (${certPath}, ${keyPath}). Run \`nubstack tls self-signed\` or \`nubstack tls tailscale\`, or pass --tls-self-signed to \`nubstack serve\`.`,
    );
  }
  const certPem = fs.readFileSync(certPath, "utf8");
  const keyPem = fs.readFileSync(keyPath, "utf8");
  if (!certPem.includes("BEGIN CERTIFICATE")) {
    throw new Error(`Invalid PEM certificate at ${certPath}`);
  }
  if (!/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(keyPem)) {
    throw new Error(`Invalid PEM private key at ${keyPath}`);
  }
  new X509Certificate(certPem);
  const stat = fs.statSync(keyPath);
  const keyModeOctal = formatOctalMode(stat.mode);
  const keyPermissionsSecure = (stat.mode & 0o077) === 0;
  const warnings = keyPermissionsSecure
    ? []
    : [`Private key ${keyPath} has overly broad permissions (${keyModeOctal}); recommended mode is 0600`];
  return {
    certPath,
    keyPath,
    certPem,
    keyPem,
    keyModeOctal,
    keyPermissionsSecure,
    warnings,
  };
}
