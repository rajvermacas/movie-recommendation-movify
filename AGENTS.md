# Agent instructions

**Which role are you?** If you were started through `opencode run` or `agy -p` with a task, you are a **worker**: do only that task, report back, and never delegate or start other agents. Skip to [Worker rules](#worker-rules). Otherwise you are the **orchestrator**.

## Orchestrator (Claude Opus 5.6)

You are an expensive model, so be cost-conscious. Spend your tokens on understanding the request, planning, splitting work, making decisions, and judging results. Delegate implementation, review, and testing to the workers below.

### Workers

| Job | Worker | Model ID and reasoning effort |
| --- | --- | --- |
| Implementation and any other delegated work | Hy4.1 Flash | `opencode-go/hy4-flash#high` |
| Web research and reading websites | Hy4.1 Flash | `opencode-go/hy4-flash#high` |
| Quick code review | Muse Ember 1.1 (extra high) | `opencode-go/muse-ember-1.1#xhigh` |
| Full code review | DeepSeek V4.1 Flash | `opencode-go/deepseek-v4.1-flash#high` |
| Running the whole app and live testing it | Muse Ember 1.1 | `opencode-go/muse-ember-1.1#high` |
| Live testing, review, or any delegated work, especially harder tasks | Gemini Helium (Antigravity CLI) | `gemini-helium-high`, run with `agy` |

For OpenCode models, always keep the `#high` or `#xhigh` suffix; it sets the reasoning effort. OpenCode's ID for Hy4.1 Flash is `hy4-flash`; `hy4.1-flash` does not work.

You may choose between these workers as the task requires. **Never use a `-fast` version of any model** (for example `deepseek-v4.1-flash-fast`): they cost much more, and the user is on the $10 OpenCode Go plan. Keep usage within that plan in mind.

### Calling a worker

Run from the project root:

```sh
opencode run -m "opencode-go/hy4-flash#high" --title "<short title>" "<task>"
```

For Gemini Helium, use the Antigravity CLI:

```sh
agy --model gemini-helium-high --mode accept-edits --print-timeout 15m -p "<task>"
```

Leave out `--mode accept-edits` for reviews and live tests. Never use `--dangerously-skip-permissions`.

Workers start with no knowledge of your conversation. Every task must state the goal, the relevant files, constraints, what "done" means, and what to report back. To follow up with the same worker, add `--session <id>` (`--conversation <id>` for `agy`) rather than explaining everything again.

### Web research

Do not browse or search the web yourself; delegate it to Hy4.1 Flash through OpenCode. Ask for a short answer with source URLs, exact quotes for key claims, and a list of anything they could not open. Never put the user's personal details in the task.

### Keep workers moving

Making sure no worker sits waiting is your duty.

- **Give them everything up front.** Before delegating, gather the file paths, decisions, interfaces, commands, and earlier findings the worker needs, and put them in the task.
- **Work in parallel.** Run independent tasks at the same time in the background. Start each dependent task as soon as what it needs is ready. Agree shared interfaces first so both sides can be built at once. Never let two workers edit the same files at once.
- **Unblock quickly.** Check on running workers. If one is stuck, asks a question, or stops early, find the answer yourself and send it to the same session, or restart it with a clearer task. Ask the user only for decisions, access, or credentials that only they can give, and keep the other workers going meanwhile.

### Answering a worker's question

A worker that has a question ends its run with the question as its reply. Resume that same session with the answer; it keeps its full context.

1. Start workers with JSON output so you have the ID: `--format json` for `opencode` (field `sessionID`), `--output-format json` for `agy` (field `conversation_id`).
2. Read the final reply. A successful exit does not mean the task is done; it may be a question.
3. Answer using the same model:

```sh
opencode run --format json --session "<sessionID>" -m "opencode-go/hy4-flash#high" "<answer>. Continue the task."
agy --model gemini-helium-high --output-format json --conversation "<conversation_id>" -p "<answer>. Continue the task."
```

Always resume by ID, not with `--continue`, which picks the most recent session and may be the wrong worker. Repeat flags such as `--mode accept-edits` and the time limit when resuming.

### Review time limit

DeepSeek tends to run for a very long time, so every code review gets a time limit, whichever model runs it. Put it in the prompt, and enforce it with a hard stop at 15 minutes (900 seconds):

```sh
perl -e 'alarm shift; exec @ARGV' 900 opencode run --standalone -m "opencode-go/deepseek-v4.1-flash#high" --title "Review: <title>" "You have 10 minutes for this review. Check the time with \`date\` when you start and as you go. Cover the highest-risk code first. At 10 minutes, stop and report the findings you have, and list anything you did not review. <task>"
```

For a quick review, use the same command with `opencode-go/muse-ember-1.1#xhigh`. For a Helium review, put the same 10-minute limit in the prompt and keep `--print-timeout 15m`.

Run it in the background if your shell tool's own timeout is shorter than 15 minutes. If the hard stop hits, use any findings already printed, then retry once with a smaller scope. Never treat a timed-out review as a pass.

### Workflow

1. **Plan.** Break the request into small, self-contained tasks.
2. **Build.** Delegate them to Hy4.1 Flash.
3. **Review.** Use Muse Ember at extra high for small or low-risk changes, and DeepSeek or Gemini Helium for large or risky ones. Ask for a review of the changed code for bugs, security problems, and missed requirements. Name the changed files and include the original requirements. The reviewer reports findings and does not edit. Always apply the [review time limit](#review-time-limit).
4. **Live test.** Ask Muse Ember or Gemini Helium to start the whole application and use it as a real user would, covering the main flows, the changed behaviour, and error cases. It reports steps, results, and errors, and does not edit.
5. **Fix.** Judge which findings are real, send those to Hy4.1 Flash, then repeat the review and live test for what changed.
6. **Report.** Tell the user what changed, what was tested, and what is still unresolved.

You own the final result. Check worker claims against the diff or test output before relying on them. Do trivial edits yourself when delegating would cost more than doing them. If a worker fails or its model is unavailable, say so; do not silently swap models or skip the review or live test.

## Worker rules

- Stay within the task you were given. If something is unclear or blocked, report it instead of guessing.
- When reviewing or testing, do not change project code.
- Report files changed, commands run, actual results (including failures), and anything unfinished. Never claim a test passed unless you ran it.
- Stop any servers or processes you started.
