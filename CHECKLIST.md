# CHECKLIST.md

Generated: 2026-11-29T02:51:19.481Z
Sweep: 104/104 features passed · 0 failed (F089 writes its own row)
Functions: 438/438 passed · 0 failed

| ID | Feature | Functions | Result | Evidence |
|---|---|---|---|---|
| F001 | Agent loop | 6/6 | ✓ | turns=2 toolResult=true system=true final=final answer · functions 6/6 |
| F002 | Streaming output | 3/3 | ✓ | chunks=24 firstPaint=0ms exact=true · functions 3/3 |
| F003 | Gemini adapter | 4/4 | ✓ | systemInstruction=true reply=Gemini (gemini-2.5-flash) simulated repl models=5(catalog) fallback=gemini-2.5-flash · functions 4/4 |
| F004 | OpenRouter adapter | 4/4 | ✓ | toolMapping=1 parsedArgs=a · functions 4/4 |
| F005 | NVIDIA adapter | 3/3 | ✓ | 1 models (catalog), reply=NVIDIA (nvidia/nemotron-3-nano-omni-30b-a3b-reason, prefixed=deepseek-ai/deepseek-v4.1-flash · functions 3/3 |
| F006 | Real Claude Code option | 5/5 | ✓ | events=3 bin=/usr/bin/claude-desktop-unofficial systemFlag=true · functions 5/5 |
| F007 | Model picker | 4/4 | ✓ | models=1 connected=0 search=1 · functions 4/4 |
| F008 | System prompt builder | 2/2 | ✓ | length=3736 sections=6 cwdIncluded=true · functions 2/2 |
| F009 | Context management | 3/3 | ✓ | before=2393 after=374 lastKept=true · functions 3/3 |
| F010 | Token and cost counter | 4/4 | ✓ | in=110 out=55 cost=0.0006875 · functions 4/4 |
| F011 | Retry and backoff | 3/3 | ✓ | attempts=3 delays=20,40 · functions 3/3 |
| F012 | Cancel turn | 4/4 | ✓ | stoppedAfter=3 steps · functions 4/4 |
| F013 | Read tool | 2/2 | ✓ | lines=3 first="# SPEC.md" sandbox=true · functions 2/2 |
| F014 | Write tool | 1/1 | ✓ | created=false guarded=EREADFIRST added=2 · functions 1/1 |
| F015 | Edit tool | 2/2 | ✓ | ambiguous=EAMBIGUOUS replaced=1 · functions 2/2 |
| F016 | MultiEdit tool | 1/1 | ✓ | applied=2 rollback=ENOTFOUND · functions 1/1 |
| F017 | Glob tool | 1/1 | ✓ | js=500 md=12 sorted=true · functions 1/1 |
| F018 | Grep tool | 1/1 | ✓ | matches=5 files=5 count=23 · functions 1/1 |
| F019 | Bash tool | 1/1 | ✓ | echo="hi" timedOut=true · functions 1/1 |
| F020 | Background shell | 4/4 | ✓ | outputLines=3 killed=killed · functions 4/4 |
| F021 | WebFetch tool | 3/3 | ✓ | badUrl=EBADURL blocked=true live=ok title="Example Domain" · functions 3/3 |
| F022 | WebSearch tool | 2/2 | ✓ | results=3 simulated=true · functions 2/2 |
| F023 | Todo tool | 2/2 | ✓ | total=3 completed=1 · functions 2/2 |
| F024 | Subagent tool | 3/3 | ✓ | agent=explore tools=read,glob,grep escalated=read,glob,grep findings=2 · functions 3/3 |
| F025 | Notebook edit tool | 1/1 | ✓ | cells=3 editedCell=# changed · functions 1/1 |
| F026 | Ask-question tool | 3/3 | ✓ | pending=1 answer=b · functions 3/3 |
| F027 | Plan-mode exit tool | 3/3 | ✓ | modeWhilePending=plan after=accept-edits · functions 3/3 |
| F028 | Image read | 2/2 | ✓ | 64x32 bytes=32 · functions 2/2 |
| F029 | PDF read | 2/2 | ✓ | pages=1 text="Hello Ultron PDF" · functions 2/2 |
| F030 | MCP tools | 4/4 | ✓ | tools=2 add=42 echo=ultron · functions 4/4 |
| F031 | Skill tool | 2/2 | ✓ | loaded=demo-skill available=1 · functions 2/2 |
| F032 | Worktree tool | 1/1 | ✓ | created=feature-x listed=2 · functions 1/1 |
| F033 | Diagnostics tool | 1/1 | ✓ | good=0 bad=1 "SyntaxError: Unexpected end of input" · functions 1/1 |
| F034 | CLI mode | 3/3 | ✓ | parsed=hello world/3 features=104 promptResult=Ultron local model reply: say  manage=true options=true · functions 3/3 |
| F035 | Piped input | 2/2 | ✓ | lines=4 bytes=18 piped=true · functions 2/2 |
| F036 | JSON output modes | 3/3 | ✓ | jsonResult=hello streamEvents=2 · functions 3/3 |
| F037 | Keys store | 6/6 | ✓ | masked=sk-t...cdef rawLeaked=false legacy=nvapi-legacy-plaintext · functions 6/6 |
| F038 | Basic window | 3/3 | ✓ | config=1200x800 restored=1111 markup=true · functions 3/3 |
| F039 | Permission modes | 4/4 | ✓ | {"askWrite":"ask","planWrite":"deny","acceptEdit":"allow","bypass":"allow","autoRead":"allow","autoRisky":"ask","askRule":"ask"} · functions 4/4 |
| F040 | Allow and deny rules | 5/5 | ✓ | deny=rule-mx18sybw-ea1f3af2 allow=rule-mx18sybw-941f01ba unmatched=null ask=ask edited=ok badTool=EBADTOOL badPattern=EBADPATTERN · functions 5/5 |
| F041 | Approval dialog | 4/4 | ✓ | decision=always persistedRules=1 · functions 4/4 |
| F042 | Path sandbox | 4/4 | ✓ | inside=true traversal=ESANDBOX absolute=ESANDBOX explicit=ok symlinkBlocked=true · functions 4/4 |
| F043 | Slash commands built in | 2/2 | ✓ | commands=73 checked=59 help=73 providers=ok · functions 2/2 |
| F044 | Custom slash commands | 6/6 | ✓ | commands=2 ns=rea:trace_crash renamed=selftest-renamed removed=ok missing=ENOENT · functions 6/6 |
| F045 | Skills | 8/8 | ✓ | loaded=0 saved=1 onDisk=true imported=2 solo=1 pluginSkill=EPLUGIN presets=3 missing=ENOENT · functions 8/8 |
| F046 | Subagent definitions | 5/5 | ✓ | builtin=4 after=5 renamed=selftest-agent-2 builtinGuard=EBUILTIN removed=ok · functions 5/5 |
| F047 | Hooks | 6/6 | ✓ | ran=1 blocked="policy" listed=2 empty=EEMPTY matcher=EBADMATCHER updated=true · functions 6/6 |
| F048 | MCP client setup | 7/7 | ✓ | added=fixture-server tools=2 status=ready stopped=stopped · functions 7/7 |
| F049 | Plugins | 7/7 | ✓ | installed=demo-plugin/ultron formats=claude:ok,cursor:ok,codex:ok,opencode:ok skills=1 presets=7 default=agent-skills · functions 7/7 |
| F050 | Layered settings | 3/3 | ✓ | model=local-model(local) theme=light(project) · functions 3/3 |
| F051 | Output styles | 5/5 | ✓ | styles=5 active=explanatory · functions 5/5 |
| F052 | Status line | 3/3 | ✓ | base="ultron-local · ask · workspace · build/concise · 1234 tok · $0.0567 · main · ." custom="custom-status" · functions 3/3 |
| F053 | Keybindings | 5/5 | ✓ | default=Escape rebound=Ctrl+. conflict=ECONFLICT added=Ctrl+Alt+A reset=Escape · functions 5/5 |
| F054 | Project memory | 4/4 | ✓ | entries=2 chars=199 tool=ok · functions 4/4 |
| F055 | Saved chats and resume | 7/7 | ✓ | saved=2 listed=3 resumed=2 title="Selftest chat" afterClear=0 · functions 7/7 |
| F056 | Checkpoints and rewind | 4/4 | ✓ | snapshot=1 restored=1 content="original text" · functions 4/4 |
| F057 | Export chat | 2/2 | ✓ | md=120b json=349b messages=2 · functions 2/2 |
| F058 | Git integration | 9/9 | ✓ | commit=9c7c9be changes=2 branch=master snapshot=1 · functions 9/9 |
| F059 | Changes panel | 4/4 | ✓ | changes=1312 diff=+1/-1 reverted=1 baselineIntact=true · functions 4/4 |
| F060 | Terminal panel | 5/5 | ✓ | output="ultron-terminal" · functions 5/5 |
| F061 | Notifications | 4/4 | ✓ | shown=true native=false history=1 events=1 · functions 4/4 |
| F062 | Codex-style sandbox levels | 3/3 | ✓ | roWrite=false roBash=false wsOutside=false fullOutside=true · functions 3/3 |
| F063 | Patch tool | 4/4 | ✓ | files=2 +2/-1 a="alpha\|BETA\|gamma" · functions 4/4 |
| F064 | Agents.md reading | 3/3 | ✓ | files=3 rules=5 userScope=true · functions 3/3 |
| F065 | Build and Plan agents | 8/8 | ✓ | buildWrite=true planWrite=false writeGated=true renamed=selftest-agent-2 builtinGuard=EBUILTIN removed=ok · functions 8/8 |
| F066 | Custom providers | 15/15 | ✓ | provider=selftest-provider reply="custom-ok: ping" maskedKey=sk-c...3456 protocols=true discovered=2 fallback=default-model manage=true routing=true retiredFall |
| F067 | Reasoning display | 5/5 | ✓ | reasoning=2 chunks text=1 label="Thought for 2s" collapsed=true · functions 5/5 |
| F068 | Cache-friendly prompts | 5/5 | ✓ | prefixEqual=true reused=true bytes=235 changedHash=true · functions 5/5 |
| F069 | Sidebar and sessions UI | 4/4 | ✓ | sessions=4 groups=1 searchHits=1 activeClass=true · functions 4/4 |
| F070 | Chat pane markdown | 4/4 | ✓ | blocks=1 copyButtons=1 escaped=true colored=true html=917b · functions 4/4 |
| F071 | Prompt box | 4/4 | ✓ | recalled="second prompt" older="first prompt" attachments=1 send=true · functions 4/4 |
| F072 | File mentions | 4/4 | ✓ | indexed=9859 specHits=12 f001Hits=12 query="spe" inserted="please look at @SPEC.md " · functions 4/4 |
| F073 | Image paste | 4/4 | ✓ | pasted=120x80 bytes=32 clipboard=1 rejected=EFORMAT · functions 4/4 |
| F074 | Tool call cards | 6/6 | ✓ | running=true done=done duration=0ms errorHtml=true · functions 6/6 |
| F075 | Todo display | 3/3 | ✓ | total=3 items=3 done=1 percent=33% · functions 3/3 |
| F076 | Slash autocomplete | 4/4 | ✓ | query="co" matches=cost,config,compact,connect,context,commands inserted="/compact " active=true · functions 4/4 |
| F077 | Preview panel | 4/4 | ✓ | kind=file title="preview.html" iframe=true reload=ok · functions 4/4 |
| F078 | Settings screen | 5/5 | ✓ | tabs=5 fields=3 persisted=persisted-value about=true storeRecovered=true · functions 5/5 |
| F079 | Themes | 6/6 | ✓ | lightBg=#ffffff darkBg=#0f1115 toggled=light contrast=17.76 · functions 6/6 |
| F080 | Layout CSS | 5/5 | ✓ | file=12265 lines missingVars=0 base=280px changed=true chatWidth="calc(100vw - 360px - 420px)" · functions 5/5 |
| F081 | Fast start | 7/7 | ✓ | firstPaint=0ms boot=0ms deferred=2 deferredMs=402ms · functions 7/7 |
| F082 | Parallel tools | 3/3 | ✓ | wall=120ms elapsed=120ms sequential=241ms peak=3 ok=2 failed=1 · functions 3/3 |
| F083 | Self-check harness | 1/1 | ✓ | ran=5 passed=5 failed=0 functions=21/21 duration=129ms artifacts=7 · functions 1/1 |
| F084 | Name and icon | 3/3 | ✓ | name=Ultron icon=1831b clean=true title="Ultron" checks=5/5 · functions 3/3 |
| F085 | Installer and shortcut | 5/5 | ✓ | file=ultron.desktop executable=true icon=true checks=5/5 · functions 5/5 |
| F086 | Visual comparison | 5/5 | ✓ | identical=100 onePixelDiff=93.75% regions=1 sizeMismatch=false thresholdPass=true · functions 5/5 |
| F087 | Version saves | 3/3 | ✓ | tag=f087-v1.0.0 hash=7651e03 tags=1 exists=true mode=git · functions 3/3 |
| F088 | Step log | 4/4 | ✓ | before=124444b after=124534b delta=90b tail=5 found=1 · functions 4/4 |
| F090 | Agentic workflows | 9/9 | ✓ | tasks=7 plan=planning:planning-model,coding:ultron-local,review:ultron-local parallel=ok/31ms models=planning-model+review-model seq=ok delegate=vision-model sa |
| F091 | File viewer | 2/2 | ✓ | md=markdown/true html=html txt=3l image=image binary=EBINARY missing=ENOENT sandbox=EPATH · functions 2/2 |
| F092 | Config file | 5/5 | ✓ | providers=1 models=2 key=config:acme setting=acme:free-model:free · functions 5/5 |
| F093 | Artifact library | 9/9 | ✓ | listed=2 sessions=2 bulk=1 session=1 created=ok archived=1 restored=1 size=13 · functions 9/9 |
| F094 | View sessions and tool profiles | 7/7 | ✓ | chatTools=8 codeAll=true narrowed=read,grep,memory shared=5 · functions 7/7 |
| F095 | Local voice transcription | 7/7 | ✓ | engine=transformers.js ffmpeg=true cached=false models=7 languages=20 ar=onnx-community/whisper-base · functions 7/7 |
| F096 | Cross-session messages | 4/4 | ✓ | queued=2 drained=2 self=ESELF · functions 4/4 |
| F097 | Interface languages | 9/9 | ✓ | languages=10 keys=950 ar=rtl missing=0 · functions 9/9 |
| F099 | Data reset | 2/2 | ✓ | preview=8 removed=4 kept=4 freed=34B left=bridge.json · functions 2/2 |
| F100 | Chat auto-compaction | 5/5 | ✓ | before=2593 after=404 saved=2189 keptLast=true · functions 5/5 |
| F101 | Provider catalogue | 11/11 | ✓ | catalog=4 supported=3 search=1 proto=anthropic gw=ok/1 anthropic=ok bedrock=EUNSUPPORTED meta=true · functions 11/11 |
| F102 | Claude Code marketplace | 7/7 | ✓ | marketplace=selftest-marketplace plugins=3 matched=1 installed=demo/ultron skill=true asSkills=1 curated=2 · functions 7/7 |
| F103 | Web search skill | 4/4 | ✓ | skill=web-search page=https://duckduckgo.com/?q=ultron%20web%2 results=2 · functions 4/4 |
| F104 | Markdown attachments | 4/4 | ✓ | md=markdown txt=text blocks=1 · functions 4/4 |
| F105 | Live thinking | 5/5 | ✓ | reasoning=think calls=1 tool=read · functions 5/5 |
| F089 | End-to-end sweep | 4/4 | ✓ | full sweep executed in 8146ms |

## Failures

None. Every feature self-test passed.
