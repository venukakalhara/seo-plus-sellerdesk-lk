# SEO PLUS SellerDesk LK

## Current POS implementation

The local application includes seller/admin login, subscription access, customers/catalogue, whole-unit inventory, suppliers/purchasing, physical returns, discounted orders, customer credits/refunds, cancellation with stock release, expense/reversal records, cash drawer shifts, date-filtered reports and printable invoices/receipts. The historical stage notes below describe incremental work; stage 6 supersedes earlier statements about missing refunds, discounts, purchasing and cash shifts.

**Live rollout is pending.** After existing migrations 001?004, apply 005 if not already applied, then `supabase/migrations/202612010006_pos_operations.sql` once. Do not rerun previously successful migrations. Refresh all frontend tabs after updating the backend. No privileged database credentials are in the frontend and this implementation has not applied stage 6 remotely.

This is an online, single-owner, single-location POS. It is not an offline application, multi-branch warehouse system, tax engine, payment gateway, courier/COD reconciliation system, or full accounting package. Cash/bank entries record money moved externally; they do not transfer money themselves.


A mobile-first subscription workspace for Sri Lankan business owners, using React, strict TypeScript, Vite, Supabase Auth and PostgreSQL.

## Stage 4: inventory for the POS workflow

Run only `supabase/migrations/202612010004_inventory.sql` after stage 3, then refresh all app tabs. It adds Inventory to the seller workspace. Legacy order/catalogue-write RPCs lose browser execution privileges; the new order flow is the only client sale path, preventing old endpoints from skipping stock checks.

1. Products / Services → add or edit a **Product**, enable **Track inventory**, and set the low-stock alert level. Services do not track stock. Once enabled, tracking cannot be disabled; archive the item instead to preserve the ledger.
2. Inventory → Adjust stock → Add stock. Record the actual opening quantity with reason `Opening stock`. Existing products default to untracked with zero stock; old sales are never retroactively deducted.
3. Use Add from products / services in New order to select that product. Saving the order commits its quantities immediately, even when only partially paid. Delivery does not deduct again. Custom lines do not represent tracked stock; they are for custom products/services.
4. Inventory shows available units, low-stock/out-of-stock filters, and paginated movement history. Add restocks or remove damaged units with a reason; corrections are additional movements, never edits to history. These quantities are available-to-sell balances, not a separate warehouse physical/reserved-stock model.
5. A saved order, its payment, and all stock deductions are one transaction. Duplicate product lines are combined for stock validation. An insufficient item rolls back the whole sale, including its advance payment. Retry UUIDs prevent duplicate deductions and adjustments.

All stock writes and order creation lock the shop row, serializing competing sales and adjustments. Automated embedded PostgreSQL tests cover the last-unit boundary, atomic rollback, retries, access control and ledger reconciliation. A real multi-connection race test remains part of staging validation; the embedded engine is not proof of concurrent remote sessions.

Historical stage-4 scope: whole-unit stock foundation. Stages 5?6 below add supplier purchasing, returns, cancellation/restocking, discounts and cash shifts. Fractional quantities, camera scanning and offline operation remain outside scope.

## Stage 3: due dates and PDF documents

For the existing project, run only `supabase/migrations/202612010003_due_dates_documents.sql` in SQL Editor once, after stage 2. Existing orders retain their balances and start without a due date.

- New order has an optional fulfilment due date. View order allows editing/removing it while the subscription is active and the order is not delivered. Updates have stale-edit protection and an immutable `order_due_events` audit trail.
- Dashboard Due today / Overdue buttons filter undelivered orders. Counts use the database's current Asia/Colombo date; these are in-app reminders, not automated emails or notifications. Refresh the page to update counts/date after leaving it open overnight.
- View order → Invoice PDF opens a printable document. Each recorded payment has its own Receipt PDF button. In that window choose **Print / Save as PDF**, then **Save as PDF** in the browser's destination selector. Disable the browser's optional headers/footers for a clean export.
- Documents are generated from one authorised database snapshot. The invoice includes saved items, agreed prices, customer details, due date and current balances. A receipt acknowledges only its selected payment, with current order balances explicitly dated. Private order notes are excluded. These are not tax invoices; no VAT/tax calculation is implemented.
- Expired sellers can export existing records; suspended sellers cannot. PDF generation requires a fresh successful backend read. Allow pop-ups for the app if your browser blocks the document window.
- Browser printing uses installed fonts, including Sinhala/Tamil-capable fonts when available. Verify the exported document on the target device before sending it to a customer.

