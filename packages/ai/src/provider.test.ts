import { generateText } from "ai";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createDeniUtilityModel, getAnthropicModelId } from "./deni-api";
import { getModelDefinition } from "./models";
import { createCatalogLanguageModel, isCatalogProviderUnavailableError } from "./provider";

type SentRequest = { url: string; headers: Headers; body: Record<string, unknown> };

/**
 * Answers every request like the Deni AI API (Chat Completions or Messages, by path) and
 * records what was sent.
 */
function mockDeniApi() {
  const sent: SentRequest[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    sent.push({
      url,
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    });
    if (url.endsWith("/messages")) {
      return Response.json({
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: "anthropic/claude-haiku-5.5",
        content: [{ type: "text", text: "ok" }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      });
    }
    return Response.json({
      id: "chatcmpl-test",
      object: "chat.completion",
      created: 0,
      model: "test",
      choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    });
  });
  return sent;
}

function catalogModel(id: string) {
  const model = getModelDefinition(id);
  if (!model) throw new Error(`no catalog model ${id}`);
  return model;
}

const keys = { deniApiKey: "deni_test", deniApiBaseUrl: "https://deni.example/v1" };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getAnthropicModelId", () => {
  test("names a catalog model the way Anthropic does", () => {
    expect(getAnthropicModelId("anthropic/claude-haiku-5.5")).toBe("claude-haiku-5-5");
    expect(getAnthropicModelId("claude-fable-5.2")).toBe("claude-fable-5-2");
    expect(getAnthropicModelId("claude-opus-5.5")).toBe("claude-opus-5-5");
  });
});

describe("createCatalogLanguageModel", () => {
  test("calls OpenAI models on Chat Completions and Anthropic models on Messages", async () => {
    const sent = mockDeniApi();
    for (const id of ["gpt-6-luna", "claude-haiku-5.5"]) {
      const { model, providerOptions } = createCatalogLanguageModel({
        model: catalogModel(id),
        keys,
      });
      await generateText({ model, providerOptions, prompt: "hi" });
    }
    expect(sent.map((request) => request.url)).toEqual([
      "https://deni.example/v1/chat/completions",
      "https://deni.example/v1/messages",
    ]);
    expect(sent.map((request) => request.body.model)).toEqual([
      "openai/gpt-6-luna",
      "claude-haiku-5-5",
    ]);
    expect(sent[0]!.headers.get("authorization")).toBe("Bearer deni_test");
    expect(sent[1]!.headers.get("x-api-key")).toBe("deni_test");
  });

  test("asks Anthropic models for prompt caching, adaptive thinking and the effort", async () => {
    const sent = mockDeniApi();
    const { model, providerOptions } = createCatalogLanguageModel({
      model: catalogModel("claude-sonnet-5.5"),
      reasoningEffort: "high",
      keys,
      anthropicOptions: {
        thinking: { type: "adaptive", blockBinding: { prefixMismatchBehavior: "drop_block" } },
      },
    });
    await generateText({ model, providerOptions, prompt: "hi" });
    expect(sent[0]!.body).toMatchObject({
      model: "claude-sonnet-5-5",
      cache_control: { type: "ephemeral" },
      output_config: { effort: "high" },
      thinking: {
        type: "adaptive",
        block_binding: { prefix_mismatch_behavior: "drop_block" },
      },
    });
    expect(sent[0]!.headers.get("anthropic-beta")).toContain(
      "thinking-binding-controls-2026-08-01",
    );
  });

  test("sends OpenAI models their effort, without Anthropic's options", async () => {
    const sent = mockDeniApi();
    const { model, providerOptions } = createCatalogLanguageModel({
      model: catalogModel("gpt-6.2-sol"),
      reasoningEffort: "medium",
      keys,
    });
    await generateText({ model, providerOptions, prompt: "hi" });
    expect(sent[0]!.body.reasoning_effort).toBe("medium");
    expect(sent[0]!.body).not.toHaveProperty("cache_control");
    expect(sent[0]!.body).not.toHaveProperty("thinking");
  });

  test("sends DeepSeek on Chat Completions under its author's id, with its effort", async () => {
    const sent = mockDeniApi();
    const { model, providerOptions } = createCatalogLanguageModel({
      model: catalogModel("deepseek-v4.1-flash"),
      reasoningEffort: "max",
      keys,
    });
    await generateText({ model, providerOptions, prompt: "hi" });
    expect(sent[0]!.body.model).toBe("deepseek/deepseek-v4.1-flash");
    expect(sent[0]!.body.reasoning_effort).toBe("max");
    expect(sent[0]!.body).not.toHaveProperty("cache_control");
  });

  test("fails with a recognizable error without the Deni AI API key", () => {
    let error: unknown;
    try {
      createCatalogLanguageModel({ model: catalogModel("claude-haiku-5.5"), keys: {} });
    } catch (caught) {
      error = caught;
    }
    expect(isCatalogProviderUnavailableError(error)).toBe(true);
  });
});

describe("createDeniUtilityModel", () => {
  test("calls Claude Haiku 5.5 on Messages, with the effort it is given", async () => {
    const sent = mockDeniApi();
    await generateText({
      model: createDeniUtilityModel(
        { apiKey: "deni_test", baseURL: keys.deniApiBaseUrl },
        { effort: "low" },
      ),
      prompt: "hi",
    });
    await generateText({
      model: createDeniUtilityModel({ apiKey: "deni_test", baseURL: keys.deniApiBaseUrl }),
      prompt: "hi",
    });
    expect(sent.map((request) => request.url)).toEqual(
      Array(2).fill("https://deni.example/v1/messages"),
    );
    expect(sent[0]!.body).toMatchObject({
      model: "claude-haiku-5-5",
      output_config: { effort: "low" },
    });
    expect(sent[1]!.body).not.toHaveProperty("output_config");
  });
});
