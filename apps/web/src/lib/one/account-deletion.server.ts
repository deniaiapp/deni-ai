import { env } from "@/env";
import { ensureOneConfigured } from "@/lib/one/runtime.server";

/**
 * Better Auth `databaseHooks.user.delete` step for Deni One: the account's sandbox is
 * killed while its `one_agents` row still names it; the `one_*` rows then go with the
 * user. It never throws: cleanup must not block account deletion.
 */
export const accountDeletionOneHooks = {
  before: async (user: { id: string }) => {
    try {
      if (!env.ONE_ENABLED || !ensureOneConfigured().ok) return;
      const { deleteAccountData } = await import("@deniai/one/account");
      await deleteAccountData(user.id);
    } catch (error) {
      console.error("[one] Failed to remove the sandbox before account deletion", error);
    }
  },
  after: async () => undefined,
};
