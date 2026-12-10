const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { spawnSync } = require("node:child_process")

const repoRoot = path.resolve(__dirname, "..")
const hookPath = path.join(repoRoot, "hooks/post-tool-use/05-context-meter.js")
const truncationHookPath = path.join(repoRoot, "hooks/post-tool-use/02-block-bd-truncation.py")
// Markers that make hooks/post-tool-use/02-block-bd-truncation.py and hooks/block-beads-direct-read.py deny.
const TRUNCATION_MARKERS = ["truncated", "\ufffd", "\u2026"]

function withTemp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "context-meter-hook-"))
  try {
    return fn(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

function assistantLine({ id, model = "claude-opus-5-5", input = 0, cacheRead = 0, cacheWrite = 0, output = 0, ts, sidechain = false }) {
  return JSON.stringify({
    type: "assistant",
    isSidechain: sidechain,
    timestamp: ts,
    message: {
      id,
      model,
      usage: {
        input_tokens: input,
        cache_read_input_tokens: cacheRead,
        cache_creation_input_tokens: cacheWrite,
        cache_creation: { ephemeral_5m_input_tokens: cacheWrite, ephemeral_1h_input_tokens: 0 },
        output_tokens: output,
      },
    },
  })
}

function writeTranscript(dir, lines) {
  const file = path.join(dir, "transcript.jsonl")
  fs.writeFileSync(file, `${lines.join("\n")}\n`)
  return file
}

function runHook(stdin, env = {}) {
  const result = spawnSync("node", [hookPath], {
    input: stdin,
    encoding: "utf8",
    env: { ...process.env, XPOWERS_METER: "", XPOWERS_METER_PRICE: "", XPOWERS_METER_CONTEXT_LIMIT: "", XPOWERS_METER_COMPACT_PCT: "", ...env },
  })
  return { ...result, json: JSON.parse(result.stdout) }
}

function payload(transcriptPath, extra = {}) {
  return JSON.stringify({
    hook_event_name: "PostToolUse",
    session_id: "meter-test",
    transcript_path: transcriptPath,
    tool_name: "Bash",
    tool_input: { command: "ls" },
    tool_response: { stdout: "a\nb" },
    ...extra,
  })
}

const startedAt = new Date(Date.now() - 6 * 60_000).toISOString()

function sampleTranscript(dir, contextTokens = 20_000, model = "claude-opus-5-5") {
  return writeTranscript(dir, [
    JSON.stringify({ type: "user", timestamp: startedAt, message: { role: "user", content: "hi" } }),
    assistantLine({ id: "m1", model, input: 1000, cacheWrite: 9000, output: 200, ts: startedAt }),
    // One message is written as several lines with the same id; the last carries the final output count.
    assistantLine({ id: "m2", model, input: 10, cacheRead: contextTokens - 10, output: 100, ts: startedAt }),
    assistantLine({ id: "m2", model, input: 10, cacheRead: contextTokens - 10, output: 300, ts: startedAt }),
  ])
}

test("hooks.json registers the meter for every tool with a short timeout", () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(repoRoot, "hooks/hooks.json"), "utf8")).hooks
  const entry = hooks.PostToolUse.find((group) =>
    group.hooks.some((hook) => hook.command.endsWith("/hooks/post-tool-use/05-context-meter.js")),
  )
  assert.ok(entry, "05-context-meter.js should be registered under PostToolUse")
  assert.equal(entry.matcher, "*")
  assert.ok(entry.hooks[0].timeout <= 10)
  assert.ok((fs.statSync(hookPath).mode & 0o111) !== 0, "hook must be executable")
})

