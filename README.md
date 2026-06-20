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

### 3. Wife's forwarding (the "+wife" alias trick)

Apps Script can only read the Gmail that owns it. So wife's bank emails get forwarded to *your* Gmail, but to a `+wife` alias so we can tell them apart.

1. In **wife's** Gmail → Settings → Forwarding → add your address as `yourname+wife@gmail.com` (Gmail ignores `+suffix` for delivery but it stays visible in headers).
2. Wife's Gmail → create a filter with the same From-list as above → **Forward to: `yourname+wife@gmail.com`** and **Apply label: `bank-transactions`** (optional, just so she can see them on her side too).
3. On your side, no extra filter needed — your inbox-level `bank-transactions` filter catches them because the original `From:` is preserved.

If your Gmail handle is something other than `wife` after the `+`, set Script Property `WIFE_ALIAS_TAG` to whatever tag you used.

### 4. Script Properties

In the Apps Script editor → **Project Settings → Script properties**. Add:

| Key | Value |
|---|---|
| `ANTHROPIC_API_KEY` | Your Anthropic API key (for the categorization fallback). Optional — without it, unrecognized merchants stay `Uncategorized`. |
| `DIGEST_RECIPIENTS` | Comma-separated emails for the 9pm digest. Default: script owner. |
| `WIFE_ALIAS_TAG` | The bit after `+` in the alias. Default: `wife`. |
| `TELEGRAM_BOT_TOKEN` | Optional — if set with `TELEGRAM_CHAT_ID`, digest also goes to Telegram. |
| `TELEGRAM_CHAT_ID` | Optional. |

### 5. Authorize and install triggers

1. In the editor, pick `ingest` from the function dropdown and click **Run**. Google asks you to authorize Gmail, Sheets, and external requests. Approve.
2. Confirm the `transactions` and `merchant_rules` tabs appeared. Check the Sheet — it should have parsed any bank email from the last 3 days.
3. Now pick `installTriggers` and click **Run**. This sets up:
   - `ingest` every 15 minutes
   - `digest` daily at 21:00 IST

You can verify under **Triggers** (clock icon in the left sidebar).

## Daily life

- **New transaction → row in Sheet within 15 minutes**, with category and `shared` flag.
- **9pm digest** mails both of you a daily summary.
- **Hand-edits** in the Sheet stick (script never modifies existing rows, only appends new ones).
- **Misses or wrong categories** → add a row to `merchant_rules` (`merchant_pattern, category, shared`). Patterns are case-insensitive substring by default; wrap in `/.../` for regex.
- **Unparsed bank emails** end up labeled `bank-transactions/unparsed` so you can spot them. Add a new parser branch in `Parsers.gs` for any sender that shows up there often.

## Verification checklist

Walk through these the first day:

1. **Tier 1 sanity** — both install INDmoney, link 1 account + 1 card each, confirm a recent transaction shows up within 24h.
2. **Email coverage** — in both Gmails search `from:(alerts OR estatement OR cards OR txn OR noreply) newer_than:7d`. Turn on email alerts in net-banking for anything missing. Enable GPay receipt emails in GPay → Settings → Notifications.
3. **Filter retroactive apply** — confirm `bank-transactions` label catches your last 7 days of bank mail.
4. **One-transaction end-to-end** — UPI ₹10 to each other, wait for emails, run `ingest` manually, confirm one row appears with correct fields and the Gmail thread gets `bank-transactions/processed`. Run `ingest` again — no duplicate row.
5. **Forward test** — have wife forward one bank email, confirm row appears with `paid_by = wife`.
6. **Digest dry-run** — run `digest` manually, confirm the email arrives and totals match the Sheet for today.
7. **One-week shakeout** — audit for duplicates (same txn via CC alert + statement email), uncategorized rows (promote to `merchant_rules`), and reconcile weekly total against INDmoney — should be within ~5%.

## When to push to Splitwise

Not required for v1. If the manual `shared` settling-up math gets annoying, add a `pushToSplitwise()` that POSTs `shared=TRUE` rows to `https://secure.splitwise.com/api/v3.0/create_expense` and call it from `ingest`. Splitwise has API keys per user.

## Files

- `Config.gs` — sender→account map, categories, Script Properties accessors
- `Parsers.gs` — per-bank regex parsers, body/subject/amount/merchant extraction
- `Categorizer.gs` — rules-first, Anthropic Haiku batched fallback
- `Ingest.gs` — main scan loop, dedupe via SHA-256 id, append-only, labels processed threads, infers `paid_by` from `+wife` alias
- `Digest.gs` — 21:00 IST daily summary in INR with Indian numbering
- `Triggers.gs` — `installTriggers()` / `uninstallTriggers()`
- `appsscript.json` — Asia/Kolkata timezone, scopes
