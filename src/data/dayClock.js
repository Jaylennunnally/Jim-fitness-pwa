// Local calendar helpers for Home, Nutrition, and resume.
// Home always follows the device's current local date. Nutrition keeps its
// own selected day, and that selection moves forward only when it was "today".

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
// If Nutrition was sitting on that day, move it to the new local today.
// A day the person picked on purpose stays put.
export function rollCalendar({
  sel = null,
  dashToday = null,
  previousToday = null,
  now = new Date()
} = {}) {
  const today = localToday(now);
  const rolled = previousToday !== today;
  let nextSel = sel;
  if (!nextSel) nextSel = today;
  else if (rolled && previousToday && nextSel === previousToday) nextSel = today;
  else if (nextSel > today) nextSel = today;
  return {
    today,
    sel: nextSel,
    dashToday: today,
    rolled,
    homeDate: formatHomeDate(today),
    weekday: weekdayKey(now),
    week: weekKey(now),
    previousDashToday: dashToday
  };
}
