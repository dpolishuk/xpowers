#!/usr/bin/env node
/**
 * PostToolUse hook: one-line context/cost/time meter after every tool call.
 *
 *   [xpowers meter] turn 12 | context 84k tokens (42% of 200k) | in 1.2M (cached 1.1M) out 23k | $1.84 | 6.3 min
 *
 * Modeled on Freehand's status footer (arXiv 2612.02442) and the Claude Code port in
 * dolphin278/freehand-ports (microsoft/FreeHand#94). The model sees how much context it is
 * using and what the session has cost, so it can decide when to move bulky output to files.
 *
 * Sources, best first:
 *   1. The xpowers status line cache (scripts/xpowers-statusline.sh writes Claude Code's own
 *      context_window.used_percentage and cost.total_cost_usd per session).
 *   2. Usage records in the session transcript (transcript_path), priced only when the model's
 *      list price is known or XPOWERS_METER_PRICE is set.
 *
 * Safe to fail: any error prints "{}" and exits 0. It never blocks or rewrites a tool call.
 *
 * Env:
 *   XPOWERS_METER=0                     disable
 *   XPOWERS_METER_CONTEXT_LIMIT=200000  context window in tokens (default: 1M for "[1m]" models, else 200k)
 *   XPOWERS_METER_COMPACT_PCT=50        percent at which the meter adds the compact hint
 *   XPOWERS_METER_PRICE="in,cacheRead,cacheWrite5m,cacheWrite1h,out"  USD per million tokens
 */

const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")

const MAX_FULL_READ_BYTES = 20 * 1024 * 1024
const TAIL_READ_BYTES = 2 * 1024 * 1024
const HEAD_READ_BYTES = 64 * 1024
const STATUSLINE_MAX_AGE_MS = 10 * 60 * 1000

// USD per million tokens. Opus 5.5 rates as fitted against Claude Code's own total_cost_usd in
// dolphin278/freehand-ports (claude/hooks/meter.ts). Other models: set XPOWERS_METER_PRICE.
const KNOWN_PRICES = [
  { match: /opus-5-5|opus-5\.5/i, price: { input: 4, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8, output: 20 } },
]

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0)
const toNumber = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined
  if (typeof v !== "string" || v.trim() === "") return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}
const get = (o, k) => (o !== null && typeof o === "object" ? o[k] : undefined)

function emit(additionalContext) {
  if (!additionalContext) {
    process.stdout.write("{}\n")
    return
  }
  process.stdout.write(
    `${JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext } })}\n`,
  )
}

function parsePrice(raw) {
  if (typeof raw !== "string" || raw.trim() === "") return undefined
  const parts = raw.split(",").map((s) => Number(s.trim()))
  if (parts.length !== 5 || parts.some((n) => !Number.isFinite(n) || n < 0)) return undefined
  const [input, cacheRead, cacheWrite5m, cacheWrite1h, output] = parts
  return { input, cacheRead, cacheWrite5m, cacheWrite1h, output }
}

function priceFor(model, env) {
  const fromEnv = parsePrice(env.XPOWERS_METER_PRICE)
  if (fromEnv) return fromEnv
  const known = KNOWN_PRICES.find(({ match }) => match.test(String(model || "")))
  return known ? known.price : undefined
}

function contextLimitFor(model, env) {
  const fromEnv = Number(env.XPOWERS_METER_CONTEXT_LIMIT)
  if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv
  return /\[1m\]|-1m\b/i.test(String(model || "")) ? 1_000_000 : 200_000
}

function parseUsage(u) {
  const creation = get(u, "cache_creation")
  const w1h = num(get(creation, "ephemeral_1h_input_tokens"))
  const w5m = num(get(creation, "ephemeral_5m_input_tokens"))
  const totalWrite = num(get(u, "cache_creation_input_tokens"))
  return {
    input: num(get(u, "input_tokens")),
    cacheRead: num(get(u, "cache_read_input_tokens")),
    // Older transcripts carry only the total cache write; price it at the 5-minute rate.
    cacheWrite5m: w1h + w5m === 0 ? totalWrite : w5m,
    cacheWrite1h: w1h,
    output: num(get(u, "output_tokens")),
  }
}

function readSlice(filePath, start, length) {
  const fd = fs.openSync(filePath, "r")
  try {
    const buffer = Buffer.alloc(length)
    const bytes = fs.readSync(fd, buffer, 0, length, start)
    return buffer.subarray(0, bytes).toString("utf8")
  } finally {
    fs.closeSync(fd)
  }
}

/** Reads usage from a Claude Code JSONL transcript. Large files: tail only, totals marked partial. */
function readTranscript(filePath) {
  const stat = fs.statSync(filePath)
  if (!stat.isFile()) return undefined
  const partial = stat.size > MAX_FULL_READ_BYTES
  const head = readSlice(filePath, 0, Math.min(HEAD_READ_BYTES, stat.size))
  const body = partial
    ? readSlice(filePath, stat.size - TAIL_READ_BYTES, TAIL_READ_BYTES)
    : fs.readFileSync(filePath, "utf8")

  let startedAt = Number.NaN
  for (const line of head.split("\n")) {
    const match = line.match(/"timestamp"\s*:\s*"([^"]+)"/)
    if (match) {
      const ts = Date.parse(match[1])
      if (!Number.isNaN(ts)) {
        startedAt = ts
        break
      }
    }
  }

  const byId = new Map()
  let last
  let model = ""
  for (const line of body.split("\n")) {
    if (!line.includes('"usage"')) continue
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue // first line of a tail read is usually cut mid-record
    }
    if (get(entry, "type") !== "assistant") continue
    const message = get(entry, "message")
    const id = String(get(message, "id") || "")
    const usage = get(message, "usage")
    if (!id || usage === undefined) continue
    const parsed = parseUsage(usage)
    parsed.model = String(get(message, "model") || "")
    byId.set(id, parsed) // later lines of one message carry the final output count
    if (!get(entry, "isSidechain")) {
      last = parsed
      model = String(get(message, "model") || model)
    }
  }

  return { byId, last, model, startedAt, partial }
}

