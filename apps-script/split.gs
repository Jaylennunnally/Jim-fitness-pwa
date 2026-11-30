/**
 * My Split for the JIM tracker.
 *
 * Paste this whole file at the BOTTOM of Code.gs. Do not replace Code.gs with
 * this file. It does not contain a token, a web app URL, or a spreadsheet id.
 *
 * Then, inside doGet, AFTER the token check and NEXT TO the action=add branch,
 * add this hook. An unauthenticated request must never reach it:
 *
 *   var splitResponse = jimSplitHandle_(e);
 *   if (splitResponse) return splitResponse;
 *
 * Save. Deploy → Manage deployments → pencil on the existing web app →
 * Version: New version → Deploy. Do not create a second deployment. Access
 * stays Anyone. The /exec link does not change.
 *
 * Reads tabs "Semester Split", "Break Split", and "Abs & Extras".
 * Writes only the Done column on the split tabs, and weekday checkbox columns
 * on Abs & Extras.
 *
 * Bound scripts can leave JIM_SPREADSHEET_ID blank (the container sheet is
 * used). If Code.gs already opens the tracker with openById, paste that same
 * id here. Do not commit the id anywhere.
 */
var JIM_SPREADSHEET_ID = '';

var JIM_DAY_COLS_ = {sun:'Sun',mon:'Mon',tue:'Tue',wed:'Wed',thu:'Thu',fri:'Fri',sat:'Sat'};

function jimSplitHandle_(e) {
  var p = (e && e.parameter) || {};
  var action = String(p.action || '');
  if (action !== 'split' && action !== 'splitDone') return null;
  try {
    if (action === 'splitDone') jimSplitWrite_(p);
    return jimJson_({ok:true, data:jimSplitRead_()});
  } catch (err) {
    return jimJson_({ok:false, error:String(err && err.message ? err.message : err)});
  }
}

function jimJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function jimSplitBook_() {
  if (JIM_SPREADSHEET_ID) return SpreadsheetApp.openById(JIM_SPREADSHEET_ID);
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  throw new Error('My Split could not see the tracker. Paste the spreadsheet id into JIM_SPREADSHEET_ID if this script uses openById.');
}

function jimSplitRead_() {
  var ss = jimSplitBook_();
  return {
    plans:{
      semester:jimReadPlan_(ss.getSheetByName('Semester Split'), 'Semester Split'),
      break:jimReadPlan_(ss.getSheetByName('Break Split'), 'Break Split')
    },
    extras:jimReadExtras_(ss.getSheetByName('Abs & Extras'))
  };
}

function jimNormHeader_(s) {
  return String(s == null ? '' : s).replace(/^\s+|\s+$/g, '').toLowerCase();
}

function jimCell_(v) {
  if (v == null || v === '') return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  return String(v).replace(/^\s+|\s+$/g, '');
}

function jimDone_(v) {
  if (v === true || v === 1) return true;
  var s = String(v == null ? '' : v).replace(/^\s+|\s+$/g, '').toLowerCase();
  return s === 'true' || s === 'yes' || s === 'y' || s === 'x' || s === '1';
}

function jimIsHeaderCell_(s) {
  var h = jimNormHeader_(s);
  if (!h) return false;
  if (JIM_DAY_COLS_[h]) return true;
  if (h.indexOf('sets') === 0) return true;
  return {day:1,focus:1,'#':1,exercise:1,rest:1,notes:1,done:1,target:1,amount:1,round:1,work:1,reps:1,when:1,what:1,details:1,detail:1,rule:1,no:1}[h] === 1;
}

function jimIsHeaderRow_(row) {
  var n = 0;
  for (var i = 0; i < row.length; i++) {
    if (jimCell_(row[i]) === '') continue;
    n++;
    if (!jimIsHeaderCell_(row[i])) return false;
  }
  return n >= 2;
}

function jimRowEmpty_(row) {
  for (var i = 0; i < row.length; i++) if (jimCell_(row[i]) !== '') return false;
  return true;
}

function jimReadPlan_(sh, sheetName) {
  if (!sh) return {banner:'', rows:[]};
  var values = sh.getDataRange().getValues();
  var headerAt = -1;
  for (var i = 0; i < values.length; i++) {
    if (jimNormHeader_(values[i][0]) === 'day' && jimIsHeaderRow_(values[i])) { headerAt = i; break; }
  }
  if (headerAt < 0) return {banner:'', rows:[]};
  var map = {};
  for (var c = 0; c < values[headerAt].length; c++) {
    var h = jimNormHeader_(values[headerAt][c]);
    if (!h) continue;
    if (h.indexOf('sets') === 0) map.sets = c;
    else if (h === '#' || h === 'no') map.n = c;
    else map[h] = c;
  }
  function at(row, key) {
    return map[key] == null ? '' : jimCell_(row[map[key]]);
  }
  var rows = [];
  for (var r = headerAt + 1; r < values.length; r++) {
    if (jimRowEmpty_(values[r])) continue;
    var name = at(values[r], 'exercise');
    var day = at(values[r], 'day');
    var focus = at(values[r], 'focus');
    if (!name && !day && !focus) continue;
    rows.push({
      sheet:sheetName,
      row:r + 1,
      col:'Done',
      day:day,
      focus:focus,
      n:map.n == null ? '' : jimCell_(values[r][map.n]),
      name:name,
      sets:map.sets == null ? '' : jimCell_(values[r][map.sets]),
      rest:at(values[r], 'rest'),
      notes:at(values[r], 'notes'),
      done:map.done == null ? false : jimDone_(values[r][map.done])
    });
  }
  return {banner:headerAt > 0 ? jimCell_(values[0][0]) : '', rows:rows};
}

