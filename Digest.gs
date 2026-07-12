// Digest.gs — daily 21:00 IST summary + weekly Sunday summary. Email + optional Telegram.

function digest() {
  const now = new Date();
  const rows = rowsInRange_(startOfDay_(now), endOfDay_(now));
  const summary = summarize_(rows, Utilities.formatDate(now, TZ, 'd MMM yyyy'));
  const html = renderHtml_(summary);
  const text = renderText_(summary);

  const recipients = getDigestRecipients_();
  if (recipients) {
    GmailApp.sendEmail(recipients, 'Expense digest — ' + summary.dateLabel, text, { htmlBody: html });
  }

  const botToken = getTelegramBotToken_();
  const chatId = getTelegramChatId_();
  if (botToken && chatId) sendTelegram_(botToken, chatId, text);
}

// Run this on Sundays (see Triggers.gs) — summarizes the trailing 7 days
// including today, with a category breakdown.
function weeklyDigest() {
  const now = new Date();
  const start = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
  const rows = rowsInRange_(startOfDay_(start), endOfDay_(now));
  const label = Utilities.formatDate(start, TZ, 'd MMM') + ' – ' + Utilities.formatDate(now, TZ, 'd MMM yyyy');
  const summary = summarize_(rows, label);
  const cats = categoryBreakdown_(rows);
  const html = renderWeeklyHtml_(summary, cats);
  const text = renderWeeklyText_(summary, cats);

  const recipients = getDigestRecipients_();
  if (recipients) {
    GmailApp.sendEmail(recipients, 'Weekly expense summary — ' + label, text, { htmlBody: html });
  }

  const botToken = getTelegramBotToken_();
  const chatId = getTelegramChatId_();
  if (botToken && chatId) sendTelegram_(botToken, chatId, text);
}

// ---- Data ------------------------------------------------------------------

// Reads all transaction rows whose date falls within [start, end] (inclusive),
// comparing actual timestamps rather than string prefixes. Sheets silently
// converts date-like strings to real Date cells on write, so string-prefix
// comparison against the read-back value is unreliable — this is that fix.
function rowsInRange_(start, end) {
  const sh = ss_().getSheetByName(SHEET_TRANSACTIONS);
  const last = sh.getLastRow();
  if (last < 2) return [];
  const values = sh.getRange(2, 1, last - 1, TX_HEADER.length).getValues();
  const startMs = start.getTime();
  const endMs = end.getTime();
  const out = [];
  for (const row of values) {
    const d = toDate_(row[1]);
    if (!d) continue;
    const ms = d.getTime();
    if (ms < startMs || ms > endMs) continue;
    out.push({
      date: d,
      amount: Number(row[2]) || 0,
      merchant: row[3],
      category: row[5] || 'Uncategorized',
      paid_by: row[6],
      shared: row[7] === true,
    });
  }
  return out;
}

// Robustly turn a sheet cell value into a Date. Handles:
//   • real Date cells (the normal case after the Ingest.gs fix)
//   • Sheets serial-date numbers (days since 1899-12-30)
//   • strings that JS Date can parse directly ("Fri Jul 12 2026...", ISO, etc.)
//   • our own "yyyy-MM-dd HH:mm" format written by the old Ingest.gs (assumed IST)
// Returns null only when the value is genuinely empty or truly unparseable.
function toDate_(v) {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' && isFinite(v) && v > 0) {
    // Sheets serial date epoch is 1899-12-30 UTC.
    return new Date(Math.round((v - 25569) * 86400 * 1000));
  }
  const s = String(v).trim();
  if (!s) return null;
  let d = new Date(s);
  if (!isNaN(d.getTime())) return d;
  // Old-format fallback: "yyyy-MM-dd HH:mm" written by the pre-fix Ingest.gs, assume IST.
  d = new Date(s.replace(' ', 'T') + '+05:30');
  if (!isNaN(d.getTime())) return d;
  return null;
}

