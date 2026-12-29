import { randomUUID } from 'node:crypto';
import { isStepCount, streamText, tool } from 'ai';
import { z } from 'zod';
import { AI_API_FORMAT, AI_BASE_URL, createModel, getReasoningProviderOptions } from '../src/ai.ts';
import { collectSecrets, loadConfig, redactSecrets } from '../src/config.ts';

function formatError(err: unknown, secrets: readonly string[]): string {
  const raw = err instanceof Error ? err.message : String(err);
  const redacted = redactSecrets(raw, secrets);
  if (/401|403|unauthorized|invalid.*key|authentication/i.test(redacted)) {
    return `API key rejected by OpenCode Go (${redacted}).`;
  }
  return redacted;
}

async function main(): Promise<void> {
  const config = loadConfig();
  const secrets = collectSecrets(config);

  if (!config.openCodeApiKey) {
    console.error('FAIL: OPENCODE_API_KEY is missing. Set it in ../.env and retry.');
    process.exitCode = 1;
    return;
  }

  console.log(`Checking ${config.aiModel} (${config.aiReasoningEffort}) via ${AI_API_FORMAT} at ${AI_BASE_URL}`);
  const sessionId = `ses_check_${randomUUID()}`;
  const model = createModel(config, sessionId);
  const providerOptions = getReasoningProviderOptions(config);

  // 1) Tiny streamed request
  {
    const started = performance.now();
    try {
      let streamError: unknown;
      const result = streamText({
        onError: ({ error }) => { streamError = error; },
        model,
        prompt: 'Reply with the single word: ok',
        providerOptions,
        maxOutputTokens: 2000,
      });
      let text = '';
      for await (const delta of result.textStream) {
        text += delta;
      }
      if (streamError) throw streamError;
      const usage = await result.usage;
      const latencyMs = Math.round(performance.now() - started);
      console.log(
        `stream: OK (${latencyMs}ms) text=${JSON.stringify(text.trim())} tokens(in=${usage.inputTokens ?? '?'}, out=${usage.outputTokens ?? '?'}, total=${usage.totalTokens ?? '?'})`,
      );
    } catch (err) {
      const latencyMs = Math.round(performance.now() - started);
      console.error(`stream: FAIL (${latencyMs}ms) ${formatError(err, secrets)}`);
      process.exitCode = 1;
      return;
    }
  }

  // 2) Single tool call
  {
    const started = performance.now();
    let toolCalled = false;
    try {
      let streamError: unknown;
      const result = streamText({
        onError: ({ error }) => { streamError = error; },
        model,
        prompt: 'Call the ping tool with label "movify" and then reply "done".',
        providerOptions,
        stopWhen: isStepCount(3),
        maxOutputTokens: 2000,
        tools: {
          ping: tool({
            description: 'Echoes a short label for connectivity testing.',
            inputSchema: z.object({ label: z.string() }),
            execute: async ({ label }) => {
              toolCalled = true;
              return { pong: label };
            },
          }),
        },
      });
      let text = '';
      for await (const delta of result.textStream) {
        text += delta;
      }
      if (streamError) throw streamError;
      const usage = await result.usage;
      const latencyMs = Math.round(performance.now() - started);
      if (!toolCalled) {
        console.error(`tool: FAIL (${latencyMs}ms) model did not invoke ping tool`);
        process.exitCode = 1;
        return;
      }
      console.log(
        `tool: OK (${latencyMs}ms) text=${JSON.stringify(text.trim())} tokens(in=${usage.inputTokens ?? '?'}, out=${usage.outputTokens ?? '?'}, total=${usage.totalTokens ?? '?'})`,
      );
    } catch (err) {
      const latencyMs = Math.round(performance.now() - started);
      console.error(`tool: FAIL (${latencyMs}ms) ${formatError(err, secrets)}`);
      process.exitCode = 1;
      return;
    }
  }
}

await main();
