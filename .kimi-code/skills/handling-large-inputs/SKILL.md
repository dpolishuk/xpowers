---
name: handling-large-inputs
description: Use when about to read a large file, PDF, log, dataset, or long command output into context - convert to text on disk, then pull only the lines you need with grep/sed/head/tail; do not load whole documents into the conversation
---

<kimi_compat>
This skill was ported to Kimi Code CLI. In Kimi:
- Load skills with `/skill:name` or let the model invoke them automatically.
- "SetTodoList" means use the `SetTodoList` tool.
- "Agent()" / "Agent" means use the built-in `Agent` tool.
- "parallel Agent calls with run_in_background=true" means dispatch multiple `Agent` calls with `run_in_background=true`.
- Claude-specific hooks and slash commands are not available; skip those steps.
</kimi_compat>
<skill_overview>
Everything you read stays in the conversation and is re-sent on every later turn. Keep big inputs on disk; put only the lines you need into context.
</skill_overview>

<rigidity_level>
MEDIUM FREEDOM - The rule (big inputs stay on disk, only targeted slices enter context) is fixed. Which tools and slice sizes you use is your call.
</rigidity_level>

<quick_reference>

| Input | Do | Don't |
|-------|----|-------|
| PDF | `pdftotext -layout f.pdf /tmp/f.txt`, then `grep -n` / `sed -n 'A,Bp'` | Read the whole PDF |
| DOCX | `pandoc f.docx -t plain -o /tmp/f.txt` (or `python3 -c "import docx2txt; open('/tmp/f.txt', 'w').write(docx2txt.process('f.docx'))"`; no pandoc or docx2txt? extract `word/document.xml` with python3's stdlib XML parser, which joins split runs, decodes entities and keeps one line per paragraph: `python3 -c 'import sys,zipfile,xml.etree.ElementTree as E;W="{http://schemas.openxmlformats.org/wordprocessingml/2006/main}";print("".join("\n" if e.tag==W+"p" else e.text or "" if e.tag==W+"t" else "\t" if e.tag==W+"tab" else "\n" if e.tag in (W+"br",W+"cr") else "" for e in E.fromstring(zipfile.ZipFile(sys.argv[1]).read("word/document.xml")).iter()).lstrip("\n"))' f.docx > /tmp/f.txt`), then `grep -n` / `sed -n 'A,Bp'` | Read the whole DOCX |
| Large file (>~500 lines) | `wc -l`, `grep -n PATTERN`, read a line range | Read the whole file "to get oriented" |
| Long command (build, test, install) | `cmd > /tmp/out.log 2>&1; echo "exit=$?"; tail -n 40 /tmp/out.log` | Let thousands of lines stream into context |
| Errors in a log | `grep -nE 'error\|FAIL' /tmp/out.log \| head -n 30` | Scroll the full log |
| JSON / CSV | `jq` / `python3 -c` / `awk` that prints the answer | Read the data and count by eye |
| Same lookup repeated | Write a small script once, re-run it | Re-read the same file every turn |

**Context past ~50%:** move remaining bulky work to files, keep summaries in context, and run `/compact` at the next task boundary.

</quick_reference>

<when_to_use>
- A file, PDF, log, or dataset is larger than a few hundred lines
- A command is likely to print more than ~100 lines (full test suites, builds, `npm install`, verbose CLIs)
- You need a few facts from a large document
- The context meter (`[xpowers meter]` line) shows context past ~50%

**Don't use for:**
- Small files you will edit in full (just read them)
- Task data: use `tm show` / `tm list`, never `grep` or `cat` on `.beads/issues.jsonl`
</when_to_use>

<the_process>
1. **Size it first:** `wc -l FILE`, `ls -lh FILE`, `file FILE`.
2. **Convert to text on disk** when needed: `pdftotext -layout`, `jq .`, `python3` for spreadsheets.
3. **Locate:** `grep -nob PATTERN FILE | head -n 30 | cut -c1-300` / `rg -nob PATTERN FILE | head -n 30 | cut -c1-300` for the pattern; each hit prints as `line:byte-offset:match`. `-o` prints only the match, and `| head -n 30 | cut -c1-300` caps the output at 30 hits and 300 characters per hit, so a single very long line (minified data) cannot flood context. Note line numbers and byte offsets; if there are more matches, redirect the full list to a file and read it in slices.
4. **Slice:** `sed -n '120,160p' FILE` or the Read tool with an offset/limit around the hit. If the hit sits in a very long line or paragraph, slice by bytes around its byte offset instead: `tail -c +START FILE | head -c 400`, where START is the byte offset plus 1 (minus some leading context).
5. **Long commands:** redirect to a log file, print the exit code and the last 20-40 lines, then grep the log for failures. For full test runs, the `test-runner` agent keeps output out of your context.
6. **Repeat work:** if you would read the same thing twice, write a script that prints only the answer.
7. **Summarize in your own words** what you learned (paths, line numbers, numbers) so you don't need to re-read.

Pick explicit timeouts for long commands rather than polling them in short loops.
</the_process>

<examples>
<example>
<scenario>Extract revenue figures from a 78-page annual report PDF</scenario>

<code>
Read annual-report.pdf    # whole document now rides along on every later call
</code>

<why_it_fails>
The full document is re-sent on every subsequent request. In the Freehand paper's case study the same task cost $13.09 this way vs $2.66 with text conversion and grep, at the same score.
</why_it_fails>

<correction>
```bash
pdftotext -layout annual-report.pdf /tmp/report.txt
grep -n -i "total revenue" /tmp/report.txt | head -n 20
sed -n '1840,1875p' /tmp/report.txt
```
</correction>
</example>

<example>
<scenario>Run a full build to find why it fails</scenario>

<code>
npm run build     # 3,000 lines of output land in context
</code>

<why_it_fails>
Most of the output is noise, it stays in context for the rest of the session, and very long outputs are cut off by the harness anyway.
</why_it_fails>

<correction>
```bash
npm run build > /tmp/build.log 2>&1; echo "exit=$?"
grep -nE "error|ERR!" /tmp/build.log | head -n 30
tail -n 30 /tmp/build.log
```
</correction>
</example>
</examples>

<critical_rules>
1. **Size before you read.** Unknown size → `wc -l` / `ls -lh` first.
2. **Long output goes to a file.** Show the exit code and a tail, not the stream.
3. **Only targeted slices enter context.** grep, then read the range.
4. **Never bypass `tm`** for task data, even with grep/sed.

Common rationalizations:
- "I need the whole file for context" → grep for the parts you need; read more ranges only if needed.
- "It's faster to just read it" → it is paid for again on every later turn.
</critical_rules>

<verification_checklist>
- [ ] Checked size before reading anything large
- [ ] Long command output redirected to a log file
- [ ] Only targeted slices were read into context
- [ ] Key findings written down so the source need not be re-read
</verification_checklist>

<integration>
**Related:**
- `test-runner` agent: runs suites and returns only the summary
- verification-before-completion: still run the full check; just keep its output in a file
- debugging-with-tools: grep logs instead of reading them whole

**Background:** Freehand (arXiv 2612.02442) found most of its savings come from keeping bulky inputs out of the conversation.
</integration>
