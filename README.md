# SEO PLUS SellerDesk LK

A mobile-first subscription workspace for Sri Lankan business owners, using React, strict TypeScript, Vite, Supabase Auth and PostgreSQL.

## Stage 4: inventory for the POS workflow

Run only `supabase/migrations/202612010004_inventory.sql` after stage 3, then refresh all app tabs. It adds Inventory to the seller workspace. Legacy order/catalogue-write RPCs lose browser execution privileges; the new order flow is the only client sale path, preventing old endpoints from skipping stock checks.

1. Products / Services → add or edit a **Product**, enable **Track inventory**, and set the low-stock alert level. Services do not track stock. Once enabled, tracking cannot be disabled; archive the item instead to preserve the ledger.
2. Inventory → Adjust stock → Add stock. Record the actual opening quantity with reason `Opening stock`. Existing products default to untracked with zero stock; old sales are never retroactively deducted.
3. Use Add from products / services in New order to select that product. Saving the order commits its quantities immediately, even when only partially paid. Delivery does not deduct again. Custom lines do not represent tracked stock; they are for custom products/services.
4. Inventory shows available units, low-stock/out-of-stock filters, and paginated movement history. Add restocks or remove damaged units with a reason; corrections are additional movements, never edits to history. These quantities are available-to-sell balances, not a separate warehouse physical/reserved-stock model.
5. A saved order, its payment, and all stock deductions are one transaction. Duplicate product lines are combined for stock validation. An insufficient item rolls back the whole sale, including its advance payment. Retry UUIDs prevent duplicate deductions and adjustments.

All stock writes and order creation lock the shop row, serializing competing sales and adjustments. Automated embedded PostgreSQL tests cover the last-unit boundary, atomic rollback, retries, access control and ledger reconciliation. A real multi-connection race test remains part of staging validation; the embedded engine is not proof of concurrent remote sessions.

Stock adjustments use whole units in this stage. Fractional quantities, barcode scanning, supplier purchasing, returns/cancellation with restocking, discounts, cash drawer shifts, and offline POS operation are not implemented. This is the stock foundation for the requested affordable subscription POS, not a claim that the complete POS roadmap is finished.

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

Status progression is forward-only in this stage. Cancellation, returns and status corrections need dedicated audited workflows in a later stage. Customer history does not guess associations by matching names or phone numbers. Catalogue prices are defaults; sellers may agree a different snapshotted price on each new order. No inventory/stock behavior is implied.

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
- This stage has no cancellation/refund UI, stock or COD. Do not record courier collections as ordinary received payments; add dedicated reconciliation first.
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
