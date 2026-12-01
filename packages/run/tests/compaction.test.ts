import { afterAll, beforeAll, it } from "vitest";
import { getAnthropicModelId } from "@deniai/ai/deni-api";
import { configureRunForTest, createRunTestDb, seedTestUser, type RunTestDb } from "../src/testing";
import type { UIMessage } from "ai";

let testDb: RunTestDb;

beforeAll(async () => {
  testDb = await createRunTestDb();
  configureRunForTest(testDb, { config: { deniApiKey: "test-key" } });
}, 60_000);

afterAll(async () => {
  await testDb.pglite.close();
});

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

// Compaction: a long conversation is summarized once, the summary replaces the older turns for
// the model, tool results reach the summary, and teammates replying at once share one summary.
it("compaction summarizes long threads once and shares parallel compactions", async () => {
  const store = await import("../src/data/store");
  const { compactThread } = await import("../src/agent/compaction");
  const { SUMMARY_MODEL_ID } = await import("../src/agent/model");
  const { COMPACT_TOKEN_LIMIT, isCompaction, messagesForModel } =
    await import("../src/chat/messages");

  // The summary model echoes what it was shown: TEN_ACTIVE once it has seen the subscription
  // result or a summary carrying it, so the test can follow it through parts and merges.
  const calls: { model: string; body: string }[] = [];
  let failing = false;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).endsWith("/messages")) return realFetch(input, init);
    const body = String(init?.body ?? "");
    calls.push({ model: JSON.parse(body).model, body });
    // Let parallel callers pile up before answering, as a real request would.
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (failing) return new Response("unavailable", { status: 503 });
    const content = `- ${body.includes("10 active") || body.includes("TEN_ACTIVE") ? "TEN_ACTIVE" : "other work"} (summary ${calls.length})`;
    return Response.json({
      id: "msg-1",
      type: "message",
      role: "assistant",
      model: SUMMARY_MODEL_ID,
      content: [{ type: "text", text: content }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 1_000, output_tokens: 200 },
    });
  }) as typeof fetch;

  const userId = "c1";
  await seedTestUser(testDb.pglite, userId);
  const initial = await store.readStore(userId);
  const thread = initial.threads.find((item) => item.kind === "dm" && item.botIds[0] === "ops");
  assert(Boolean(thread), "seeded ops DM missing");
  const threadId = thread!.id;
  const bot = initial.bots.find((item) => item.id === "ops")!;
  const load = () => store.loadMessages(userId, threadId);
  const compact = (messages: UIMessage[]) => compactThread({ userId, threadId, bot, messages });

  // Each turn is 1/40 of the limit, so 40 turns call for a compaction.
  const pad = "x".repeat(Math.ceil(COMPACT_TOKEN_LIMIT / 80) * 4);
  const turn = (index: number): UIMessage[] => [
    { id: `u${index}`, role: "user", parts: [{ type: "text", text: `request ${index} ${pad}` }] },
    {
      id: `a${index}`,
      role: "assistant",
      parts: [
        ...(index === 1
          ? [
              {
                type: "tool-mcp",
                toolCallId: "subs",
                state: "output-available",
                input: { name: "list_subscriptions" },
                output: { content: [{ type: "text", text: "sub_0 … sub_9, 10 active" }] },
              },
            ]
          : []),
        { type: "text", text: `done ${index} ${pad}` },
      ],
    } as UIMessage,
  ];
  const turns = (from: number, to: number) =>
    Array.from({ length: to - from }, (_, offset) => turn(from + offset)).flat();
  const ask = (id: string): UIMessage => ({
    id,
    role: "user",
    parts: [{ type: "text", text: `question ${id}` }],
  });

  // A short conversation is left alone, without a model call.
  await store.saveMessages(userId, threadId, [...turns(1, 3), ask("q0")]);
  assert(
    (await compact(await load())).length === (await load()).length && calls.length === 0,
    "short conversation compacted",
  );

  // A long one is summarized with the cheap model, in parts at once and then merged, tool results
  // included and the newest turns left out.
  await store.saveMessages(userId, threadId, [...turns(3, 45), ask("q1")]);
  const compacted = await compact(await load());
  assert(
    calls.length > 1 && calls.every((call) => call.model === getAnthropicModelId(SUMMARY_MODEL_ID)),
    `summary calls: ${calls.map((call) => call.model)}`,
  );
  assert(
    calls.some((call) => call.body.includes("10 active") && call.body.includes("request 1 ")),
    "the oldest turns and their tool results must be summarized",
  );
  assert(
    calls.at(-1)!.body.includes("already summarized in parts") &&
      calls.at(-1)!.body.includes("TEN_ACTIVE"),
    "the parts must be merged last",
  );
  assert(
    !calls.some((call) => call.body.includes("question q1")),
    "the newest turn must not be summarized",
  );
  const stored = await load();
  assert(
    isCompaction(stored.at(-1)!) && compacted.at(-1)?.id === stored.at(-1)?.id,
    "the compaction marker was not saved",
  );

  // The model sees the merged summary, the recent turns, and the new question; not the summarized turns.
  const view = JSON.stringify(messagesForModel(stored));
  assert(
    view.includes("TEN_ACTIVE") && view.includes("question q1") && !view.includes("request 1 "),
    "model view after compaction",
  );

  // Asking again right away does not summarize again.
  let made = calls.length;
  await compact(stored);
  assert(calls.length === made, "compacted again without new messages");

  // A resumed turn (the last message is the reply) is never compacted.
  await store.saveMessages(userId, threadId, [...turns(45, 85)]);
  await compact(await load());
  assert(calls.length === made, "a resumed turn was compacted");

  // Teammates replying at once share one compaction, which extends the one before.
  await store.saveMessages(userId, threadId, [ask("q2")]);
  const current = await load();
  const [first, second] = await Promise.all([compact(current), compact(current)]);
  const shared = calls.slice(made);
  assert(
    shared.length > 0 && first.at(-1)?.id === second.at(-1)?.id,
    "parallel compactions were not shared",
  );
  assert(
    shared.filter((call) => call.body.includes("Summary so far")).length === 1 &&
      shared.at(-1)!.body.includes("TEN_ACTIVE"),
    "a new compaction must extend the last summary once",
  );
  assert(
    !shared.some((call) => call.body.includes("request 1 ")),
    "already summarized turns were sent again",
  );
  assert((await load()).filter(isCompaction).length === 2, "expected one marker per compaction");

  // A very long history is summarized in a bounded number of parts; older messages are left out.
  made = calls.length;
  await store.saveMessages(userId, threadId, [...turns(85, 300), ask("q3")]);
  await compact(await load());
  assert(
    calls.length - made <= 11 && calls.at(-1)!.body.includes("too long to include"),
    `long history: ${calls.length - made} calls`,
  );

  // If summarizing fails, the thread is returned unchanged and nothing is saved.
  await store.saveMessages(userId, threadId, [...turns(300, 345), ask("q4")]);
  const before = await load();
  failing = true;
  const logError = console.error;
  console.error = () => undefined;
  const failed = await compact(before);
  console.error = logError;
  assert(
    failed.length === before.length && (await load()).length === before.length,
    "a failed compaction changed the thread",
  );

  globalThis.fetch = realFetch;
}, 120_000);