Acceptance: create an order due today, confirm its reminder, reschedule into the past, then deliver it and confirm it leaves overdue reminders. Export an invoice and a partial-payment receipt; verify their amounts, long descriptions, page breaks and customer text. Automated checks cover 24 scenarios including migration preservation, due-date access, atomic documents and HTML escaping. Remote migration/application and customer-device PDF output need verification after applying the SQL.

## Stage 2 update: customers, catalogue and fulfilment

Implemented: customer name/phone/address with linked order history; products/services with saved prices; search and pagination; editing, archive and restore; selection from saved records in New order; fulfilment status and status history. Order/customer snapshots preserve earlier agreements when directory records change. Payment status stays independent from fulfilment.

For the existing project, run **only** `supabase/migrations/202611300002_seller_tools.sql` once in Supabase SQL Editor. Do not rerun the core migration or bootstrap admin script. This additive migration preserves existing orders/payments, giving older orders status `new` without automatically linking customers. If the project is new, apply both migrations in filename order.

After the migration, refresh the frontend and test:

1. Add a customer in Customers; add a product and a service in Products / Services.
2. Create an order using Choose saved customer and Add from products / services. Custom lines and walk-in customers remain available.
3. Change the catalogue price and customer's contact information. Existing order prices/contact snapshots must stay unchanged. Customer order history lists only explicitly linked orders.
4. In View order, advance New → Preparing → Ready → Delivered. Check Status history and filter the order list by fulfilment. Outstanding amounts must not change.
5. Archive a directory record in Edit. It remains in archived records and old orders, but disappears from new-order choices. Uncheck Archive to restore it.
6. Verify Seller B cannot see or mutate A's directory, linked orders or status history. Expiry allows reads only; suspension blocks business reads and writes.

Historical stage-2 status progression is forward-only. Stage 6 adds audited cancellation and financial credits/refunds; physical returns are in stage 5. Customer history does not guess associations by matching names or phone numbers. Catalogue prices are defaults; sellers may agree a different snapshotted price on each new order. No inventory/stock behavior is implied.

Checks: 17 PostgreSQL tests pass, including the original payment/subscription regression suite. Build includes strict TypeScript checks. Remote stage-2 migration and browser acceptance require the SQL update above; no privileged database credential is stored in the frontend.

## Stage 1 background

Stage 1 is implemented in source: separate admin/seller portals, invitation/password flows, subscription activation/renewal/suspension, multi-item orders, advances, partial payments, order search/pagination, and account-level totals. Money is stored as integer cents. Dates use Asia/Colombo.

The user connected Supabase and confirmed admin/seller login, invitations, subscription activation, order creation, partial payments and persistence across browser sessions. The frontend has not been publicly deployed. Without configuration, sign-in is disabled and setup instructions appear. There is no demo login or localStorage business database. Supabase can persist its authentication session in browser storage; business records live only in PostgreSQL.

Remaining stages: stock reservations, bookings/delivery details, cancellation/returns, COD reconciliation, expenses and date-filtered reports. Do not use the app for live trading until backend acceptance checks pass and the required business workflows are complete.

## 1. Run on this computer

Use Node.js 22.12+ and npm. From this folder:

```powershell
npm ci
Copy-Item .env.example .env.local
npm run dev
```

Skip the copy if `.env.local` already exists. Never overwrite existing credentials. Open Vite's printed URL (normally `http://127.0.0.1:5173`). Seller: `/login`. Admin: `/admin/login`. Invites/recovery: `/auth/password`.

