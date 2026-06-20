// Digest.gs — daily 21:00 IST summary. Email + optional Telegram.

function digest() {
  const todayRows = todaysRows_();
  const summary = summarize_(todayRows);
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

function todaysRows_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_TRANSACTIONS);
  const last = sh.getLastRow();
  if (last < 2) return [];
  const values = sh.getRange(2, 1, last - 1, TX_HEADER.length).getValues();
  const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const out = [];
  for (const row of values) {
    const dateStr = String(row[1] || '');
    if (dateStr.indexOf(today) === 0) {
      out.push({
        amount: Number(row[2]) || 0,
        merchant: row[3],
        category: row[5],
        paid_by: row[6],
        shared: row[7] === true,
      });
    }
  }
  return out;
}

function summarize_(rows) {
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
    dateLabel: Utilities.formatDate(new Date(), TZ, 'd MMM yyyy'),
    total: total,
    you: { total: you.reduce((s, r) => s + r.amount, 0), count: you.length },
    wife: { total: wife.reduce((s, r) => s + r.amount, 0), count: wife.length },
    top: top,
    sharedMonthTotal: monthSharedTotal_(),
  };
}

function monthSharedTotal_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET_TRANSACTIONS);
  const last = sh.getLastRow();
  if (last < 2) return 0;
  const values = sh.getRange(2, 1, last - 1, TX_HEADER.length).getValues();
  const monthPrefix = Utilities.formatDate(new Date(), TZ, 'yyyy-MM');
  let sum = 0;
  for (const row of values) {
    const dateStr = String(row[1] || '');
    if (dateStr.indexOf(monthPrefix) === 0 && row[7] === true) sum += Number(row[2]) || 0;
  }
  return sum;
}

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

function sendTelegram_(token, chatId, text) {
  const url = 'https://api.telegram.org/bot' + token + '/sendMessage';
  UrlFetchApp.fetch(url, {
    method: 'post',
    payload: { chat_id: chatId, text: text },
    muteHttpExceptions: true,
  });
}
