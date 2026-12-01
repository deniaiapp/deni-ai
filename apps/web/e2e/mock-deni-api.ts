/**
 * Stand-in for the Deni AI API during the end-to-end tests: the app under test points
 * `DENI_API_BASE_URL` here, so no real provider is called and answers are
 * deterministic. It speaks both formats the app uses: OpenAI chat completions
 * (`/chat/completions`) and Anthropic messages (`/messages`, Claude models).
 *
 * - The answer is `Mock reply: <last user text>`.
 * - A last user message containing `[slow]` streams for about ten seconds, so a test
 *   can stop the generation while it runs.
 * - A structured-output request (`response_format`, or Anthropic's
 *   `output_config.format`; e.g. memory extraction) gets an empty memory result.
 *
 * Run with `node e2e/mock-deni-api.ts` (Node strips the types); the port is
 * `MOCK_DENI_API_PORT` (default 4010).
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

const port = Number(process.env.MOCK_DENI_API_PORT ?? 4010);

type TextBlocks = string | Array<{ type: string; text?: string }>;
type ChatMessage = { role: string; content: TextBlocks };
type ChatRequest = {
  model?: string;
  /** Anthropic's system prompt (messages requests). */
  system?: TextBlocks;
  messages?: ChatMessage[];
  stream?: boolean;
  response_format?: unknown;
  output_config?: { format?: unknown };
};

export const SLOW_MARKER = "[slow]";

function blocksText(content: TextBlocks | undefined): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  return content.map((part) => (part.type === "text" ? (part.text ?? "") : "")).join("");
}

function messageText(message: ChatMessage): string {
  return blocksText(message.content);
}

function wantsStructuredOutput(request: ChatRequest): boolean {
  return Boolean(request.response_format ?? request.output_config?.format);
}

function lastUserText(request: ChatRequest): string {
  const lastUser = request.messages?.findLast((message) => message.role === "user");
  return lastUser ? messageText(lastUser).trim() : "";
}

/** The chat title request (src/lib/chat.ts): answer with the title an untitled chat has. */
function isTitleRequest(request: ChatRequest): boolean {
  const isTitlePrompt = (text: string) => text.startsWith("You are a title generator");
  return (
    isTitlePrompt(blocksText(request.system)) ||
    Boolean(
      request.messages?.some(
        (message) => message.role === "system" && isTitlePrompt(messageText(message)),
      ),
    )
  );
}

function answerFor(request: ChatRequest): string {
  if (wantsStructuredOutput(request)) return JSON.stringify({ hasNew: false, memories: [] });
  if (isTitleRequest(request)) return "New Chat";
  return `Mock reply: ${lastUserText(request)}`;
}

async function readJson(request: IncomingMessage): Promise<ChatRequest> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as ChatRequest;
}

const usage = { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 };

function sendCompletion(response: ServerResponse, model: string, content: string) {
  response.writeHead(200, { "content-type": "application/json" });
  response.end(
    JSON.stringify({
      id: `chatcmpl-e2e-${Date.now()}`,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
      usage,
    }),
  );
}

async function streamCompletion(
  request: IncomingMessage,
  response: ServerResponse,
  model: string,
  content: string,
  slow: boolean,
) {
  const id = `chatcmpl-e2e-${Date.now()}`;
  const created = Math.floor(Date.now() / 1000);
  let closed = false;
  request.on("close", () => {
    closed = true;
  });
  const send = (payload: unknown) => {
    if (!closed) response.write(`data: ${JSON.stringify(payload)}\n\n`);
  };
  const chunk = (delta: Record<string, unknown>, finishReason: string | null = null) => ({
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  });

  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  send(chunk({ role: "assistant", content: "" }));

  // Word by word, so the client sees a real stream.
  const pieces = content.split(/(?<= )/);
  const extra = slow ? 40 : 0;
  for (const piece of pieces) {
    send(chunk({ content: piece }));
  }
  for (let index = 0; index < extra && !closed; index++) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    send(chunk({ content: ` …${index}` }));
  }
  send(chunk({}, "stop"));
  send({ id, object: "chat.completion.chunk", created, model, choices: [], usage });
  if (!closed) response.end("data: [DONE]\n\n");
}

const anthropicUsage = { input_tokens: 20, output_tokens: 10 };

function sendMessage(response: ServerResponse, model: string, content: string) {
  response.writeHead(200, { "content-type": "application/json" });
  response.end(
    JSON.stringify({
      id: `msg_e2e_${Date.now()}`,
      type: "message",
      role: "assistant",
      model,
      content: [{ type: "text", text: content }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: anthropicUsage,
    }),
  );
}

/** Anthropic's Messages event stream, word by word. */
async function streamMessage(
  request: IncomingMessage,
  response: ServerResponse,
  model: string,
  content: string,
  slow: boolean,
) {
  let closed = false;
  request.on("close", () => {
    closed = true;
  });
  const send = (event: string, payload: unknown) => {
    if (!closed) response.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
  };
  const text = (piece: string) =>
    send("content_block_delta", {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: piece },
    });

  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  send("message_start", {
    type: "message_start",
    message: {
      id: `msg_e2e_${Date.now()}`,
      type: "message",
      role: "assistant",
      model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: anthropicUsage.input_tokens, output_tokens: 1 },
    },
  });
  send("content_block_start", {
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  });
  for (const piece of content.split(/(?<= )/)) text(piece);
  for (let index = 0; slow && index < 40 && !closed; index++) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    text(` …${index}`);
  }
  send("content_block_stop", { type: "content_block_stop", index: 0 });
  send("message_delta", {
    type: "message_delta",
    delta: { stop_reason: "end_turn", stop_sequence: null },
    usage: { output_tokens: anthropicUsage.output_tokens },
  });
  send("message_stop", { type: "message_stop" });
  if (!closed) response.end();
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    if (request.method === "GET" && url.pathname === "/health") {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("ok");
      return;
    }
    if (request.method === "POST" && url.pathname.endsWith("/chat/completions")) {
      const body = await readJson(request);
      const model = body.model ?? "anthropic/claude-haiku-5.5";
      const content = answerFor(body);
      const slow = !wantsStructuredOutput(body) && lastUserText(body).includes(SLOW_MARKER);
      if (body.stream) {
        await streamCompletion(request, response, model, content, slow);
      } else {
        sendCompletion(response, model, content);
      }
      return;
    }
    if (request.method === "POST" && url.pathname.endsWith("/messages")) {
      const body = await readJson(request);
      const model = body.model ?? "claude-haiku-5-5";
      const content = answerFor(body);
      const slow = !wantsStructuredOutput(body) && lastUserText(body).includes(SLOW_MARKER);
      if (body.stream) {
        await streamMessage(request, response, model, content, slow);
      } else {
        sendMessage(response, model, content);
      }
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end(
      JSON.stringify({ error: { message: `No mock for ${request.method} ${url.pathname}` } }),
    );
  } catch (error) {
    response.writeHead(500, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: { message: String(error) } }));
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`[mock-deni-api] listening on http://127.0.0.1:${port}`);
});