## 2. Create the Supabase project

1. Sign in at https://supabase.com/dashboard and create a project in your own organisation.
2. Name it `seo-plus-sellerdesk-lk`. Choose an available region near your users (for example Singapore). Store its database password privately in your password manager.
3. Wait until it is ready. Open the project's Connect dialog or API settings. Locate the **Project URL** and **publishable key** (or legacy `anon` key).
4. In the local `.env.local`, fill these two values and restart Vite:

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_PUBLISHABLE_OR_ANON_KEY
```

Only a publishable/anon key belongs here. Never use the secret/service-role key in a `VITE_` variable, browser code, Git, or chat.

## 3. Apply the database and Auth settings

For a new, empty project, open **SQL Editor**, paste all of `supabase/migrations/202611290001_core.sql`, and run it once. Keep the versioned migration as the source of truth. Do not repeatedly run it against an existing database.

In **Authentication**:

- Disable public signups (the setting allowing new users to sign up). Keep email/password sign-in enabled.
- Set Site URL to the frontend origin, initially `http://127.0.0.1:5173`.
- Add `http://127.0.0.1:5173/auth/password` to allowed redirects. If using localhost, also add `http://localhost:5173/auth/password`.
- Configure your own SMTP sender for real invitations/recovery. The default email service has recipient/rate restrictions.
- Keep default invite/recovery templates initially. If customising, preserve the confirmation URL and allowed redirect behaviour.

CLI alternative: authenticate with the official Supabase CLI, link the project, and use `supabase db push`. **Choose one initial migration method.** If applied manually, baseline that version in CLI migration history before pushing; do not apply it twice.

## 4. Provision the first admin

1. In **Authentication → Users**, use **Add user → Create new user** for your own admin email. Set a private strong password and confirm the email through the trusted dashboard workflow.
2. Copy the user's UUID.
3. Replace the placeholder in `supabase/bootstrap-admin.sql` with that UUID. Run it in SQL Editor.
4. Sign in at `/admin/login`. No public route can create an admin or change roles.

Do not reuse an admin as a seller. Each invited seller gets one shop and one owner account.

## 5. Deploy the invitation function

The invitation button requires the server-side `invite-seller` function. Choose:

- **Dashboard:** create an Edge Function named `invite-seller`, paste `supabase/functions/invite-seller/index.ts`, and deploy. Disable the gateway's legacy JWT verification for this function. The code verifies the token using `auth.getUser(token)` and checks the stored admin role before privileged actions.
- **CLI:** after sign-in/link, run `supabase functions deploy invite-seller --no-verify-jwt`.

In **Edge Functions → Secrets**, set `APP_URL` to the exact frontend origin, initially `http://127.0.0.1:5173`, without a trailing slash. Supabase supplies `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` inside deployed functions; do not copy server credentials to the frontend.

`APP_URL` controls the invitation redirect and CORS origin. Use that same origin in the browser. Update it and Auth URLs to the deployed HTTPS origin later. Use a separate staging project for simultaneous local/production testing.

Invites create an Auth user, then atomically provision profile/shop/audit records. If provisioning fails, the function attempts to revoke the newly created invitation. An interrupted Auth-to-database operation can require operator repair: inspect Authentication Users and shops before retrying an unresolved invitation. No business access exists without a provisioned shop.

## 6. Staging acceptance checks

Use one admin and two test sellers on a separate staging Supabase project. Never mix tests with live records.

1. Invite A and B. Both receive an email and set a password.
2. Before activation, they see renewal instructions but cannot add orders/payments.
3. Record a confirmed LKR 1,500 subscription transfer for each. Access activates for 30 days.
4. A creates a LKR 5,000 order with LKR 2,000 advance. Outstanding is LKR 3,000.
5. Refresh and sign in from a second browser/device. The same order/balance must appear.
6. B must not see A's order. Test direct API reads and payment writes using A's order UUID as well.
7. Repeat an identical order/payment with the same request UUID. Confirm only one record. A changed payload with that UUID must fail.
8. Expire A using staging SQL Editor. Reads still work; order/payment RPCs fail. Renew through admin and confirm writes return.
9. Renew early: each period adds 30 days to the existing expiry. Repeating the same renewal UUID adds nothing more.
10. Suspend A: business reads/writes fail; support/renewal metadata remains. Restore access: expiry still applies.
11. Verify logout, password recovery, expired invite links, and all main forms at 390px mobile width.

