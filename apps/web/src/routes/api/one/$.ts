import { createFileRoute } from "@tanstack/react-router";

const handle = async ({ request, params }: { request: Request; params: { _splat?: string } }) =>
  (await import("@/server/http/one/router")).handleOneApi(request, params._splat ?? "");

/** Deni One's API (`/api/one/*`); see src/server/http/one/router.ts. */
export const Route = createFileRoute("/api/one/$")({
  server: {
    handlers: { GET: handle, POST: handle, PATCH: handle, DELETE: handle },
  },
});
