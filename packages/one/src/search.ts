import { oneConfig } from "./runtime";

const EXA_SEARCH_URL = "https://api.exa.ai/search";
const REQUEST_TIMEOUT_MS = 30_000;
const RESULTS = 6;

export type WebSearchResult = {
  title: string;
  url: string;
  publishedDate?: string;
  highlights?: string[];
};

type ExaResponse = {
  results?: {
    title?: string | null;
    url: string;
    publishedDate?: string | null;
    highlights?: string[];
  }[];
  error?: string;
};

/** Search the web with Exa (the `webSearch` tool): titles, links and the matching passages. */
export async function webSearch(query: string): Promise<{ results: WebSearchResult[] }> {
  const apiKey = oneConfig().exaApiKey;
  if (!apiKey) throw new Error("Web search is not available on this server.");
  const response = await fetch(EXA_SEARCH_URL, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey },
    body: JSON.stringify({
      query: query.trim(),
      type: "auto",
      numResults: RESULTS,
      contents: { highlights: { maxCharacters: 800 } },
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const payload = (await response.json().catch(() => ({}))) as ExaResponse;
  if (!response.ok) {
    throw new Error(`Web search failed (${response.status}): ${payload.error ?? "unknown error"}`);
  }
  return {
    results: (payload.results ?? []).map((item) => ({
      title: item.title?.trim() || item.url,
      url: item.url,
      ...(item.publishedDate ? { publishedDate: item.publishedDate } : {}),
      ...(item.highlights?.length ? { highlights: item.highlights } : {}),
    })),
  };
}
