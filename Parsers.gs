// Parsers.gs — turn one Gmail message into {date, amount, merchant, account} or null.
//
// Approach: each parser is a regex-led best-effort. If a known sender lands here
// and the regexes don't fire, we still return a partial row so it shows up in
// the sheet with raw_subject/snippet — better than silently dropping it.

function parseMessage_(msg) {
  const from = extractEmail_(msg.getFrom());
  const account = SENDER_TO_ACCOUNT[from] || guessAccountFromSubject_(msg.getSubject());
  const subject = msg.getSubject() || '';
  const body = bodyText_(msg);
  const date = msg.getDate();

  let parsed = null;
  if (from.indexOf('hdfcbank') >= 0)        parsed = parseHdfc_(subject, body);
  else if (from.indexOf('icicibank') >= 0)  parsed = parseIcici_(subject, body);
  else if (from.indexOf('axisbank') >= 0)   parsed = parseAxis_(subject, body);
  else if (from.indexOf('sbi') >= 0 || from.indexOf('sbicard') >= 0) parsed = parseSbi_(subject, body);
  else if (from.indexOf('kotak') >= 0)      parsed = parseKotak_(subject, body);
  else if (from.indexOf('cred.club') >= 0)  parsed = parseCred_(subject, body);
  else if (from.indexOf('google.com') >= 0) parsed = parseGPay_(subject, body);
  else if (from.indexOf('phonepe') >= 0)    parsed = parsePhonePe_(subject, body);
  else                                      parsed = parseGeneric_(subject, body);

  if (!parsed) return null;
  return {
    date: parsed.date || date,
    amount: parsed.amount,
    merchant: cleanMerchant_(parsed.merchant),
    account: account || 'Unknown',
  };
}

// ---- Per-bank parsers ----------------------------------------------------