## Calculations and access rules

- Sales = all recorded order totals. Received = customer payment ledger sum. Outstanding = total minus paid. These are all-time totals; only “Orders today” filters to the Sri Lankan calendar date.
- Stage 6 supports customer refunds and cancellation; COD reconciliation is not implemented. Do not record money still held by a courier as a received customer payment.
- Order lines snapshot description, quantity and unit price; totals are computed on the server.
- Order + lines + advance commit atomically. Payment writes lock the shop/order, reject overpayments and update totals in one transaction.
- Retries retain their UUID while the form is open. After an uncertain response, retry that form or inspect records before starting a new form with a new UUID.
- One subscription period is explicitly **30 days**, initially LKR 1,500. It is not a variable-length calendar month. Fee changes affect future invitations; existing shops keep their agreed fee.
- Renewals do not silently remove suspensions. Restore access explicitly.
- Sellers cannot mutate tables directly. RLS restricts reads; narrowly granted server-side RPCs enforce writes. Admin sees subscription data, not private customer sales ledgers.

## Automated and local checks

```powershell
npm test
npm run typecheck
npm run build
```

Tests execute the actual migration in PGlite (embedded PostgreSQL), simulating Supabase Auth roles/uid(). They check isolation, permissions, atomicity, money, retries, renewal, expiry and suspension. They do **not** test remote Supabase API/Auth/SMTP/Edge runtime, multiple real database connections, cross-device browser persistence or stock concurrency.

If Docker Desktop and Supabase CLI are available, use `supabase start`, then `supabase db reset` **only on the disposable local database**. Set frontend values from `supabase status`. Serve the function with `supabase functions serve invite-seller --env-file supabase/functions/.env --no-verify-jwt`, placing `APP_URL=http://127.0.0.1:5173` in that ignored function env file. Use local Studio/Mailpit for the checklist. No full Docker stack was available during initial development.

## Deploy after staging passes

Vercel/Cloudflare Pages: build `npm run build`, output `dist`, Node 22. Configure only the two public VITE values. `vercel.json` and `public/_redirects` provide SPA fallbacks.

Deploy backend migration/function first. Update Auth Site URL, redirect allowlist and function APP_URL to the final frontend origin. Verify the full workflow again on deployed staging before promoting. No live deployment has been performed.

## Backup and restore

Before live usage, enable the appropriate Supabase backup/PITR option and agree a recovery window. Keep encrypted off-site exports, source/migrations, function source, and a separate secure inventory of SMTP/Auth/hosting settings. `backups/` is ignored; never commit dumps or secrets.

Follow Supabase's [CLI backup/restore guide](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore) for the installed CLI version. Export roles, schema and data. Confirm Auth users/identities and app tables are included; a public-schema-only export cannot restore logins.

Restore into a **new staging project first**, using the documented roles → schema → data sequence, a single transaction and stop-on-error. Reconfigure Auth URLs, SMTP and secrets, redeploy the function, then verify both seller logins, ownership, ledger totals and subscription expiry against the backup. A backup is accepted only after this restore drill. Never overwrite production as a test. If Storage is added later, back up object contents separately.

