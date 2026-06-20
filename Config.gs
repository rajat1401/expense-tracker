// Config.gs — shared constants and lookups.
// Secrets live in Script Properties (File → Project Settings → Script properties), not here.

const SHEET_TRANSACTIONS = 'transactions';
const SHEET_RULES = 'merchant_rules';

const LABEL_BANK = 'bank-transactions';
const LABEL_PROCESSED = 'bank-transactions/processed';
const LABEL_UNPARSED = 'bank-transactions/unparsed';

// The "+wife" alias trick: wife forwards her bank emails to YOUR_GMAIL+wife@gmail.com.
// Gmail delivers them to your inbox; we detect the alias from the To: header.
// Set WIFE_ALIAS_TAG in Script Properties to the part after "+" (default: "wife").
const PAID_BY_YOU = 'you';
const PAID_BY_WIFE = 'wife';

// Sender → bank-account label. Add as new senders show up in the unparsed label.
const SENDER_TO_ACCOUNT = {
  'alerts@hdfcbank.net':            'HDFC SB',
  'cc.alerts@hdfcbank.com':         'HDFC CC',
  'cards@hdfcbank.net':             'HDFC CC',
  'emailstatements.cards@hdfcbank.net': 'HDFC CC',
  'credit_cards@icicibank.com':     'ICICI CC',
  'no-reply@icicibank.com':         'ICICI SB',
  'statements@icicibank.com':       'ICICI CC',
  'donotreply.sbiatm@alerts.sbi.co.in': 'SBI SB',
  'cards@sbicard.com':              'SBI CC',
  'alerts@axisbank.com':            'Axis SB',
  'cc.statements@axisbank.com':     'Axis CC',
  'creditcards@kotak.com':          'Kotak CC',
  'noreply@kotak.com':              'Kotak SB',
  'noreply@cred.club':              'Cred',
  'noreply@google.com':             'GPay-UPI',
  'gpay-noreply@google.com':        'GPay-UPI',
  'payments-noreply@phonepe.com':   'PhonePe-UPI',
};

const CATEGORIES = [
  'Furniture', 'Appliances', 'Groceries', 'Rent', 'Utilities',
  'Eating Out', 'Transport', 'Personal', 'Uncategorized'
];

// Default shared-by-category. merchant_rules sheet can override per-merchant.
const SHARED_BY_DEFAULT = {
  'Furniture': true,
  'Appliances': true,
  'Groceries': true,
  'Rent': true,
  'Utilities': true,
  'Eating Out': false,
  'Transport': false,
  'Personal': false,
  'Uncategorized': false,
};

const TZ = 'Asia/Kolkata';

function props_() { return PropertiesService.getScriptProperties(); }
function prop_(key, fallback) {
  const v = props_().getProperty(key);
  return (v === null || v === undefined || v === '') ? fallback : v;
}

function getAnthropicKey_() { return prop_('ANTHROPIC_API_KEY', ''); }
function getWifeAliasTag_() { return prop_('WIFE_ALIAS_TAG', 'wife'); }
function getDigestRecipients_() {
  // Comma-separated emails. Defaults to script owner if unset.
  return prop_('DIGEST_RECIPIENTS', Session.getActiveUser().getEmail());
}
function getTelegramBotToken_() { return prop_('TELEGRAM_BOT_TOKEN', ''); }
function getTelegramChatId_() { return prop_('TELEGRAM_CHAT_ID', ''); }
