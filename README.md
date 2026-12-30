# VR Hub Management

Windows desktop software for managing production, stock, sales and invoicing across stores. Built with Electron, React, TypeScript and SQLite.

A production run consumes raw materials and adds finished goods to inventory. A cash sale draws down that inventory and creates accounting entries. VR Hub keeps the changes for each operation in a single transaction so a failed sale cannot leave a cash entry behind.

## What happens when an operation fails?

| Scenario | Expected behavior | Regression tests |
| --- | --- | --- |
| A cashier sells more units than are available | The sale fails without partial accounting entries. | [Inventory](electron/database/inventoryTransactions.test.mts) |
| One invoice fails in a batch | The batch rolls back, including the invoice number counter. | [Billing](electron/database/billingTransactions.test.mts) |
| A weekly import reuses an order already linked to an invoice | The conflicting batch rolls back its invoices and source links together. | [Weekly invoicing](electron/database/billingTransactions.test.mts) |
| A payment references another company's invoice | Balances and payment history stay unchanged. | [Payment allocation](electron/database/billingTransactions.test.mts) |
| The interface misses an update notification | The renderer can recover the latest availability state. | [Updater](electron/updater/updateState.test.mts) |

## Device roles and recovery

The [viewer policy](electron/device/viewerPolicy.test.mts) lets a secondary device read business data while blocking writes, cloud publishing and unrecognized IPC channels.

[Snapshot retention](electron/database/backupPolicy.test.mts) keeps recent backups and one daily snapshot within the retention window. Cleanup skips files it cannot identify as managed snapshots. During migration, [backup selection](electron/database/cloudBackupSelection.test.mts) prefers the new VR Hub backup even when a legacy file has a later timestamp. Once a primary backup has been verified, the legacy file no longer qualifies as a fallback.

## Run the checks

Use a recent Node.js release with built-in TypeScript stripping and npm. From the repository root, run the following commands.

```sh
npm ci
npm run typecheck
npm run lint
npm test
```

For a focused review of transaction behavior, run the two database suites directly.

```sh
node --test --experimental-strip-types electron/database/inventoryTransactions.test.mts electron/database/billingTransactions.test.mts
```

See the [changelog](CHANGELOG.md) for release history.