function jimExtraItem_(row, headers, rowNum) {
  var idx = {};
  for (var c = 0; c < headers.length; c++) {
    var h = jimNormHeader_(headers[c]);
    if (h) idx[h] = c;
  }
  function col() {
    for (var a = 0; a < arguments.length; a++) if (idx[arguments[a]] != null) return idx[arguments[a]];
    return -1;
  }
  var nameAt = col('exercise', 'target', 'what', 'rule');
  if (nameAt < 0) {
    for (var i = 0; i < row.length; i++) if (jimCell_(row[i])) { nameAt = i; break; }
  }
  if (nameAt < 0) return null;
  var name = jimCell_(row[nameAt]);
  if (!name) return null;
  var noteAt = col('notes', 'detail', 'details');
  var note = noteAt >= 0 ? jimCell_(row[noteAt]) : '';
  var checks = [];
  var meta = [];
  for (var j = 0; j < headers.length; j++) {
    var key = jimNormHeader_(headers[j]);
    if (!key || j === nameAt || j === noteAt) continue;
    if (JIM_DAY_COLS_[key]) checks.push({col:JIM_DAY_COLS_[key], done:jimDone_(row[j])});
    else if (jimCell_(row[j])) meta.push(jimCell_(row[j]));
  }
  return {sheet:'Abs & Extras', row:rowNum, name:name, meta:meta.join(' · '), note:note, checks:checks};
}

function jimReadExtras_(sh) {
  if (!sh) return {banner:'', blocks:[]};
  var values = sh.getDataRange().getValues();
  if (!values.length) return {banner:'', blocks:[]};
  var start = 0;
  var banner = '';
  if (!jimIsHeaderRow_(values[0]) && !(values[1] && jimIsHeaderRow_(values[1]))) {
    banner = jimCell_(values[0][0]);
    start = 1;
  }
  var blocks = [];
  var i = start;
  while (i < values.length) {
    if (jimRowEmpty_(values[i])) { i++; continue; }
    var nxt = i + 1 < values.length ? values[i + 1] : null;
    if (nxt && jimIsHeaderRow_(nxt) && !jimIsHeaderRow_(values[i])) {
      var title = jimCell_(values[i][0]);
      var headers = nxt;
      i += 2;
      var items = [];
      while (i < values.length) {
        if (jimRowEmpty_(values[i])) break;
        var nxt2 = i + 1 < values.length ? values[i + 1] : null;
        if (nxt2 && jimIsHeaderRow_(nxt2) && !jimIsHeaderRow_(values[i])) break;
        if (!jimIsHeaderRow_(values[i])) {
          var item = jimExtraItem_(values[i], headers, i + 1);
          if (item) items.push(item);
        }
        i++;
      }
      var columns = [];
      for (var c = 0; c < headers.length; c++) {
        var day = JIM_DAY_COLS_[jimNormHeader_(headers[c])];
        if (day) columns.push(day);
      }
      blocks.push({title:title, kind:columns.length ? 'checks' : 'info', columns:columns, sheet:'Abs & Extras', items:items});
      continue;
    }
    i++;
  }
  return {banner:banner, blocks:blocks};
}

function jimHeaderAbove_(sh, row) {
  var width = Math.max(sh.getLastColumn(), 1);
  // 4-arg getRange is (startRow, startColumn, numRows, numColumns). numRows is
  // the sheet row we were asked about, so this includes that row and everything above it.
  var values = sh.getRange(1, 1, row, width).getValues();
  for (var i = row - 2; i >= 0; i--) {
    if (jimIsHeaderRow_(values[i])) return values[i];
  }
  throw new Error('missing header');
}

function jimSplitWrite_(p) {
  var sheetName = String(p.sheet || '');
  if (sheetName !== 'Semester Split' && sheetName !== 'Break Split' && sheetName !== 'Abs & Extras') throw new Error('unknown sheet');
  var row = parseInt(p.row, 10);
  if (!(row >= 2 && row < 2000)) throw new Error('bad row');
  var want = jimNormHeader_(p.col || '');
  if (JIM_DAY_COLS_[want]) want = JIM_DAY_COLS_[want].toLowerCase();
  if (!want) throw new Error('unknown column');
  var sh = jimSplitBook_().getSheetByName(sheetName);
  if (!sh) throw new Error('missing sheet');
  var headers = jimHeaderAbove_(sh, row);
  var col = 0;
  var nameCol = 0;
  for (var c = 0; c < headers.length; c++) {
    var h = jimNormHeader_(headers[c]);
    if (!nameCol && (h === 'exercise' || h === 'target' || h === 'what' || h === 'rule')) nameCol = c + 1;
    var label = JIM_DAY_COLS_[h] ? JIM_DAY_COLS_[h].toLowerCase() : h;
    if (label === want) col = c + 1;
  }
  if (!col) throw new Error('unknown column');
  var chosen = jimNormHeader_(headers[col - 1]);
  if (sheetName === 'Abs & Extras') {
    if (!JIM_DAY_COLS_[chosen]) throw new Error('unknown column');
  } else if (chosen !== 'done') {
    throw new Error('unknown column');
  }
  if (p.expect) {
    if (!nameCol) throw new Error('missing exercise column');
    var actual = jimCell_(sh.getRange(row, nameCol).getValue());
    if (actual !== String(p.expect)) throw new Error('That row changed in the sheet. Refresh and try again.');
  }
  sh.getRange(row, col).setValue(String(p.done) === '1');
  SpreadsheetApp.flush();
}
