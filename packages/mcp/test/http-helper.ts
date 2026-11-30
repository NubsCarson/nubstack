import fs from "node:fs"
import os from "node:os"
import path from "node:path"

export interface HttpTestResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly text: string
}

export function makeTempVaultDir(prefix = "nubstack-mcp-test-"): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

export function removeTempVaultDir(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true })
}

export function rawBinarySampleBase64(): string {
  return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe, 0x00, 0x80]).toString("base64")
}

export async function httpRequest(
  url: string,
  init?: {
    readonly method?: string
    readonly headers?: Readonly<Record<string, string>>
    readonly body?: string
    readonly redirect?: "follow" | "manual"
  },
): Promise<HttpTestResponse> {
  const response = await fetch(url, {
    method: init?.method ?? "GET",
    ...(init?.headers !== undefined ? { headers: init.headers } : {}),
    ...(init?.body !== undefined ? { body: init.body } : {}),
    redirect: init?.redirect ?? "manual",
  })
  const headers: Record<string, string> = {}
  response.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value
  })
  const text = await response.text()
  return {
    status: response.status,
    headers,
    text,
  }
}

export function parseJsonObject(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Expected JSON object")
  }
  return parsed as Record<string, unknown>
}

export function extractConsentCsrfToken(html: string): string {
  const match = /name="csrf_token"\s+value="([^"]+)"/i.exec(html)
  return match?.[1] ?? ""
}

export function inspectPersistedFile(
  dir: string,
  fileName: string,
): { readonly exists: boolean; readonly mode: number; readonly text: string } {
  const fullPath = path.join(dir, fileName)
  if (!fs.existsSync(fullPath)) {
    return { exists: false, mode: 0, text: "" }
  }
  const stat = fs.statSync(fullPath)
  return {
    exists: true,
    mode: stat.mode & 0o777,
    text: fs.readFileSync(fullPath, "utf8"),
  }
}
