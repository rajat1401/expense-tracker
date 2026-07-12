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
  const owner = getOwner_();
  const seenIds = loadExistingIds_();

  for (const thread of threads) {
    const msgs = thread.getMessages();
    for (const msg of msgs) {
      if (isRefund_(msg)) { msgsParsed.push(msg); continue; }
      const parsed = parseMessage_(msg);
      if (!parsed) { msgsUnparsed.push(msg); continue; }
      const paidBy = owner;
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
  const ss = ss_();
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
  for (const r of defaultRuleSeed_()) sh.appendRow(r);
}

function defaultRuleSeed_() {
  return [
    // Furniture / Appliances (setup-phase, shared)
    ['urban ladder',    'Furniture',    true],
    ['pepperfry',       'Furniture',    true],
    ['ikea',            'Furniture',    true],
    ['woodenstreet',    'Furniture',    true],
    ['nilkamal',        'Furniture',    true],
    ['croma',           'Appliances',   true],
    ['reliance digital','Appliances',   true],
    ['vijay sales',     'Appliances',   true],
    // Groceries (shared)
    ['bigbasket',       'Groceries',    true],
    ['zepto',           'Groceries',    true],
    ['blinkit',         'Groceries',    true],
    ['dmart',           'Groceries',    true],
    ['jiomart',         'Groceries',    true],
    ['more supermarket','Groceries',    true],
    ["nature's basket", 'Groceries',    true],
    ['swiggy instamart','Groceries',    true],
    // Eating out / dining (personal by default)
    ['swiggy',          'Eating Out',   false],
    ['zomato',          'Eating Out',   false],
    ['dominos',         'Eating Out',   false],
    ['mcdonald',        'Eating Out',   false],
    ['kfc',             'Eating Out',   false],
    ['starbucks',       'Eating Out',   false],
    ['cafe coffee day', 'Eating Out',   false],
    ['barbeque nation', 'Eating Out',   false],
    ['faasos',          'Eating Out',   false],
    ['box8',            'Eating Out',   false],
    // Bills / utilities (shared)
    ['bescom',          'Utilities',    true],
    ['bwssb',           'Utilities',    true],
    ['airtel',          'Utilities',    true],
    ['jio',             'Utilities',    true],
    ['vodafone idea',   'Utilities',    true],
    ['/\\bvi\\b/i',     'Utilities',    true],
    ['act fibernet',    'Utilities',    true],
    ['hathway',         'Utilities',    true],
    ['tata sky',        'Utilities',    true],
    ['tatasky',         'Utilities',    true],
    ['indane',          'Utilities',    true],
    ['bbps',            'Utilities',    true],
    // Fuel (personal by default)
    ['indianoil',       'Fuel',         false],
    ['indian oil',      'Fuel',         false],
    ['hpcl',            'Fuel',         false],
    ['bharat petroleum','Fuel',         false],
    ['bpcl',            'Fuel',         false],
    ['iocl',            'Fuel',         false],
    ['shell',           'Fuel',         false],
    // Transport (personal by default)
    ['uber',            'Transport',    false],
    ['rapido',          'Transport',    false],
    ['/\\bola\\b/i',    'Transport',    false],
    ['namma metro',     'Transport',    false],
    ['irctc',           'Transport',    false],
    ['redbus',          'Transport',    false],
    // Shopping (personal by default)
    ['amazon',          'Shopping',     false],
    ['flipkart',        'Shopping',     false],
    ['myntra',          'Shopping',     false],
    ['ajio',            'Shopping',     false],
    ['nykaa',           'Shopping',     false],
    ['meesho',          'Shopping',     false],
    ['tata cliq',       'Shopping',     false],
    // Health (personal by default)
    ['apollo pharmacy', 'Health',       false],
    ['netmeds',         'Health',       false],
    ['1mg',             'Health',       false],
    ['pharmeasy',       'Health',       false],
    ['practo',          'Health',       false],
    ['cultfit',         'Health',       false],
    ['cult.fit',        'Health',       false],
    // Entertainment (personal by default)
    ['netflix',         'Entertainment',false],
    ['amazon prime',    'Entertainment',false],
    ['hotstar',         'Entertainment',false],
    ['spotify',         'Entertainment',false],
    ['bookmyshow',      'Entertainment',false],
    ['sonyliv',         'Entertainment',false],
    ['zee5',            'Entertainment',false],
  ];
}

// Idempotently backfills any new seed rules that aren't already in
// merchant_rules (matched case-insensitively on merchant_pattern). Safe to
// re-run — never touches or duplicates rules you've added yourself. Use this
// after upgrading the script to pick up newly added category coverage.
function addDefaultRules() {
  ensureSheets_();
  const sh = ss_().getSheetByName(SHEET_RULES);
  const existing = sh.getDataRange().getValues().slice(1)
    .map(r => String(r[0] || '').trim().toLowerCase());
  let added = 0;
  for (const r of defaultRuleSeed_()) {
    if (existing.indexOf(r[0].toLowerCase()) >= 0) continue;
    sh.appendRow(r);
    added++;
  }
  Logger.log('addDefaultRules: added ' + added + ' new rule(s).');
  return added;
}

function loadExistingIds_() {
  const sh = ss_().getSheetByName(SHEET_TRANSACTIONS);
  const last = sh.getLastRow();
  if (last < 2) return {};
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  const set = {};
  for (let i = 0; i < ids.length; i++) set[ids[i][0]] = true;
  return set;
}

function appendRows_(rows) {
  const sh = ss_().getSheetByName(SHEET_TRANSACTIONS);
  // appendRow() is serialized server-side, so two scripts (yours + wife's)
  // writing to the same Sheet won't overwrite each other's rows.
  for (const r of rows) {
    sh.appendRow([
      r.id,
      r.date, // real Date object — Sheets stores/displays it as a datetime;
              // writing a formatted string here gets silently re-parsed by
              // Sheets into a Date anyway, which broke string-prefix date
              // comparisons in Digest.gs. Compare by timestamp instead (see rowsInRange_).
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
  }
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
