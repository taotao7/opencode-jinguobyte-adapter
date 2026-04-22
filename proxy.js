import http from "node:http"
import { mkdir } from "node:fs/promises"
import { Readable } from "node:stream"

const PORT = Number(process.env.OPENCODE_JINGUOBYTE_PROXY_PORT || 4141)
const TARGET = new URL(process.env.OPENCODE_JINGUOBYTE_PROXY_TARGET || "https://token.jinguobyte.com")
const TOOL_CALL_PLACEHOLDER = "."
const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "host",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
])

function log(...args) {
  console.log(new Date().toISOString(), ...args)
}

function rewriteMessages(messages) {
  if (!Array.isArray(messages)) return messages

  for (const message of messages) {
    if (!message || message.role !== "assistant") continue
    if (!Array.isArray(message.tool_calls) || message.tool_calls.length === 0) continue

    if (typeof message.content === "string") {
      if (message.content.length === 0) message.content = TOOL_CALL_PLACEHOLDER
      continue
    }

    if (Array.isArray(message.content)) {
      let sawText = false
      message.content = message.content.map((part) => {
        if (!part || part.type !== "text") return part
        sawText = true
        if (typeof part.text === "string" && part.text.length > 0) return part
        return { ...part, text: TOOL_CALL_PLACEHOLDER }
      })
      if (!sawText) {
        message.content.unshift({ type: "text", text: TOOL_CALL_PLACEHOLDER })
      }
      continue
    }

    if (message.content == null) {
      message.content = TOOL_CALL_PLACEHOLDER
    }
  }

  return messages
}

function rewriteJsonBody(url, bodyText) {
  if (!url.pathname.endsWith("/chat/completions")) return bodyText

  try {
    const payload = JSON.parse(bodyText)
    let rewrote = false

    for (const message of payload.messages || []) {
      if (!message || message.role !== "assistant") continue
      if (!Array.isArray(message.tool_calls) || message.tool_calls.length === 0) continue
      if (typeof message.content === "string" && message.content.length === 0) rewrote = true
      if (Array.isArray(message.content)) {
        for (const part of message.content) {
          if (part?.type === "text" && (!part.text || part.text.length === 0)) rewrote = true
        }
      }
      if (message.content == null) rewrote = true
    }

    rewriteMessages(payload.messages)
    if (rewrote) log("rewrote empty assistant tool-call content", url.pathname)
    return JSON.stringify(payload)
  } catch {
    return bodyText
  }
}

async function readRequestBody(req) {
  const chunks = []
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

export async function start() {
  await mkdir(`${process.env.HOME || "."}/.local/share/opencode`, { recursive: true })

  const server = http.createServer(async (req, res) => {
    try {
      const upstreamUrl = new URL(req.url || "/", TARGET)
      log(req.method || "GET", upstreamUrl.pathname)
      const headers = new Headers()

      for (const [key, value] of Object.entries(req.headers)) {
        if (HOP_BY_HOP_HEADERS.has(key.toLowerCase())) continue
        if (Array.isArray(value)) {
          for (const item of value) headers.append(key, item)
        } else if (value != null) {
          headers.set(key, value)
        }
      }

      let body
      if (req.method !== "GET" && req.method !== "HEAD") {
        const rawBody = await readRequestBody(req)
        if (rawBody.length > 0) {
          const contentType = headers.get("content-type") || ""
          if (contentType.includes("application/json")) {
            body = rewriteJsonBody(upstreamUrl, rawBody.toString("utf8"))
          } else {
            body = rawBody
          }
        }
      }

      const response = await fetch(upstreamUrl, {
        method: req.method,
        headers,
        body,
        redirect: "manual",
      })

      log("upstream", response.status, upstreamUrl.pathname)

      res.statusCode = response.status
      res.statusMessage = response.statusText

      response.headers.forEach((value, key) => {
        if (HOP_BY_HOP_HEADERS.has(key.toLowerCase())) return
        res.setHeader(key, value)
      })

      if (!response.body) {
        res.end()
        return
      }

      Readable.fromWeb(response.body).pipe(res)
    } catch (error) {
      log("proxy error", error instanceof Error ? error.message : String(error))
      res.statusCode = 502
      res.setHeader("content-type", "application/json")
      res.end(
        JSON.stringify({
          error: {
            message: error instanceof Error ? error.message : String(error),
          },
        }),
      )
    }
  })

  server.listen(PORT, "127.0.0.1", () => {
    console.log(`jinguobyte proxy listening on http://127.0.0.1:${PORT}`)
  })
}

// Auto-start if run directly
if (import.meta.url === `file://${process.argv[1]}`) {
  start().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
