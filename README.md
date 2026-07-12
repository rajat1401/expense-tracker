# BLR Couple Expense Tracker — Apps Script

A small Google Apps Script that parses bank transaction emails from both your Gmails into a shared Google Sheet and sends a 9pm daily digest. iOS-friendly (no SMS reading needed).

## Architecture in one line

INDmoney (off-the-shelf) for per-person depth → this script for the *couple* view by parsing bank emails into one Sheet.

## One-time setup

### 1. Create the Sheet and Apps Script project

1. Create a new Google Sheet. Name it whatever (e.g. *BLR Expenses*).
2. **Extensions → Apps Script**. Delete the default `Code.gs`.
3. Click **Show appsscript.json** (Project settings → "Show 'appsscript.json' manifest file in editor"). Replace its contents with this repo's `appsscript.json`.
4. Add six script files matching this repo: `Config.gs`, `Parsers.gs`, `Categorizer.gs`, `Ingest.gs`, `Digest.gs`, `Triggers.gs`. Paste contents from each.
5. Save. The sheets `transactions` and `merchant_rules` are auto-created on first `ingest()` run, along with a seed rule list.

### 2. Gmail label + filter (your inbox)

1. In your Gmail, create a label called exactly `bank-transactions`.
2. Search bar → small ▼ → use **From** with this OR-list (extend as needed):
   ```
   alerts@hdfcbank.net OR cc.alerts@hdfcbank.com OR cards@hdfcbank.net OR
   credit_cards@icicibank.com OR no-reply@icicibank.com OR statements@icicibank.com OR
   donotreply.sbiatm@alerts.sbi.co.in OR cards@sbicard.com OR
   alerts@axisbank.com OR cc.statements@axisbank.com OR
   creditcards@kotak.com OR noreply@kotak.com OR
   noreply@cred.club OR noreply@google.com OR gpay-noreply@google.com OR
   payments-noreply@phonepe.com
   ```
3. **Create filter → Apply label: `bank-transactions`**. Tick "Also apply to matching conversations" so historical mail gets labeled too.

### 3. Two-script setup (no forwarding)

Gmail forwarding was unreliable, so instead **each spouse runs their own copy of this script**, both writing to the **same shared Sheet**. Apps Script can only read the Gmail of the account it lives in, so this is the clean way to cover both inboxes.

1. **Share the Sheet** with your wife's Google account as an **Editor**.
2. Grab the Sheet's **ID** from its URL: `docs.google.com/spreadsheets/d/`**`<SHEET_ID>`**`/edit`.
3. In **wife's** Google account, create a **standalone** Apps Script project (script.google.com → New project), and add the same six `.gs` files + `appsscript.json`.
4. In **wife's** Gmail, set up the same `bank-transactions` label + filter as step 2 above, over her own bank senders.

Both scripts point at the same Sheet via the `SHEET_ID` property (next step), so all transactions land in one place. The `OWNER` property tags whose card each row came from.

### 4. Script Properties

In **each** Apps Script editor → **Project Settings → Script properties**:

| Key | Your project | Wife's project |
|---|---|---|
| `SHEET_ID` | the shared Sheet's id | **same** id |
| `OWNER` | `you` | `wife` |
| `ANTHROPIC_API_KEY` | your key (optional — without it, unknown merchants stay `Uncategorized`) | same or hers |
| `DIGEST_RECIPIENTS` | comma-separated emails for the 9pm digest | *(leave unset — digest runs only on your side)* |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` | optional, your side only | — |

> If you ever go back to a single container-bound script, leave `SHEET_ID` unset and it falls back to the bound Sheet.

### 5. Authorize and install triggers

**Your project:**
1. Pick `ingest` → **Run**. Authorize Gmail, Sheets, and external requests. (Because we now open the Sheet by id, the scope is full `spreadsheets`, not `currentonly` — re-authorize if you'd run an older version.)
2. Confirm rows landed in the shared Sheet (it auto-creates the `transactions` and `merchant_rules` tabs on first run).
3. Pick `installTriggers` → **Run** (ingest every 15m **+** daily digest 21:00 IST).

**Wife's project:**
1. Pick `ingest` → **Run**, authorize. Confirm her transactions appear in the **same** Sheet, tagged `paid_by = wife`.
2. Pick `installIngestOnly` → **Run** (ingest every 15m, **no digest** — otherwise you'd both get a duplicate digest email).

Verify both under **Triggers** (clock icon, left sidebar).

## Daily life

- **New transaction → row in Sheet within 15 minutes**, with category and `shared` flag.
- **9pm digest** mails both of you a daily summary.
- **Sunday 20:30 digest** mails a weekly summary with a category breakdown (runs from your project only).
- **Hand-edits** in the Sheet stick (script never modifies existing rows, only appends new ones).
- **Misses or wrong categories** → add a row to `merchant_rules` (`merchant_pattern, category, shared`). Patterns are case-insensitive substring by default; wrap in `/.../` for regex (e.g. `/\bola\b/i` to avoid matching inside unrelated words). Rules are matched against merchant, account, **and** the email subject/body, so they catch cases where merchant extraction itself came out generic.
- Categories out of the box: Furniture, Appliances, Groceries, Rent, Utilities (bills), Eating Out (dining), Transport, Shopping, Health, Entertainment, Fuel, Personal, Uncategorized.
- **Already had the sheet running before these categories existed?** Run `addDefaultRules()` once (from either project) — it appends the newer seed rules without touching or duplicating anything you added yourself.
- If categorization is still too hit-or-miss for your merchant mix, set `ANTHROPIC_API_KEY` in Script Properties — it's the batched LLM fallback for anything the rules don't catch (it now also sees the email subject, not just the extracted merchant name).
- **Unparsed bank emails** end up labeled `bank-transactions/unparsed` so you can spot them. Add a new parser branch in `Parsers.gs` for any sender that shows up there often.

## Verification checklist

Walk through these the first day:

1. **Tier 1 sanity** — both install INDmoney, link 1 account + 1 card each, confirm a recent transaction shows up within 24h.
2. **Email coverage** — in both Gmails search `from:(alerts OR estatement OR cards OR txn OR noreply) newer_than:7d`. Turn on email alerts in net-banking for anything missing. Enable GPay receipt emails in GPay → Settings → Notifications.
3. **Filter retroactive apply** — confirm `bank-transactions` label catches your last 7 days of bank mail.
4. **One-transaction end-to-end** — UPI ₹10 to each other, wait for emails, run `ingest` manually, confirm one row appears with correct fields and the Gmail thread gets `bank-transactions/processed`. Run `ingest` again — no duplicate row.
5. **Two-script test** — run `ingest` in wife's project, confirm a row lands in the **shared** Sheet with `paid_by = wife`. Run `ingest` in both projects back-to-back and confirm no duplicate/overwritten rows.
6. **Digest dry-run** — run `digest` manually, confirm the email arrives and totals match the Sheet for today. If it emails ₹0 despite rows being in the Sheet, run `debugDigest` from the editor and open View → Logs: it prints the sheet's timezone, today's IST prefix, and how each recent date cell parses so you can see where the mismatch is.
7. **One-week shakeout** — audit for duplicates (same txn via CC alert + statement email), uncategorized rows (promote to `merchant_rules`), and reconcile weekly total against INDmoney — should be within ~5%.

## When to push to Splitwise

Not required for v1. If the manual `shared` settling-up math gets annoying, add a `pushToSplitwise()` that POSTs `shared=TRUE` rows to `https://secure.splitwise.com/api/v3.0/create_expense` and call it from `ingest`. Splitwise has API keys per user.

## Files

- `Config.gs` — sender→account map, categories, Script Properties accessors
- `Parsers.gs` — per-bank regex parsers, body/subject/amount/merchant extraction
- `Categorizer.gs` — rules-first, Anthropic Haiku batched fallback
- `Ingest.gs` — main scan loop, dedupe via SHA-256 id, concurrency-safe `appendRow`, labels processed threads, tags `paid_by` from the `OWNER` property, `addDefaultRules()` to backfill new rule seeds
- `Digest.gs` — 21:00 IST daily + Sunday 20:30 IST weekly summaries in INR with Indian numbering and a category breakdown; compares real Date timestamps (not string prefixes)
- `Triggers.gs` — `installTriggers()` (you: ingest + daily + weekly) / `installIngestOnly()` (wife: ingest only) / `uninstallTriggers()`
- `appsscript.json` — Asia/Kolkata timezone, scopes