function readStatusline(sessionId, env, now) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(sessionId || ""))) return undefined
  const stateHome = env.XDG_STATE_HOME || path.join(env.HOME || os.homedir(), ".local", "state")
  const file = path.join(stateHome, "xpowers", "meter", `${sessionId}.json`)
  try {
    const stat = fs.statSync(file)
    if (now - stat.mtimeMs > STATUSLINE_MAX_AGE_MS) return undefined
    const data = JSON.parse(fs.readFileSync(file, "utf8"))
    const contextPct = toNumber(get(data, "context_pct"))
    const cost = toNumber(get(data, "cost_usd"))
    if (contextPct === undefined && cost === undefined) return undefined
    return { contextPct, cost }
  } catch {
    return undefined
  }
}

function compact(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`
  return String(Math.round(n))
}

function buildMeter(payload, env = process.env, now = Date.now()) {
  const transcriptPath = get(payload, "transcript_path")
  const transcript = typeof transcriptPath === "string" && transcriptPath ? readTranscript(transcriptPath) : undefined
  const statusline = readStatusline(get(payload, "session_id"), env, now)
  if (!transcript && !statusline) return ""

  const parts = []
  let contextPct

  if (transcript && transcript.last) {
    const { byId, last, model } = transcript
    const limit = contextLimitFor(model, env)
    const context = last.input + last.cacheRead + last.cacheWrite5m + last.cacheWrite1h
    const cachedPct = statusline ? statusline.contextPct : undefined
    parts.push(`turn ${byId.size}${transcript.partial ? "+" : ""}`)
    if (cachedPct !== undefined) {
      // The cached percentage is Claude Code's own figure; do not pair it with the transcript's token count and limit.
      contextPct = cachedPct
      parts.push(`context ${Math.round(cachedPct)}% (last turn ${compact(context)} tokens)`)
    } else {
      contextPct = (context / limit) * 100
      parts.push(`context ${compact(context)} tokens (${Math.round(contextPct)}% of ${compact(limit)})`)
    }

    let input = 0
    let cached = 0
    let output = 0
    let cost = 0
    let priced = true // false as soon as one contributing message has no known price
    for (const u of byId.values()) {
      input += u.input + u.cacheRead + u.cacheWrite5m + u.cacheWrite1h
      cached += u.cacheRead
      output += u.output
      const price = priced ? priceFor(u.model, env) : undefined
      if (!price) {
        priced = false
        continue
      }
      cost +=
        (u.input * price.input +
          u.cacheRead * price.cacheRead +
          u.cacheWrite5m * price.cacheWrite5m +
          u.cacheWrite1h * price.cacheWrite1h +
          u.output * price.output) /
        1e6
    }
    parts.push(`in ${compact(input)} (cached ${compact(cached)}) out ${compact(output)}`)
    if (statusline && statusline.cost !== undefined) parts.push(`$${statusline.cost.toFixed(2)}`)
    else if (priced && !transcript.partial) parts.push(`$${cost.toFixed(2)}`)
    else parts.push("$ n/a")
  } else if (statusline) {
    contextPct = statusline.contextPct
    if (contextPct !== undefined) parts.push(`context ${Math.round(contextPct)}%`)
    if (statusline.cost !== undefined) parts.push(`$${statusline.cost.toFixed(2)}`)
  }

  if (transcript && !Number.isNaN(transcript.startedAt)) {
    parts.push(`${((now - transcript.startedAt) / 60_000).toFixed(1)} min`)
  }
  if (parts.length === 0) return ""

  let line = `[xpowers meter] ${parts.join(" | ")}`
  const threshold = Number(env.XPOWERS_METER_COMPACT_PCT)
  const compactAt = Number.isFinite(threshold) && threshold > 0 ? threshold : 50
  if (contextPct !== undefined && contextPct >= compactAt) {
    line +=
      ` | context past ${compactAt}%: send long output to files and read slices with grep/tail` +
      " (handling-large-inputs); run /compact at the next task boundary"
  }
  return line
}

function main() {
  if (["0", "off", "false"].includes(String(process.env.XPOWERS_METER || "").toLowerCase())) {
    emit("")
    return
  }
  let raw
  try {
    raw = fs.readFileSync(0, "utf8")
  } catch {
    emit("")
    return
  }
  try {
    emit(buildMeter(JSON.parse(raw)))
  } catch {
    emit("")
  }
}

if (require.main === module) {
  try {
    main()
  } catch {
    process.stdout.write("{}\n")
  }
  process.exitCode = 0
}

module.exports = { buildMeter, parsePrice, contextLimitFor, readTranscript }