test("meter reports turn, context, tokens, cost and elapsed time from the transcript", () => {
  withTemp((dir) => {
    const run = runHook(payload(sampleTranscript(dir)), { XDG_STATE_HOME: dir })
    assert.equal(run.status, 0)
    const context = run.json.hookSpecificOutput.additionalContext
    assert.equal(run.json.hookSpecificOutput.hookEventName, "PostToolUse")
    assert.match(context, /^\[xpowers meter\] turn 2 \| context 20k tokens \(10% of 200k\)/)
    assert.match(context, /in 30k \(cached 20k\) out 500/)
    // m1: 1000*4 + 9000*5 + 200*20 = 53,000; m2: 10*4 + 19,990*0.2 + 300*20 = 10,038 -> $0.06
    assert.match(context, /\| \$0\.06 \|/)
    assert.match(context, /\| [56]\.\d min$/)
    assert.doesNotMatch(context, /compact/)
  })
})

test("meter adds the files + /compact hint past the threshold", () => {
  withTemp((dir) => {
    const run = runHook(payload(sampleTranscript(dir, 120_000)), { XDG_STATE_HOME: dir })
    const context = run.json.hookSpecificOutput.additionalContext
    assert.match(context, /context 120k tokens \(60% of 200k\)/)
    assert.match(context, /context past 50%: send long output to files .*\/compact/)

    const custom = runHook(payload(sampleTranscript(dir, 120_000)), { XDG_STATE_HOME: dir, XPOWERS_METER_COMPACT_PCT: "70" })
    assert.doesNotMatch(custom.json.hookSpecificOutput.additionalContext, /compact/)
  })
})

test("meter prints $ n/a for models without a known price unless XPOWERS_METER_PRICE is set", () => {
  withTemp((dir) => {
    const transcript = sampleTranscript(dir, 20_000, "claude-sonnet-5")
    assert.match(runHook(payload(transcript), { XDG_STATE_HOME: dir }).json.hookSpecificOutput.additionalContext, /\$ n\/a/)
    const priced = runHook(payload(transcript), { XDG_STATE_HOME: dir, XPOWERS_METER_PRICE: "4,0.2,5,8,20" })
    assert.match(priced.json.hookSpecificOutput.additionalContext, /\$0\.06/)
  })
})

test("meter honours XPOWERS_METER_CONTEXT_LIMIT and 1M-context model ids", () => {
  withTemp((dir) => {
    const limited = runHook(payload(sampleTranscript(dir, 50_000)), { XDG_STATE_HOME: dir, XPOWERS_METER_CONTEXT_LIMIT: "100000" })
    assert.match(limited.json.hookSpecificOutput.additionalContext, /\(50% of 100k\)/)
    const wide = runHook(payload(sampleTranscript(dir, 150_000, "claude-opus-5-5[1m]")), { XDG_STATE_HOME: dir })
    assert.match(wide.json.hookSpecificOutput.additionalContext, /\(15% of 1\.0M\)/)
  })
})

test("meter prefers Claude Code's own numbers from the status line cache", () => {
  withTemp((dir) => {
    const meterDir = path.join(dir, "xpowers", "meter")
    fs.mkdirSync(meterDir, { recursive: true })
    fs.writeFileSync(path.join(meterDir, "meter-test.json"), JSON.stringify({ context_pct: "73.5", cost_usd: "2.5" }))
    const run = runHook(payload(sampleTranscript(dir, 20_000, "claude-sonnet-5")), { XDG_STATE_HOME: dir })
    const context = run.json.hookSpecificOutput.additionalContext
    // The cached percentage is shown on its own, never paired with the transcript's token count and limit.
    assert.match(context, /context 74% \(last turn 20k tokens\)/)
    assert.doesNotMatch(context, /74% of/)
    assert.match(context, /\| \$2\.50 \|/)
    assert.match(context, /context past 50%/)
  })
})

