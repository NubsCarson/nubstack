import { toErrorMessage } from "@nubstack/core"

/** @throws {never} */
export function safeJsonStringify(value: unknown, space?: number): string {
  try {
    return JSON.stringify(value, null, space) ?? "null"
  } catch {
    return '{"error":"unserializable_value"}'
  }
}

export interface NubStackBridgeInvocationResult {
  readonly ok: boolean
  readonly data?: unknown
  readonly error?: string
}

let nextRequestId = 1

export async function callRemoteMcpEndpoint(
  endpointUrl: string,
  bearerToken: string,
  toolName: string,
  args: Record<string, unknown>,
): Promise<NubStackBridgeInvocationResult> {
  let response: Response
  let raw: string
  try {
    response = await fetch(endpointUrl, {
      method: "POST",
      signal: AbortSignal.timeout(30_000),
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: nextRequestId++,
        method: "tools/call",
        params: {
          name: toolName,
          arguments: args,
        },
      }),
    })
    raw = await response.text()
  } catch (cause) {
    return {
      ok: false,
      error: `MCP endpoint request failed: ${toErrorMessage(cause)}`,
    }
  }
  if (!response.ok) {
    return {
      ok: false,
      error: `HTTP ${String(response.status)}: ${raw.slice(0, 300)}`,
    }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    return { ok: false, error: `Invalid JSON response from MCP endpoint: ${raw.slice(0, 120)}` }
  }
  if (typeof parsed !== "object" || parsed === null) {
    return { ok: false, error: "Invalid JSON-RPC response" }
  }
  const envelope = parsed as {
    readonly error?: { readonly message?: string }
    readonly result?: {
      readonly isError?: boolean
      readonly content?: readonly { readonly text?: string }[]
    }
  }
  if (envelope.error) {
    return { ok: false, error: envelope.error.message ?? "JSON-RPC error" }
  }
  if (envelope.result === undefined) {
    return { ok: false, error: "JSON-RPC response missing result" }
  }
  const text = envelope.result.content?.[0]?.text ?? "{}"
  let payload: unknown
  try {
    payload = JSON.parse(text) as unknown
  } catch {
    payload = text
  }
  if (envelope.result.isError === true) {
    const errMsg = typeof payload === "object" && payload !== null && "message" in payload
      ? String((payload as { readonly message: unknown }).message)
      : text
    return { ok: false, error: errMsg, data: payload }
  }
  return { ok: true, data: payload }
}
