// Expenses bridge for the Check-in website.
// Paste into the Google Sheet: Extensions → Apps Script, replace everything, save,
// then Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
// Copy the web app URL and the KEY below into the website's Expenses setup.

const KEY = 'change-this-to-your-own-secret';

const SYNC_SHEET = 'Sync Sheet';   // matched ignoring spaces at the ends
const DEAL_SHEET = 'Deal Later';
const SYNC_RANGE = 'A1:P300';

// The sheet's totals first covered only ~15 rows. Widen them so 200 entries count.
// Only an untouched original formula is changed, so your own edits are kept.
const FORMULA_UPGRADES = [
  ['I6',  '=SUM(I8:I38)',  '=SUM(I8:I207)'],   // Total variable expense
  ['O11', '=SUM(C23:C37)', '=SUM(C23:C222)'],  // Other expense from credit card
];

function upgradeFormulas(sh) {
  FORMULA_UPGRADES.forEach(([a1, from, to]) => {
    const cell = sh.getRange(a1);
    if (cell.getFormula().replace(/s/g, '').toUpperCase() === from) cell.setFormula(to);
  });
}

function doGet(e)  { return respond(e.parameter || {}); }
function doPost(e) { return respond(JSON.parse(e.postData.contents || '{}')); }

function respond(p) {
  let out;
  if (p.key !== KEY) out = { error: 'Wrong key' };
  else if (p.goals) {
    try { out = { goals: goalsProxy(p.goals) }; }
    catch (err) { out = { error: String(err.message || err) }; }
  }
  else {
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const ss = SpreadsheetApp.getActive();
      upgradeFormulas(syncSheet(ss));
      (p.ops || []).forEach(op => runOp(ss, op));
      SpreadsheetApp.flush();
      out = readAll(ss);
    } catch (err) {
      out = { error: String(err.message || err) };
    } finally {
      lock.releaseLock();
    }
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// Goals tab: the website sends Google Sheets API requests for its linked Goals sheet,
// and they run here as you, so the website never needs its own Google sign-in.
function goalsProxy(g) {
  if (!/^[a-zA-Z0-9_-]{25,}$/.test(g.id || '')) throw new Error('Bad Goals sheet id');
  const token = ScriptApp.getOAuthToken();
  const reqs = (g.reqs || []).map(r => {
    const path = r.path || '';
    if (path && !/^[?/:]/.test(path)) throw new Error('Bad request path');
    const o = {
      url: 'https://sheets.googleapis.com/v4/spreadsheets/' + g.id + path,
      method: (r.method || 'get').toLowerCase(),
      headers: { Authorization: 'Bearer ' + token },
      muteHttpExceptions: true,
    };
    if (r.body !== undefined && r.body !== null) { o.contentType = 'application/json'; o.payload = JSON.stringify(r.body); }
    return o;
  });
  return UrlFetchApp.fetchAll(reqs).map(res => {
    let body = {};
    try { body = JSON.parse(res.getContentText()); } catch (e) {}
    return { status: res.getResponseCode(), body };
  });
}

// If Google asks for access after an update, pick this function at the top of the
// editor and click Run once, then allow.
function authorize() {
  const id = SpreadsheetApp.getActive().getId();
  SpreadsheetApp.openById(id);
  const res = UrlFetchApp.fetch('https://sheets.googleapis.com/v4/spreadsheets/' + id + '?fields=properties.title', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true,
  });
  Logger.log(res.getResponseCode() + ' ' + res.getContentText());
}

function syncSheet(ss) {
  const sh = ss.getSheets().find(s => s.getName().trim() === SYNC_SHEET);
  if (!sh) throw new Error('No tab named "' + SYNC_SHEET + '"');
  return sh;
}

function dealSheet(ss) {
  let sh = ss.getSheetByName(DEAL_SHEET);
  if (!sh) {
    sh = ss.insertSheet(DEAL_SHEET);
    sh.getRange('A1:C1').setValues([['Date', 'Item', 'Amount']]).setFontWeight('bold');
  }
  return sh;
}

function sheetFor(ss, name) { return name === 'deal' ? dealSheet(ss) : syncSheet(ss); }

// {date:'yyyy-mm-dd'} becomes a real date; text starting with = becomes a formula
function cellValue(v) {
  if (v && typeof v === 'object' && v.date) {
    const [y, m, d] = v.date.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  return v === null || v === undefined ? '' : v;
}

function runOp(ss, op) {
  const sh = sheetFor(ss, op.sheet);
  if (op.type === 'set') {
    sh.getRange(op.a1).setValue(cellValue(op.v));
    return;
  }
  // Row operations inside a block such as F8:I38: the rows below move up or down,
  // anything outside the block is untouched
  const range = sh.getRange(op.range);
  const formulas = range.getFormulas();
  const values = range.getValues();
  const rows = values.map((row, i) => row.map((v, j) => formulas[i][j] || v));
  const shown = range.getDisplayValues();
  const width = rows[0].length;
  const blank = () => new Array(width).fill('');
  const used = shown.reduce((last, row, i) => row.some(c => c !== '') ? i + 1 : last, 0);

  if (op.type === 'update' || op.type === 'delete') {
    if (op.match !== undefined && shown[op.index].join('|') !== op.match)
      throw new Error('The sheet changed since you loaded it. Refreshed, please try again.');
  }
  if (op.type === 'append') {
    if (used >= rows.length) throw new Error('This section is full in the sheet');
    rows[used] = op.row.map(cellValue);
  } else if (op.type === 'insert') {
    if (used >= rows.length) throw new Error('This section is full in the sheet');
    rows.splice(op.index, 0, op.row.map(cellValue));
    rows.pop();
  } else if (op.type === 'update') {
    op.row.forEach((v, j) => { if (v !== undefined && v !== null) rows[op.index][j] = cellValue(v); });
  } else if (op.type === 'delete') {
    rows.splice(op.index, 1);
    rows.push(blank());
  } else {
    throw new Error('Unknown operation ' + op.type);
  }
  range.setValues(rows);
  // Keep dates looking like dates after rows move
  if (op.dateCol !== undefined) {
    sh.getRange(range.getRow(), range.getColumn() + op.dateCol, rows.length, 1).setNumberFormat('dd mmm yyyy');
  }
}

function readAll(ss) {
  const sync = syncSheet(ss).getRange(SYNC_RANGE);
  const deal = dealSheet(ss);
  const last = Math.max(deal.getLastRow(), 2);
  return {
    sync: {
      shown: sync.getDisplayValues(),
      values: sync.getValues(),
      formulas: sync.getFormulas(),
    },
    deal: { shown: deal.getRange('A1:C' + (last + 1)).getDisplayValues() },
    at: new Date().toISOString(),
  };
}
