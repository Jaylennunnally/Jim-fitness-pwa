import assert from 'node:assert/strict';
import test from 'node:test';
import { formatHomeDate, localToday, rollCalendar } from '../src/data/dayClock.js';

test('Home date uses the local calendar day, including after midnight', () => {
  const monday = new Date(2026, 11, 21, 23, 50, 0);
  const tuesday = new Date(2026, 11, 22, 0, 5, 0);
  assert.equal(localToday(monday), '2026-12-21');
  assert.equal(localToday(tuesday), '2026-12-22');
  assert.equal(formatHomeDate('2026-12-21'), 'MONDAY, DECEMBER 21');
  assert.equal(formatHomeDate('2026-12-22'), 'TUESDAY, DECEMBER 22');
});

test('resume after midnight moves Home and a Nutrition day that was today', () => {
  const rolled = rollCalendar({
    sel: '2026-12-21',
    dashToday: '2026-12-21',
    previousToday: '2026-12-21',
    now: new Date(2026, 11, 22, 11, 27, 0)
  });
  assert.equal(rolled.rolled, true);
  assert.equal(rolled.today, '2026-12-22');
  assert.equal(rolled.sel, '2026-12-22');
  assert.equal(rolled.homeDate, 'TUESDAY, DECEMBER 22');
  assert.equal(rolled.weekday, 'Tue');
});

test('a Nutrition day the person picked stays put when the calendar rolls', () => {
  const rolled = rollCalendar({
    sel: '2026-12-18',
    dashToday: '2026-12-21',
    previousToday: '2026-12-21',
    now: new Date(2026, 11, 22, 8, 0, 0)
  });
  assert.equal(rolled.sel, '2026-12-18');
  assert.equal(rolled.homeDate, 'TUESDAY, DECEMBER 22');
  assert.equal(rolled.today, '2026-12-22');
});

test('opening the app on a later day does not keep a cached yesterday', () => {
  const rolled = rollCalendar({
    sel: '2026-12-21',
    dashToday: '2026-12-21',
    previousToday: null,
    now: new Date(2026, 11, 22, 11, 27, 0)
  });
  assert.equal(rolled.today, '2026-12-22');
  assert.equal(rolled.homeDate, 'TUESDAY, DECEMBER 22');
  assert.equal(rolled.sel, '2026-12-22');
  assert.equal(rolled.nutritionIsToday, true);
});

test('Nutrition stays on a browsed past day when the calendar has not rolled', () => {
  const sameDay = rollCalendar({
    sel: '2026-12-18',
    dashToday: '2026-12-22',
    previousToday: '2026-12-22',
    now: new Date(2026, 11, 22, 15, 0, 0)
  });
  assert.equal(sameDay.rolled, false);
  assert.equal(sameDay.sel, '2026-12-18');
  assert.equal(sameDay.today, '2026-12-22');
});