function parseHdfc_(subject, body) {
  // HDFC card: "...Rs.1,234.50 has been spent on your HDFC Bank Card xx1234 at MERCHANT NAME on dd-mm-yyyy"
  // HDFC SB: "Rs.500.00 debited from a/c **1234 to MERCHANT via UPI on dd-MMM-yy"
  const amt = pickAmount_(body) || pickAmount_(subject);
  if (!amt) return null;
  const m = body.match(/\b(?:at|to|towards|info[:\-]?)\s+([A-Z0-9 .,&'\/\-\*]{3,60}?)(?:\s+on|\s+dated|\s+via|\.|,)/i)
        || body.match(/UPI\/[^\/]+\/([A-Z0-9 .,&'\/\-\*]{3,60}?)(?:\s+on|\.|,|$)/i)
        || subject.match(/\bat\s+([A-Z0-9 .,&'\/\-\*]{3,60}?)(?:\s+on|\.|,|$)/i);
  return { amount: amt, merchant: m ? m[1] : 'HDFC txn' };
}

function parseIcici_(subject, body) {
  // ICICI: "INR 1,234.00 spent using ICICI Bank Card XX1234 on dd-mmm-yy at MERCHANT."
  const amt = pickAmount_(body) || pickAmount_(subject);
  if (!amt) return null;
  const m = body.match(/\bat\s+([A-Z0-9 .,&'\/\-\*]{3,60}?)(?:\.|,|\s+on|\s+via|$)/i)
        || body.match(/\bInfo[:\-]?\s*([A-Z0-9 .,&'\/\-\*]{3,60}?)(?:\.|,|\s+on|\s+via|$)/i);
  return { amount: amt, merchant: m ? m[1] : 'ICICI txn' };
}

function parseAxis_(subject, body) {
  const amt = pickAmount_(body) || pickAmount_(subject);
  if (!amt) return null;
  const m = body.match(/\btowards\s+([A-Z0-9 .,&'\/\-\*]{3,60}?)(?:\s+on|\s+via|\.|,|$)/i)
        || body.match(/\bat\s+([A-Z0-9 .,&'\/\-\*]{3,60}?)(?:\s+on|\s+via|\.|,|$)/i);
  return { amount: amt, merchant: m ? m[1] : 'Axis txn' };
}

function parseSbi_(subject, body) {
  const amt = pickAmount_(body) || pickAmount_(subject);
  if (!amt) return null;
  const m = body.match(/\bat\s+([A-Z0-9 .,&'\/\-\*]{3,60}?)(?:\s+on|\s+via|\.|,|$)/i)
        || body.match(/\bto\s+(?:VPA\s+)?([A-Z0-9@.\-_ ]{3,60}?)(?:\s+on|\s+via|\.|,|$)/i);
  return { amount: amt, merchant: m ? m[1] : 'SBI txn' };
}

function parseKotak_(subject, body) {
  const amt = pickAmount_(body) || pickAmount_(subject);
  if (!amt) return null;
  const m = body.match(/\bat\s+([A-Z0-9 .,&'\/\-\*]{3,60}?)(?:\s+on|\s+via|\.|,|$)/i)
        || body.match(/\bto\s+([A-Z0-9 .,&'\/\-\*]{3,60}?)(?:\s+on|\s+via|\.|,|$)/i);
  return { amount: amt, merchant: m ? m[1] : 'Kotak txn' };
}

function parseCred_(subject, body) {
  const amt = pickAmount_(body) || pickAmount_(subject);
  if (!amt) return null;
  const m = subject.match(/\bto\s+([A-Z0-9 .,&'\/\-]+?)(?:\s+card|\s+bill|$)/i);
  return { amount: amt, merchant: m ? (m[1] + ' (via Cred)') : 'Cred CC payment' };
}

function parseGPay_(subject, body) {
  // GPay receipt: "You paid Rs.250.00 to MERCHANT NAME"
  const amt = pickAmount_(body) || pickAmount_(subject);
  if (!amt) return null;
  const m = body.match(/\bpaid\s+(?:Rs\.?|INR|₹)\s*[\d,.]+\s+to\s+([^\n\r]+?)(?:\s+on|\s+UPI|\.|$)/i)
        || subject.match(/\bto\s+(.+?)\s+on/i);
  return { amount: amt, merchant: m ? m[1] : 'GPay txn' };
}

function parsePhonePe_(subject, body) {
  const amt = pickAmount_(body) || pickAmount_(subject);
  if (!amt) return null;
  const m = body.match(/\bpaid\s+(?:Rs\.?|INR|₹)\s*[\d,.]+\s+to\s+([^\n\r]+?)(?:\s+on|\.|$)/i)
        || body.match(/\bto\s+([A-Z0-9 .,&'\/\-]{3,60}?)(?:\s+on|\s+via|\.|,|$)/i);
  return { amount: amt, merchant: m ? m[1] : 'PhonePe txn' };
}

function parseGeneric_(subject, body) {
  const amt = pickAmount_(body) || pickAmount_(subject);
  if (!amt) return null;
  const m = body.match(/\b(?:at|to|towards)\s+([A-Z0-9 .,&'\/\-]{3,60}?)(?:\s+on|\s+via|\.|,|$)/i)
        || subject.match(/\b(?:at|to|towards)\s+(.{3,60}?)(?:\s+on|\s+via|\.|,|$)/i);
  return { amount: amt, merchant: m ? m[1] : (subject || 'Unknown') };
}

// Refund/credit/reversal emails should not become spend rows.
function isRefund_(msg) {
  const re = /\brefund(?:ed|s)?\b|\brevers(?:ed|al|als)?\b|\bcredited\b|\bcredit\s+alert\b|(?:has\s+been|was)\s+credit(?:ed)?\s+to\b|\bcredit(?:ed)?\s+(?:of|for)\s+(?:rs\.?|inr|₹)|\bcredit-back\b/i;
  const subject = msg.getSubject() || '';
  if (re.test(subject)) return true;
  return re.test(bodyText_(msg));
}

// ---- Helpers -------------------------------------------------------------

function pickAmount_(text) {
  if (!text) return null;
  // Match "Rs 1,234.56" / "INR 1234" / "₹1234.5". Take the first plausible figure.
  const re = /(?:Rs\.?|INR|₹)\s*([0-9][0-9,]*(?:\.\d{1,2})?)/i;
  const m = text.match(re);
  if (!m) return null;
  const n = parseFloat(m[1].replace(/,/g, ''));
  return isFinite(n) ? n : null;
}

function cleanMerchant_(s) {
  if (!s) return '';
  return s.replace(/\s+/g, ' ')
          // Drop payment-gateway tails like " VIA SMARTBUY", " via PayU", " via Razorpay".
          .replace(/\s+via\s+.+$/i, '')
          .replace(/[.,;:\-\*]+$/g, '')
          .trim()
          .slice(0, 80);
}

function bodyText_(msg) {
  // Prefer plain text; strip HTML if needed.
  const plain = msg.getPlainBody();
  if (plain && plain.length > 0) return plain;
  return (msg.getBody() || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ');
}

function extractEmail_(fromField) {
  if (!fromField) return '';
  const m = fromField.match(/<([^>]+)>/);
  return (m ? m[1] : fromField).toLowerCase().trim();
}

function guessAccountFromSubject_(subject) {
  if (!subject) return null;
  const s = subject.toLowerCase();
  if (s.indexOf('hdfc') >= 0)  return 'HDFC';
  if (s.indexOf('icici') >= 0) return 'ICICI';
  if (s.indexOf('axis') >= 0)  return 'Axis';
  if (s.indexOf('sbi') >= 0)   return 'SBI';
  if (s.indexOf('kotak') >= 0) return 'Kotak';
  return null;
}
