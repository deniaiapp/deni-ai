import {
  type ComparisonDetail,
  type ComparisonListResponse,
  continueComparisonBodySchema,
  type CreatedId,
  saveComparisonBodySchema,
} from "@deniai/client-contract";
import { COMPARISON_SIDE_BODY_LIMIT } from "@/lib/trpc/limits";
import {
  caller,
  clientJson,
  type ClientRequestContext,
  isoDate,
  NO_STORE,
  readBody,
} from "./context";

/** `/comparisons/*` of the native client API, over the `chat` tRPC router. */

export async function listComparisons(context: ClientRequestContext) {
  const rows = await (await caller(context)).chat.getComparisons();
  const body: ComparisonListResponse = {
    comparisons: rows.map((row) => ({
      id: row.id,
      title: row.title,
      leftName: row.leftName,
      rightName: row.rightName,
      updatedAt: isoDate(row.updatedAt),
    })),
  };
  return clientJson(body);
}

export async function getComparison(context: ClientRequestContext, [id]: string[]) {
  const row = await (await caller(context)).chat.getComparison({ id: id! });
  const body: ComparisonDetail = {
    id: row.id,
    title: row.title,
    leftModel: row.leftModel,
    rightModel: row.rightModel,
    leftName: row.leftName,
    rightName: row.rightName,
    leftSettings: row.leftSettings,
    rightSettings: row.rightSettings,
    leftMessages: row.leftMessages as ComparisonDetail["leftMessages"],
    rightMessages: row.rightMessages as ComparisonDetail["rightMessages"],
  };
  return clientJson(body);
}

async function saveComparison(context: ClientRequestContext, id?: string) {
  // Two transcripts, each as large as a chat request.
  const input = await readBody(
    context.request,
    saveComparisonBodySchema,
    2 * COMPARISON_SIDE_BODY_LIMIT,
  );
  const saved = await (await caller(context)).chat.saveComparisonSession({ ...input, id });
  const body: CreatedId = { id: saved };
  return clientJson(body, id ? 200 : 201);
}

export async function createComparison(context: ClientRequestContext) {
  return saveComparison(context);
}

export async function replaceComparison(context: ClientRequestContext, [id]: string[]) {
  return saveComparison(context, id!);
}

export async function continueComparison(context: ClientRequestContext) {
  const { messages } = await readBody(
    context.request,
    continueComparisonBodySchema,
    COMPARISON_SIDE_BODY_LIMIT,
  );
  const body: CreatedId = {
    id: await (await caller(context)).chat.saveComparison({ messages }),
  };
  return clientJson(body, 201);
}

export async function deleteComparison(context: ClientRequestContext, [id]: string[]) {
  await (await caller(context)).chat.deleteComparison({ id: id! });
  return new Response(null, { status: 204, headers: NO_STORE });
}
