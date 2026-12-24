import { killComputer } from "./computer";
import { forgetConnections } from "./connections";
import { oneLogger } from "./runtime";

/**
 * What an account leaves outside the database. Call it before the user row is deleted:
 * the `one_*` rows go with the user (`ON DELETE CASCADE`), the sandbox would not. A
 * sandbox that cannot be removed now is logged and expires at the provider.
 */
export async function deleteAccountData(userId: string): Promise<void> {
  await forgetConnections(userId);
  await killComputer(userId).catch((error) =>
    oneLogger().error("[one] remove computer of deleted account", error),
  );
}