References: [Password Auth](https://supabase.com/docs/guides/auth/passwords), [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Edge deployment](https://supabase.com/docs/guides/functions/deploy), [secrets](https://supabase.com/docs/guides/functions/secrets), [backups](https://supabase.com/docs/guides/platform/backups).


## Inventory operations (stage 5)

Whole units only, one stock location per shop. Apply `supabase/migrations/202612010005_inventory_operations.sql` **once**, after migrations 001?004. For an existing project, paste only this new file into a new Supabase SQL Editor query and run it as one transaction. Do not rerun the earlier inventory migration (004); its existing `track_stock` column is expected. Deploy/reload the updated frontend after the migration succeeds. This local implementation has not applied the new SQL to the live project.

Included:
- Inventory navigation for Stock, Purchases, Suppliers and Activity.
- Product SKU/barcode (shop-unique, including archived products), category and optional average cost. Search stock by name, SKU, barcode or category; catalogue order selection supports SKU/barcode search. Keyboard scanners can type into search; there is no camera scanning.
- Supplier creation, editing, archiving and restoration, with stale-version protection.
- Purchase orders, partial receipts, complete receipts and cancellation of outstanding quantities. Creating a purchase alone does not add stock. Received stock remains when a partially received purchase is cancelled. Supplier payment accounting is not included.
- Stock additions/removals and counted available quantities, with reasons and history. Counts exclude quantities committed to saved orders. A changed balance rejects a stale count; a zero-difference count still appears in Activity.
- Weighted average cost and current available stock value. Unknown costs remain unknown and are excluded from the known-value total; this is not a profit report. Editing average cost revalues current stock and is audited.
- Physical customer returns from delivered tracked orders, bounded by sold quantity minus prior returns. Resellable returns restock once at the original recorded sale cost; damaged returns are logged without restocking. Old sales with no recorded cost retain unknown cost. Returns do not change invoices, customer balances or payment ledgers and do not issue refunds.
- CSV export of the current stock filters, in one database snapshot, maximum 10,000 rows (narrow filters for larger sets). Cost is exported in integer cents. Text cells are protected against spreadsheet formula injection.
- Per-shop permissions, read access after expiry, suspended-access blocking and transactional retry protection. Retrying a form with the same values does not repeat the movement. If changing values after an uncertain response, check history first.

Seller walkthrough after migration:
1. Open Inventory ? Add / manage products. Add a product and enable stock tracking.
2. Return to Inventory ? Details / cost. Set SKU, barcode, category and known unit cost if available.
3. Record existing stock using Adjust stock ? Add stock, with quantity, actual incoming unit cost (or unknown) and reason.
4. Add a supplier under Suppliers. Create a purchase under Purchases. Open it and receive only the units physically delivered; the remaining quantities stay open.
5. Save an order using the tracked catalogue product. Confirm stock falls once. Deliver it, then open Inventory returns in order details to test a physical return if needed.
6. Check stock history, Activity, low/out-of-stock filters and CSV export. Test the same screens on a phone before production rollout.

Validation: `npm test` runs database migration/permission/retry/receipt/count/return/export tests plus document/CSV tests. `npm run build` checks TypeScript and production bundling. These are local automated checks, not live browser acceptance or multi-connection database concurrency tests. Batch/expiry/serial tracking, multiple warehouses, supplier returns and automated reorder purchasing are outside this one-location module.


## POS operations (stage 6)

- **Cash drawer:** open a shift with physically counted opening float before cash sales, payments, refunds, expenses or supplier settlements. Bank transfers bypass the cash drawer. Cash in/out records owner float, withdrawals and banking, not income or expenses. Close with physical counted cash; expected and difference are immutable. One shift per shop, shared across devices. Old cash payments are not backfilled into the new shift; the opening float represents actual cash already in hand. Recent history shows 20 shifts and 100 current-shift movements; expected balance uses every movement.
- **Discounts:** fixed LKR amount at creation, nonnegative and less than subtotal (zero-value orders not supported). Order total is after discount; original item prices and the discount are preserved. Retrying the same request cannot repeat stock/payment effects.
- **Credits:** reduce the customer's charge, bounded by original discounted total. They do not move stock or money. Outstanding is `max(total - credits - payments, 0)`; refund owed is `max(payments - total + credits - refunds, 0)`. Original payment ledger is preserved.
- **Cancellation:** undelivered orders only; releases committed stock once, credits remaining value, blocks progression/scheduling/payment. Existing customer payments create refund liability; the refund must be recorded separately. Delivered goods use physical returns plus an appropriate financial credit, rather than cancellation.
- **Refunds:** record actual cash/bank repayment, bounded by refund liability. Physical inventory returns remain separate, so damaged goods need not be restocked. The application never transfers funds.
- **Expenses:** record actual spending by category and method. An audited reversal preserves the original entry and returns cash to the current drawer when applicable. Do not reverse spending that still occurred merely to hide it. Record inventory purchases under Purchases rather than duplicating them as expenses.
- **Supplier account:** only received goods become payable. Payments cannot exceed received value less supplier returns/previous net payments. Supplier returns must be physically sent back, within received and available quantities, and accepted for credit at the purchase unit cost. They remove stock at current average inventory cost and credit the supplier bill at purchase cost. Overpayment caused by a later return becomes money owed by the supplier; record the refund when received. Supplier advance payments and partial negotiated return credits are not supported.
- **Reports:** inclusive Sri Lanka dates, up to 366 days. Sales are reported after discounts on order date; credits/refunds are on their own event date, so earlier-order corrections can make net sales activity negative. Expense reversals apply on reversal date. Money flow includes cash/bank payments and supplier settlements, excludes owner deposits/withdrawals, and is not profit. Current outstanding/refund liability cards are all-time snapshots. Export uses the same displayed report snapshot; CSV monetary values are cents.
- **Documents:** invoices/receipts show discount, credits, refunds, nonnegative outstanding, refund liability and cancellation status. Original receipts remain proof of a specific payment, even when it was later refunded.

### Final integrated acceptance sequence (after both new migrations)

Use a dedicated test shop, with a paid subscription, and test-only products. Do not add fabricated transactions to a real trading ledger.

1. Admin invite/login/renew/suspend/restore and seller password recovery should still work. Open a second seller account to verify isolation.
2. Seller ? Cash drawer ? Open with LKR 1,000 physically counted test float.
3. Create tracked product with opening 10 units at LKR 100; set SKU/barcode/category. Add a supplier and order 5 more at LKR 100. Receive 2, verify 12 stock and partial status, receive 3 and verify 15 stock. Pay the supplier LKR 500 cash; expected drawer LKR 500.
4. Sell 2 units at LKR 200 each, give LKR 50 discount, receive full LKR 350 cash. Verify total 350, stock 13, drawer LKR 850. Print invoice and receipt and inspect mobile layout.
5. Cancel this undelivered order; stock becomes 15 and refund owed LKR 350. Record LKR 350 cash refund; drawer returns to LKR 500. Retry the original request in automated tests to prove no duplicate effects; don't create a second manual transaction.
6. Create another sale, deliver it, record one resellable physical return, then record a financial credit and refund only when appropriate. Confirm stock and money change independently; also test a damaged non-restockable return.
7. Return 1 received purchase unit to supplier. Supplier owes LKR 100 if fully paid. Record that refund cash. Verify stock falls once and supplier balance clears.
8. Record a cash expense LKR 50, reverse it with a reason, then make a cash-out LKR 100. Check each drawer movement. Count physical cash, close, and verify expected/count/difference. Cash writes without an open shift must fail; bank writes remain available.
9. Check date reports, current outstanding/refund liability, product movement history, customer history, CSV exports, archived suppliers/products and low/out-of-stock filters.
10. Expire the subscription: reads allowed, all writes denied. Suspend: business reads and writes denied. Test keyboard operation and narrow/mobile screens.

Local automated checks pass against actual migrations in PGlite and TypeScript/Vite build. Live Supabase Auth, browser visual/mobile acceptance, multiple concurrent PostgreSQL sessions, email delivery and deployment are still separate acceptance checks. Browser access host was unavailable and the SellerDesk native window was minimized during this implementation; visual acceptance was not claimed.

## Business profile and branding (stage 7)

Apply `supabase/migrations/202612010007_business_profile.sql` once after 001�006. It creates `business_profiles`, the private `business-logos` Storage bucket, owner-scoped Storage policies, a version-checked profile save RPC, and branded document data. The SQL expects the standard Supabase Storage schema. Do not manually create a public bucket with this name.

Seller ? **Business settings** collects business name/type, owner/contact name, phone, optional WhatsApp/business email, shop address, optional registration number, receipt message and return policy. The sign-in email, ownership, subscription and shop reference remain unchanged. An active seller without a completed profile is directed to setup; subscription and settings remain reachable. Inactive shops can read existing details and complete setup after renewal/activation. Suspended shops cannot read the profile or logo.

Logo input accepts PNG/JPEG/WebP up to 2 MB and 4096 � 4096. The browser decodes and re-encodes it as PNG, scaled within 1024 � 1024; the bucket accepts PNG up to 2 MB. Random immutable filenames prevent replacement races. Save updates the profile reference; **Remove logo on save** clears it. Replaced/abandoned uploaded objects remain private for administrator retention cleanup via the Storage API; never delete Storage object metadata directly through SQL. Profile saves retry safely, and stale edits from another tab are rejected.

Invoices and receipts embed the downloaded PNG and display business address/phone/WhatsApp/email, optional registration number and footer text. The private owner/contact name is not included in document data. Document generation warns if the logo could not be downloaded and opens the text document without it. Reprints use the current profile; previously downloaded PDFs do not change. HTML text is escaped and only PNG data URLs are accepted for the logo.

Automated tests cover migration, private-bucket configuration, SQL/RLS isolation, version checks, retries, validation rollback, expiry/suspension, logo removal and document escaping. The embedded test database stubs Storage tables, so actual Storage HTTP upload limits, browser image decoding, setup navigation and printed/mobile layout still require live acceptance. Build and all 51 tests passed locally. The stage-7 migration has not been applied remotely.

Live acceptance after migrations: sign in as an active seller ? complete setup ? upload a small logo ? save ? navigate to dashboard ? reopen settings ? replace/remove/save logo ? export invoice/receipt and inspect details. Try another seller and confirm isolation. Also try a file above 2 MB, an unsupported file, an invalid phone/email, and a stale settings tab. Verify old order totals and the login email remain unchanged.

Storage design references: [Supabase private buckets](https://supabase.com/docs/guides/storage/buckets/fundamentals), [bucket limits](https://supabase.com/docs/guides/storage/buckets/creating-buckets), [Storage access control](https://supabase.com/docs/guides/storage/security/access-control).

## Vercel: sign-in says connection pending

The frontend embeds Supabase configuration during the Vite build. `.env.local` is ignored by Git and is not supplied to Vercel by a GitHub push.

1. Vercel ? project ? Settings ? Environment Variables.
2. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, copying their values from your local `.env.local` or the matching Supabase project's public connection settings. `VITE_SUPABASE_PUBLISHABLE_KEY` is also accepted; if both key names are set, the publishable alias takes precedence.
3. Apply to Production and to Preview if using preview deployments. Use only the publishable/anon key, never a service-role/secret key. Keep `.env.local` out of Git.
4. Save, then Deployments ? redeploy the production deployment. Environment changes do not modify already-built JavaScript. For these code changes to reach Vercel, push the updated source to its linked repository/branch first.
5. Open the new deployment and confirm the connection warning disappears and sign-in is enabled. Supabase Auth redirect settings must also include the deployed origin for invitation/password-recovery links.

Production builds now reject missing/placeholder configuration, invalid URLs and privileged keys. Configuration values are never printed by this validation. The hosted sign-in message is customer-facing; development retains local setup guidance.

Reference: [Vercel environment-variable management and redeployment](https://vercel.com/docs/environment-variables/managing-environment-variables).

### Owner returns and exchanges

Apply `202612270013_exchanges.sql` after the credit book migration. In **Orders & payments → View order → Returns, refunds & exchanges**, select a delivered bill with a tracked product. Use whole units and choose whether the returned goods can go back into stock.

- **Inventory only** records physical goods separately. Use this when a credit was already recorded.
- **Return & settle** applies the credit to the unpaid bill first and records any newly owed refund. Earlier refund liabilities stay separate.
- **Exchange product** creates a delivered replacement bill. Transferred credit links the two bills and is excluded from monetary receipts and refunds in the business report. Record only the difference as cash or bank transfer. Cash requires an open shift.

One operation handles one returned product and at most one tracked replacement product. The maximum credit uses the average selling price for repeated lines of the same product and includes the proportional bill discount. Check prior manual credits before submitting. The app records settlements and does not move money.

### Loyalty

Apply `202612270014_loyalty.sql` after exchanges. A shop owner can enable or pause rewards at **Loyalty**. The default is off. Select a saved customer in Quick bill to redeem whole points at LKR 1 each. Apply the normal discount separately. A positive bill total is required.

New linked bills capture the rate in effect when created. Each bill earns whole points on the lower of net payments and net bill value, rounded down per bill. Later payments and credits recalculate earnings. Full credits and cancellations restore redeemed points. A negative balance after returns must be earned back before the next redemption. Unlinked walk-in bills and cashier sales do not participate. No points expire automatically.

### Batches and expiry

Apply `202612270015_batches.sql` after loyalty. Enter the batch and expiry together when receiving purchases. Receive separate batches in separate partial deliveries. Use **Inventory → Batches & expiry** to assign existing units without changing the physical count. Unassigned stock remains saleable. Dates use Asia/Colombo and include the expiry day. The next 30 days are highlighted.

Quick bill suggests the nearest valid expiry first. Check physical labels when picking goods. Availability is checked again at sale time. Inventory counts include expired and held units. Write off discarded units against their batch. Ordinary stock decreases can only consume unassigned units. Supplier returns use matching purchase batches first and then unassigned units.

Cancelled sales restore their allocations. A restockable return from a mixed allocation is held until the owner checks the label and assigns the batch. Damaged returns do not increase stock. Alerts are in the batch page only.

### Reorder suggestions

After batches, apply `202612270016_reorder.sql`. Open **Inventory → Reorder** as the owner. Cover defaults to 14 days. Demand is the past 30 Sri Lanka calendar days of sales less returns on those sales, excluding cancelled orders. Target units are the higher of the projected demand rounded up and the low-stock threshold plus one. Subtract available stock and unreceived units on open purchases, with zero as the minimum.

The latest goods receipt from an active supplier provides the supplier and estimated cost. With no matching receipt, choose a supplier and check the average cost or enter the missing cost. Estimates exclude unknown costs. Review the selected page of products and edit the proposal before creating a purchase. No supplier messages or automatic purchases are sent. Refresh before reviewing if other staff have changed stock.

### Daily overview

Apply `202612270017_daily_overview.sql` after reorder suggestions. The seller Overview displays Sri Lanka calendar-day activity and compares net sales so far with the previous full day. Operating profit remains pending until costs are recorded. Net movement includes cash and bank payments, refunds, net supplier payments and expenses. It is separate from drawer cash. Outstanding balances and stock alerts cover the current shop across all dates.

The visible dashboard checks for refreshed totals about every five minutes. Use Refresh for an immediate update. Alerts open the relevant report or filtered list. No emails or WhatsApp messages are sent.

### Batch labels

Use Inventory → Print labels to select a dated batch per product or choose Product only. Inventory → Batches & expiry → Print labels opens the chosen saleable batch directly. Products need a saved barcode. LOT and EXP are printed separately from the product Code 128, so checkout still scans the original product. Match labels to physical stock before applying them.

Matching batch numbers with the same expiry are combined per product. Copies for dated labels are limited to currently available units and the 200-label job limit. Printing never deducts stock. For long names or batch numbers, use a larger sticker or hide the shop name. Use matching paper at 100% scale. Confirm one physical test print and scan before printing a large job.
