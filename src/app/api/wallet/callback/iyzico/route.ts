import { getD1 } from "@/lib/db";

// ...
const d1 = await getD1();

const claimResult = await d1
  .prepare(
    `UPDATE "Transaction"
     SET "status" = 'completed'
     WHERE "id" = ? AND "status" = 'pending'`
  )
  .bind(transactionId)
  .run();

const claimedChanges = Number(
  (claimResult as { meta?: { changes?: number } })?.meta?.changes ?? 0
);

if (claimedChanges === 1) {
  await d1
    .prepare(
      `UPDATE "User"
       SET "walletBalance" = "walletBalance" + ?,
           "updatedAt" = CURRENT_TIMESTAMP
       WHERE "id" = ?`
    )
    .bind(Number(transaction.amount), transaction.userId)
    .run();
}
