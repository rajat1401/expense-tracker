// Categorizer.gs — apply merchant_rules first, then Anthropic Haiku for leftovers.

function loadRules_() {
  const sh = ss_().getSheetByName(SHEET_RULES);
  if (!sh) return [];
  const range = sh.getDataRange().getValues();
  if (range.length < 2) return [];
  const header = range[0].map(h => String(h).trim().toLowerCase());
  const iPat = header.indexOf('merchant_pattern');
  const iCat = header.indexOf('category');
  const iShared = header.indexOf('shared');
  const rules = [];
  for (let r = 1; r < range.length; r++) {
    const pat = String(range[r][iPat] || '').trim();
    if (!pat) continue;
    rules.push({
      pattern: pat,
      regex: safeRegex_(pat),
      category: String(range[r][iCat] || '').trim(),
      shared: parseBool_(range[r][iShared]),
    });
  }
  return rules;
}

function applyRules_(rows, rules) {
  // Mutates rows: sets category + shared when a rule matches. Returns unmatched indices.
  // Matches against merchant + account + the email subject/snippet — merchant
  // extraction from bank emails is often imperfect (falls back to generic
  // strings like "HDFC txn"), but the raw subject/body usually names the
  // merchant clearly, so searching that text catches far more rules.
  const unmatched = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const combined = [r.merchant, r.account, r.raw_subject, r.raw_snippet].filter(Boolean).join(' ');
    const hay = combined.toLowerCase();
    let hit = null;
    for (const rule of rules) {
      if (rule.regex) {
        if (rule.regex.test(combined)) { hit = rule; break; }
      } else if (hay.indexOf(rule.pattern.toLowerCase()) >= 0) {
        hit = rule; break;
      }
    }
    if (hit) {
      r.category = hit.category || 'Uncategorized';
      r.shared = (hit.shared !== null) ? hit.shared : !!SHARED_BY_DEFAULT[r.category];
    } else {
      unmatched.push(i);
    }
  }
  return unmatched;
}

function categorizeWithLLM_(rows, unmatchedIdx) {
  if (unmatchedIdx.length === 0) return;
  const key = getAnthropicKey_();
  if (!key) {
    // No API key — leave as Uncategorized and use default shared flag.
    for (const i of unmatchedIdx) {
      rows[i].category = 'Uncategorized';
      rows[i].shared = !!SHARED_BY_DEFAULT['Uncategorized'];
    }
    return;
  }

  // Batch up to 20 per call. Each item: {id, merchant, account, amount}.
  const BATCH = 20;
  for (let start = 0; start < unmatchedIdx.length; start += BATCH) {
    const batch = unmatchedIdx.slice(start, start + BATCH).map(i => ({
      id: rows[i].id,
      merchant: rows[i].merchant,
      account: rows[i].account,
      amount: rows[i].amount,
      subject: rows[i].raw_subject,
    }));
    const result = callAnthropic_(key, batch);
    if (!result) continue;
    const byId = {};
    for (const item of result) byId[item.id] = item;
    for (const i of unmatchedIdx.slice(start, start + BATCH)) {
      const hit = byId[rows[i].id];
      if (hit) {
        const cat = (CATEGORIES.indexOf(hit.category) >= 0) ? hit.category : 'Uncategorized';
        rows[i].category = cat;
        rows[i].shared = (typeof hit.shared === 'boolean') ? hit.shared : !!SHARED_BY_DEFAULT[cat];
      } else {
        rows[i].category = 'Uncategorized';
        rows[i].shared = false;
      }
    }
  }
}

function callAnthropic_(key, batch) {
  const sys =
    'You categorize Indian household expenses for a couple setting up a new home in Bangalore.\n' +
    'Allowed categories: ' + CATEGORIES.join(', ') + '.\n' +
    'Each item includes the email subject, which often names the merchant or ' +
    'purpose more clearly than the extracted merchant field — use it.\n' +
    'Mark shared=true when the expense is for the household (furniture, groceries, rent, utilities, ' +
    'appliances, home services). Mark shared=false for personal items (individual meals, personal ' +
    'transport, personal shopping). When unsure, prefer shared=false.\n' +
    'Return ONLY a JSON array, no prose, one element per input id, shape: ' +
    '{"id":"...","category":"...","shared":true|false}.';

  const userMsg = JSON.stringify(batch);
  const payload = {
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 1024,
    system: sys,
    messages: [{ role: 'user', content: userMsg }],
  };

  let resp;
  try {
    resp = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
      method: 'post',
      contentType: 'application/json',
      headers: {
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true,
    });
  } catch (e) {
    Logger.log('Anthropic fetch error: ' + e);
    return null;
  }
  if (resp.getResponseCode() >= 300) {
    Logger.log('Anthropic non-2xx: ' + resp.getResponseCode() + ' ' + resp.getContentText().slice(0, 500));
    return null;
  }
  const data = JSON.parse(resp.getContentText());
  const text = (data.content && data.content[0] && data.content[0].text) || '';
  return safeJsonArray_(text);
}

function safeJsonArray_(text) {
  if (!text) return null;
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end < 0) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch (e) { return null; }
}

function safeRegex_(pat) {
  // Treat /.../flags as a regex literal; otherwise substring match (handled by caller).
  const m = pat.match(/^\/(.+)\/([gimsuy]*)$/);
  if (!m) return null;
  try { return new RegExp(m[1], m[2] || 'i'); } catch (e) { return null; }
}

function parseBool_(v) {
  if (v === true || v === false) return v;
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim().toLowerCase();
  if (s === 'true' || s === 'yes' || s === '1') return true;
  if (s === 'false' || s === 'no' || s === '0') return false;
  return null;
}