test("meter prices each message with its own model and withholds the total when any model is unpriced", () => {
  withTemp((dir) => {
    const mixed = writeTranscript(dir, [
      assistantLine({ id: "a", model: "claude-sonnet-5", input: 1_000_000, ts: startedAt }),
      assistantLine({ id: "b", model: "claude-opus-5-5", input: 1, ts: startedAt }),
    ])
    const run = runHook(payload(mixed), { XDG_STATE_HOME: dir })
    assert.match(run.json.hookSpecificOutput.additionalContext, /\| \$ n\/a \|/)

    // Order must not matter: an unpriced model earlier in the transcript still withholds the total.
    const reversed = writeTranscript(dir, [
      assistantLine({ id: "b", model: "claude-opus-5-5", input: 1, ts: startedAt }),
      assistantLine({ id: "a", model: "claude-sonnet-5", input: 1_000_000, ts: startedAt }),
    ])
    assert.match(runHook(payload(reversed), { XDG_STATE_HOME: dir }).json.hookSpecificOutput.additionalContext, /\| \$ n\/a \|/)

    // Every contributing model priced: the total is the sum of per-message prices.
    const priced = runHook(payload(mixed), { XDG_STATE_HOME: dir, XPOWERS_METER_PRICE: "4,0.2,5,8,20" })
    assert.match(priced.json.hookSpecificOutput.additionalContext, /\| \$4\.00 \|/)

    const allOpus = writeTranscript(dir, [
      assistantLine({ id: "a", model: "claude-opus-5-5", input: 1_000_000, ts: startedAt }),
      assistantLine({ id: "b", model: "claude-opus-5-5[1m]", input: 1_000_000, ts: startedAt }),
    ])
    assert.match(runHook(payload(allOpus), { XDG_STATE_HOME: dir }).json.hookSpecificOutput.additionalContext, /\| \$8\.00 \|/)
  })
})

test("meter ignores sidechain messages for current context", () => {
  withTemp((dir) => {
    const transcript = writeTranscript(dir, [
      assistantLine({ id: "main", input: 10, cacheRead: 40_000, ts: startedAt }),
      assistantLine({ id: "side", input: 10, cacheRead: 2_000, ts: startedAt, sidechain: true }),
    ])
    const run = runHook(payload(transcript), { XDG_STATE_HOME: dir })
    assert.match(run.json.hookSpecificOutput.additionalContext, /context 40k tokens/)
  })
})

test("meter is safe to fail: bad input, missing transcript or disabled meter yield {} and exit 0", () => {
  withTemp((dir) => {
    for (const [stdin, env] of [
      ["not json", {}],
      ["", {}],
      [payload(path.join(dir, "missing.jsonl")), {}],
      [JSON.stringify({ hook_event_name: "PostToolUse" }), {}],
      [payload(sampleTranscript(dir)), { XPOWERS_METER: "0" }],
    ]) {
      const run = runHook(stdin, { XDG_STATE_HOME: dir, ...env })
      assert.equal(run.status, 0, `exit status for ${stdin.slice(0, 30)}`)
      assert.deepEqual(run.json, {})
      assert.equal(run.stderr, "")
    }
  })
})

test("meter output never contains markers that the bd truncation / beads read guards deny on", () => {
  withTemp((dir) => {
    for (const tokens of [5_000, 120_000, 190_000]) {
      const context = runHook(payload(sampleTranscript(dir, tokens)), { XDG_STATE_HOME: dir }).json.hookSpecificOutput.additionalContext
      for (const marker of TRUNCATION_MARKERS) {
        assert.equal(context.toLowerCase().includes(marker), false, `meter output contains ${JSON.stringify(marker)}`)
      }
    }
  })
})

test("02-block-bd-truncation still allows a bd command whose payload carries the meter line", { skip: spawnSync("python3", ["--version"]).status !== 0 }, () => {
  withTemp((dir) => {
    const meterLine = runHook(payload(sampleTranscript(dir, 120_000)), { XDG_STATE_HOME: dir }).json.hookSpecificOutput.additionalContext
    const run = spawnSync("python3", [truncationHookPath], {
      input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "tm list" }, tool_output: `ok\n${meterLine}` }),
      encoding: "utf8",
    })
    assert.equal(run.status, 0)
    assert.equal(JSON.parse(run.stdout).hookSpecificOutput.permissionDecision, "allow")
  })
})

