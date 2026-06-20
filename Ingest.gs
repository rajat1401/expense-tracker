// Ingest.gs — main loop. Find new bank emails, parse, dedupe, categorize, append, label.

const TX_HEADER = [
  'id', 'date', 'amount', 'merchant', 'account',
  'category', 'paid_by', 'shared',
  'raw_subject', 'raw_snippet', 'message_id'
];

function ingest(days) {
  ensureSheets_();
  const labelBank = GmailApp.getUserLabelByName(LABEL_BANK);
  if (!labelBank) {
    throw new Error('Gmail label "' + LABEL_BANK + '" not found. Create it and add a filter — see README.');
  }
  const labelProcessed = getOrCreateLabel_(LABEL_PROCESSED);
  const labelUnparsed = getOrCreateLabel_(LABEL_UNPARSED);

  // Default 3-day lookback for the cron loop; reingestRecent() passes a wider window.
  const lookback = (typeof days === 'number' && days > 0) ? days : 3;
  const query = 'label:' + LABEL_BANK +
                ' -label:' + LABEL_PROCESSED +
                ' -label:' + LABEL_UNPARSED +
                ' newer_than:' + lookback + 'd';
  const threads = GmailApp.search(query, 0, 100);

  const rows = [];
  const msgsParsed = [];
  const msgsUnparsed = [];
  const wifeAlias = getWifeAliasTag_();
  const seenIds = loadExistingIds_();

  for (const thread of threads) {
    const msgs = thread.getMessages();
    for (const msg of msgs) {
      if (isRefund_(msg)) { msgsParsed.push(msg); continue; }
      const parsed = parseMessage_(msg);
      if (!parsed) { msgsUnparsed.push(msg); continue; }
      const paidBy = inferPaidBy_(msg, wifeAlias);
      const id = makeId_(extractEmail_(msg.getFrom()), parsed.date, parsed.amount, parsed.merchant);
      if (seenIds[id]) { msgsParsed.push(msg); continue; }
      seenIds[id] = true;
      rows.push({
        id: id,
        date: parsed.date,
        amount: parsed.amount,
        merchant: parsed.merchant,
        account: parsed.account,
        category: null,
        paid_by: paidBy,
        shared: null,
        raw_subject: (msg.getSubject() || '').slice(0, 200),
        raw_snippet: (msg.getPlainBody() || '').replace(/\s+/g, ' ').slice(0, 200),
        message_id: msg.getId(),
      });
      msgsParsed.push(msg);
    }
  }

  // Categorize.
  if (rows.length > 0) {
    const rules = loadRules_();
    const unmatched = applyRules_(rows, rules);
    categorizeWithLLM_(rows, unmatched);
    appendRows_(rows);
  }

  // Label all touched messages.
  for (const m of msgsParsed) m.getThread().addLabel(labelProcessed);
  for (const m of msgsUnparsed) m.getThread().addLabel(labelUnparsed);

  Logger.log('Ingest: parsed=' + rows.length + ' unparsed=' + msgsUnparsed.length);
  return { parsed: rows.length, unparsed: msgsUnparsed.length };
}

function ensureSheets_() {
  const ss = SpreadsheetApp.getActive();
  let tx = ss.getSheetByName(SHEET_TRANSACTIONS);
  if (!tx) {
    tx = ss.insertSheet(SHEET_TRANSACTIONS);
    tx.appendRow(TX_HEADER);
    tx.setFrozenRows(1);
  }
  let rules = ss.getSheetByName(SHEET_RULES);
  if (!rules) {
    rules = ss.insertSheet(SHEET_RULES);
    rules.appendRow(['merchant_pattern', 'category', 'shared']);
    rules.setFrozenRows(1);
    seedRules_(rules);
  }
}

