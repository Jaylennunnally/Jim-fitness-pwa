// Local calendar helpers for Home, Nutrition, Progress, and resume.
// The app's "today" always follows the device's current local date.
// The selected day moves forward only when it was the previous today.
// A past day opened with the arrows stays put.

export function localToday(date = new Date()) {
  return date.getFullYear() + '-'
    + String(date.getMonth() + 1).padStart(2, '0') + '-'
    + String(date.getDate()).padStart(2, '0');
}

export function parseDay(key) {
  const [year, month, day] = String(key || '').split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function formatHomeDate(key) {
  return parseDay(key).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric'
  }).toUpperCase();
}

export function weekdayKey(date = new Date()) {
  return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][(date.getDay() + 6) % 7];
}

export function weekKey(date = new Date()) {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
  return localToday(day);
}

// previousToday is the local day the app last treated as today.
// dashToday is the today stamp on the cached or loaded dashboard.
// If the selected day was that old today, move it to the new local today.
// A day the person picked on purpose stays put.
export function rollCalendar({
  sel = null,
  dashToday = null,
  previousToday = null,
  now = new Date()
} = {}) {
  const today = localToday(now);
  const previous = previousToday || dashToday || today;
  const rolled = previous !== today;
  let nextSel = sel;
  if (!nextSel) nextSel = today;
  else if (rolled && nextSel === previous) nextSel = today;
  else if (dashToday && rolled && nextSel === dashToday) nextSel = today;
  else if (nextSel > today) nextSel = today;
  return {
    today,
    sel: nextSel,
    dashToday: today,
    rolled,
    homeDate: formatHomeDate(today),
    nutritionIsToday: nextSel === today,
    weekday: weekdayKey(now),
    week: weekKey(now),
    previousToday: previous
  };
}
