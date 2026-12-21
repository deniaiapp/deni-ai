import { createTRPCContext } from "@trpc/tanstack-react-query";

import type { AppRouter } from "@/server/api/root";

/**
 * `useTRPC()` returns TanStack Query options, keys and filters for the router:
 * `useQuery(trpc.a.b.queryOptions(input))`, `useMutation(trpc.a.b.mutationOptions())`,
 * `queryClient.invalidateQueries(trpc.a.b.pathFilter())`. It is the same object on
 * every render, so it belongs in dependency arrays; `trpc.a.b` is not.
 */
export const { TRPCProvider, useTRPC } = createTRPCContext<AppRouter>();