// Run this from the editor if the digest keeps showing ₹0. Logs the first
// three data rows, their raw types, how they parse, and how many rows the
// today/this-month checks matched — so you can see exactly where the
// mismatch is (bad date parsing vs. wrong day computation vs. empty sheet).
function debugDigest() {
  const sh = ss_().getSheetByName(SHEET_TRANSACTIONS);
  const last = sh.getLastRow();
  Logger.log('Sheet: "' + ss_().getName() + '" (' + ss_().getSpreadsheetTimeZone() + ')');
  Logger.log('Last row: ' + last);
  if (last < 2) { Logger.log('No data rows.'); return; }
  const now = new Date();
  const todayIST = Utilities.formatDate(now, TZ, 'yyyy-MM-dd');
  const monthIST = Utilities.formatDate(now, TZ, 'yyyy-MM');
  Logger.log('Now (IST): ' + Utilities.formatDate(now, TZ, 'yyyy-MM-dd HH:mm'));
  Logger.log('Today prefix: ' + todayIST + '   Month prefix: ' + monthIST);
  const sample = sh.getRange(Math.max(2, last - 2), 1, Math.min(3, last - 1), TX_HEADER.length).getValues();
  Logger.log('Last-3 sample rows:');
  for (const row of sample) {
    const v = row[1];
    const type = v instanceof Date ? 'Date' : (v === null ? 'null' : typeof v);
    const parsed = toDate_(v);
    const parsedIST = parsed ? Utilities.formatDate(parsed, TZ, 'yyyy-MM-dd HH:mm') : 'null';
    Logger.log('  merchant=' + row[3] + ' amount=' + row[2] +
               ' | date raw=' + JSON.stringify(v) + ' type=' + type +
               ' | parsed(IST)=' + parsedIST);
  }
  const todayCount = rowsInRange_(startOfDay_(now), endOfDay_(now)).length;
  const monthStart = new Date(monthIST + '-01T00:00:00+05:30');
  const monthCount = rowsInRange_(monthStart, endOfDay_(now)).length;
  Logger.log('Rows matched: today=' + todayCount + '  this month=' + monthCount);
}

function startOfDay_(d) {
  return new Date(Utilities.formatDate(d, TZ, 'yyyy-MM-dd') + 'T00:00:00+05:30');
}

function endOfDay_(d) {
  return new Date(Utilities.formatDate(d, TZ, 'yyyy-MM-dd') + 'T23:59:59+05:30');
}

function monthSharedTotal_() {
  const now = new Date();
  const monthStart = new Date(Utilities.formatDate(now, TZ, 'yyyy-MM') + '-01T00:00:00+05:30');
  const rows = rowsInRange_(monthStart, endOfDay_(now));
  return rows.filter(r => r.shared).reduce((s, r) => s + r.amount, 0);
}

// ---- Summaries ---------------------------------------------------------