test("status line shares context % and cost with the meter through the session cache", { skip: spawnSync("jq", ["--version"]).status !== 0 }, () => {
  withTemp((dir) => {
    const run = spawnSync("bash", [path.join(repoRoot, "scripts/xpowers-statusline.sh")], {
      input: JSON.stringify({
        session_id: "abc-123",
        model: { display_name: "Opus" },
        context_window: { used_percentage: 42 },
        cost: { total_cost_usd: 1.23 },
      }),
      encoding: "utf8",
      env: { ...process.env, XDG_STATE_HOME: dir },
    })
    assert.equal(run.status, 0)
    assert.match(run.stdout, /Opus/)
    const cache = JSON.parse(fs.readFileSync(path.join(dir, "xpowers", "meter", "abc-123.json"), "utf8"))
    assert.deepEqual(cache, { context_pct: "42", cost_usd: "1.23" })

    const unsafe = spawnSync("bash", [path.join(repoRoot, "scripts/xpowers-statusline.sh")], {
      input: JSON.stringify({ session_id: "../escape", model: { display_name: "Opus" } }),
      encoding: "utf8",
      env: { ...process.env, XDG_STATE_HOME: dir },
    })
    assert.equal(unsafe.status, 0)
    assert.deepEqual(fs.readdirSync(path.join(dir, "xpowers", "meter")), ["abc-123.json"])
  })
})

test("handling-large-inputs skill ships to every platform mirror", () => {
  const name = "handling-large-inputs"
  const canonical = fs.readFileSync(path.join(repoRoot, "skills", name, "SKILL.md"), "utf8")
  assert.match(canonical, /^---\nname: handling-large-inputs\ndescription: Use when /)
  assert.match(canonical, /\.beads\/issues\.jsonl/, "skill must steer task data to tm, not grep")
  for (const marker of TRUNCATION_MARKERS) {
    assert.equal(canonical.toLowerCase().includes(marker), false, `skill contains ${JSON.stringify(marker)}`)
  }
  assert.doesNotMatch(canonical, /PDF \/ DOCX/, "pdftotext only reads PDF; DOCX needs its own conversion row")
  assert.match(canonical, /\| DOCX \|.*pandoc/)
  const boundedLocator = "grep -nob PATTERN FILE | head -n 30 | cut -c1-300"
  assert.ok(canonical.includes(boundedLocator), "locator example must bound its output by hits and columns")
  assert.doesNotMatch(canonical, /python3 -m docx2txt/, "docx2txt has no __main__; use docx2txt.process()")
  assert.match(canonical, /docx2txt\.process\(/)
  assert.doesNotMatch(canonical, /sed 's\/<\[\^>\]\*>\/ \/g'/, "tag-stripping sed splits runs and leaves entities encoded")
  const mirrors = [
    [`.opencode/skills/xpowers-${name}/SKILL.md`, `name: xpowers-${name}`],
    [`.kimi-code/skills/${name}/SKILL.md`, "<kimi_compat>"],
    [`.kimi/skills/${name}/SKILL.md`, "<codex_compat>"],
    [`.kimi/skills/codex-skill-${name}/SKILL.md`, `name: codex-skill-${name}`],
  ]
  for (const [file, marker] of mirrors) {
    const content = fs.readFileSync(path.join(repoRoot, file), "utf8")
    assert.ok(content.includes(marker), `${file} should contain ${marker}`)
    assert.ok(content.includes("<critical_rules>"), `${file} should carry the skill body`)
    assert.ok(content.includes("| DOCX | `pandoc"), `${file} should carry the DOCX conversion row`)
    assert.ok(content.includes(boundedLocator), `${file} should carry the bounded locator`)
    assert.ok(content.includes("docx2txt.process("), `${file} should carry the docx2txt.process() alternative`)
  }
  const rules = JSON.parse(fs.readFileSync(path.join(repoRoot, "hooks/skill-rules.json"), "utf8"))
  assert.ok(rules[name], "skill-rules.json should register the skill")
})