function seedRules_(sh) {
  const seed = [
    ['urban ladder',   'Furniture',   true],
    ['pepperfry',      'Furniture',   true],
    ['ikea',           'Furniture',   true],
    ['woodenstreet',   'Furniture',   true],
    ['nilkamal',       'Furniture',   true],
    ['croma',          'Appliances',  true],
    ['reliance digital','Appliances', true],
    ['vijay sales',    'Appliances',  true],
    ['bigbasket',      'Groceries',   true],
    ['zepto',          'Groceries',   true],
    ['blinkit',        'Groceries',   true],
    ['dmart',          'Groceries',   true],
    ['swiggy instamart','Groceries',  true],
    ['swiggy',         'Eating Out',  false],
    ['zomato',         'Eating Out',  false],
    ['uber',           'Transport',   false],
    ['rapido',         'Transport',   false],
    ['ola',            'Transport',   false],
    ['namma metro',    'Transport',   false],
    ['bescom',         'Utilities',   true],
    ['bwssb',          'Utilities',   true],
    ['airtel',         'Utilities',   true],
    ['jio',            'Utilities',   true],
    ['act fibernet',   'Utilities',   true],
  ];
  for (const r of seed) sh.appendRow(r);
}

function loadExistingIds_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_TRANSACTIONS);
  const last = sh.getLastRow();
  if (last < 2) return {};
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  const set = {};
  for (let i = 0; i < ids.length; i++) set[ids[i][0]] = true;
  return set;
}

function appendRows_(rows) {
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_TRANSACTIONS);
  const values = rows.map(r => [
    r.id,
    Utilities.formatDate(r.date, TZ, "yyyy-MM-dd HH:mm"),
    r.amount,
    r.merchant,
    r.account,
    r.category || 'Uncategorized',
    r.paid_by,
    r.shared === true,
    r.raw_subject,
    r.raw_snippet,
    r.message_id,
  ]);
  sh.getRange(sh.getLastRow() + 1, 1, values.length, TX_HEADER.length).setValues(values);
}

function makeId_(sender, date, amount, merchant) {
  const key = [sender, Utilities.formatDate(date, TZ, "yyyy-MM-dd HH"), amount.toFixed(2), (merchant || '').toLowerCase()].join('|');
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key, Utilities.Charset.UTF_8);
  let h = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = (bytes[i] + 256) % 256;
    h += (b < 16 ? '0' : '') + b.toString(16);
  }
  return h.slice(0, 16);
}

function inferPaidBy_(msg, wifeAliasTag) {
  // If the email was delivered to your+<wifeAliasTag>@gmail.com, it came from wife's forward.
  const rawTo = msg.getTo() || '';
  const headers = (msg.getRawContent() || '').split('\n').slice(0, 50).join('\n');
  const delivered = (headers.match(/^Delivered-To:\s*(.+)$/im) || [])[1] || '';
  const target = (rawTo + ' ' + delivered).toLowerCase();
  if (target.indexOf('+' + wifeAliasTag.toLowerCase() + '@') >= 0) return PAID_BY_WIFE;
  return PAID_BY_YOU;
}

function getOrCreateLabel_(name) {
  return GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name);
}

// Strip processed/unparsed labels from bank-transactions threads in the last N
// days, then re-run ingest. Use after a parser or refund-rule change.
// Existing Sheet rows are kept; SHA-256 id dedupe prevents new duplicates.
function reingestRecent(days) {
  const n = (typeof days === 'number' && days > 0) ? days : 7;
  const labelProcessed = GmailApp.getUserLabelByName(LABEL_PROCESSED);
  const labelUnparsed = GmailApp.getUserLabelByName(LABEL_UNPARSED);
  const query = 'label:' + LABEL_BANK +
                ' (label:' + LABEL_PROCESSED + ' OR label:' + LABEL_UNPARSED + ')' +
                ' newer_than:' + n + 'd';
  const threads = GmailApp.search(query, 0, 200);
  for (const t of threads) {
    if (labelProcessed) t.removeLabel(labelProcessed);
    if (labelUnparsed) t.removeLabel(labelUnparsed);
  }
  Logger.log('Stripped labels from ' + threads.length + ' threads. Running ingest...');
  return ingest(n);
}