function summarize_(rows, label) {
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const you = rows.filter(r => r.paid_by === PAID_BY_YOU);
  const wife = rows.filter(r => r.paid_by === PAID_BY_WIFE);
  const byMerchant = {};
  for (const r of rows) byMerchant[r.merchant] = (byMerchant[r.merchant] || 0) + r.amount;
  const top = Object.keys(byMerchant)
    .map(m => ({ merchant: m, amount: byMerchant[m] }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 3);
  return {
    dateLabel: label,
    total: total,
    you: { total: you.reduce((s, r) => s + r.amount, 0), count: you.length },
    wife: { total: wife.reduce((s, r) => s + r.amount, 0), count: wife.length },
    top: top,
    sharedMonthTotal: monthSharedTotal_(),
  };
}

function categoryBreakdown_(rows) {
  const byCat = {};
  for (const r of rows) {
    const c = r.category || 'Uncategorized';
    byCat[c] = (byCat[c] || 0) + r.amount;
  }
  return Object.keys(byCat)
    .map(c => ({ category: c, amount: byCat[c] }))
    .sort((a, b) => b.amount - a.amount);
}

// ---- Rendering ---------------------------------------------------------

function rupees_(n) {
  // Indian numbering with grouping (₹1,23,456).
  const fixed = Math.round(n).toString();
  const last3 = fixed.slice(-3);
  const rest = fixed.slice(0, -3);
  const grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3 : last3;
  return '₹' + grouped;
}

function renderText_(s) {
  const lines = [
    'Today (' + s.dateLabel + '): ' + rupees_(s.total) + ' total',
    '  • You:  ' + rupees_(s.you.total) + '  (' + s.you.count + ' txns)',
    '  • Wife: ' + rupees_(s.wife.total) + '  (' + s.wife.count + ' txns)',
  ];
  if (s.top.length > 0) {
    lines.push('Top: ' + s.top.map(t => t.merchant + ' ' + rupees_(t.amount)).join(' · '));
  }
  lines.push('Shared this month: ' + rupees_(s.sharedMonthTotal));
  return lines.join('\n');
}

function renderHtml_(s) {
  const topHtml = s.top.length
    ? '<p><b>Top:</b> ' + s.top.map(t => t.merchant + ' ' + rupees_(t.amount)).join(' · ') + '</p>'
    : '';
  return [
    '<div style="font-family:system-ui,sans-serif;font-size:14px;">',
    '<h2 style="margin:0 0 8px;">Expense digest — ' + s.dateLabel + '</h2>',
    '<p style="margin:0 0 4px;"><b>Total:</b> ' + rupees_(s.total) + '</p>',
    '<p style="margin:0;">You: ' + rupees_(s.you.total) + ' (' + s.you.count + ' txns)</p>',
    '<p style="margin:0 0 8px;">Wife: ' + rupees_(s.wife.total) + ' (' + s.wife.count + ' txns)</p>',
    topHtml,
    '<p><b>Shared this month:</b> ' + rupees_(s.sharedMonthTotal) + '</p>',
    '</div>'
  ].join('');
}

function renderWeeklyText_(s, cats) {
  const lines = [
    'Week (' + s.dateLabel + '): ' + rupees_(s.total) + ' total',
    '  • You:  ' + rupees_(s.you.total) + '  (' + s.you.count + ' txns)',
    '  • Wife: ' + rupees_(s.wife.total) + '  (' + s.wife.count + ' txns)',
  ];
  if (s.top.length > 0) {
    lines.push('Top: ' + s.top.map(t => t.merchant + ' ' + rupees_(t.amount)).join(' · '));
  }
  if (cats.length > 0) {
    lines.push('By category:');
    for (const c of cats) lines.push('  ' + c.category + ': ' + rupees_(c.amount));
  }
  lines.push('Shared this month: ' + rupees_(s.sharedMonthTotal));
  return lines.join('\n');
}

function renderWeeklyHtml_(s, cats) {
  const topHtml = s.top.length
    ? '<p><b>Top:</b> ' + s.top.map(t => t.merchant + ' ' + rupees_(t.amount)).join(' · ') + '</p>'
    : '';
  const catRows = cats.map(c =>
    '<tr><td style="padding-right:16px;">' + c.category + '</td>' +
    '<td style="text-align:right;">' + rupees_(c.amount) + '</td></tr>'
  ).join('');
  const catTable = cats.length
    ? '<table style="border-collapse:collapse;margin-top:8px;">' +
      '<tr><th style="text-align:left;padding-right:16px;">Category</th><th style="text-align:right;">Amount</th></tr>' +
      catRows + '</table>'
    : '';
  return [
    '<div style="font-family:system-ui,sans-serif;font-size:14px;">',
    '<h2 style="margin:0 0 8px;">Weekly expense summary — ' + s.dateLabel + '</h2>',
    '<p style="margin:0 0 4px;"><b>Total:</b> ' + rupees_(s.total) + '</p>',
    '<p style="margin:0;">You: ' + rupees_(s.you.total) + ' (' + s.you.count + ' txns)</p>',
    '<p style="margin:0 0 8px;">Wife: ' + rupees_(s.wife.total) + ' (' + s.wife.count + ' txns)</p>',
    topHtml,
    catTable,
    '<p style="margin-top:8px;"><b>Shared this month:</b> ' + rupees_(s.sharedMonthTotal) + '</p>',
    '</div>'
  ].join('');
}

function sendTelegram_(token, chatId, text) {
  const url = 'https://api.telegram.org/bot' + token + '/sendMessage';
  UrlFetchApp.fetch(url, {
    method: 'post',
    payload: { chat_id: chatId, text: text },
    muteHttpExceptions: true,
  });
}
