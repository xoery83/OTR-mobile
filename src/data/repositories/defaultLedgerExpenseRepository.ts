import { requireActiveUserId } from "@/data/auth/authRepository";
import { openDatabase } from "@/data/db/database";

import { createLedgerExpenseRepository } from "./ledgerExpenseRepository";
import { createTripCoreV2Repository } from "./tripCoreV2Repository";
import { tripCoreSha256Hex } from "./tripCoreSha256";

export async function getDefaultLedgerExpenseRepository() {
  const database = await openDatabase();
  const core = createTripCoreV2Repository(database, requireActiveUserId, tripCoreSha256Hex);
  return createLedgerExpenseRepository(
    database, requireActiveUserId, core.readNewExpenseItemSourceWithinTransaction,
  );
}
