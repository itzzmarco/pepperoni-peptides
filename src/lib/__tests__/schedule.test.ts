import { describe, expect, it } from 'vitest';
import type { DoseEntry, Regimen } from '../types';
import { adherenceDays, freqText, intervalDays, leftToday, regimenStatus, timesToday, upcoming } from '../schedule';
import { fmtDay } from '../format';

const reg = (over: Partial<Regimen> = {}): Regimen => ({
  id: 'r1', compoundId: 'tirzepatide', name: '', dose: '2.5', unit: 'mg', freq: 'weekly', everyDays: '',
  route: 'Subcutaneous injection', prescriber: '', source: '', start: '2026-10-01', vialMg: '', diluentMl: '', notes: '', ...over,
});
const dose = (at: Date, rid = 'r1'): DoseEntry => ({ id: at.toISOString(), rid, name: 'x', at: at.toISOString(), amount: '2.5', unit: 'mg', route: '', site: '', notes: '' });
const at = (y: number, m: number, d: number, h = 9) => new Date(y, m - 1, d, h);
const NOW = at(2026, 10, 26, 12);

describe('frequency helpers', () => {
  it('describes and measures each schedule', () => {
    expect(freqText(reg())).toBe('Once a week');
    expect(freqText(reg({ freq: 'custom', everyDays: '10' }))).toBe('Every 10 days');
    expect(intervalDays(reg())).toBe(7);
    expect(intervalDays(reg({ freq: 'bid' }))).toBe(0.5);
    expect(intervalDays(reg({ freq: 'custom', everyDays: '0' }))).toBeNull();
    expect(intervalDays(reg({ freq: 'prn' }))).toBeNull();
  });
});

describe('regimenStatus', () => {
  it('reports paused, as-needed and never-logged regimens', () => {
    expect(regimenStatus(reg({ paused: true }), [], NOW).s).toBe('paused');
    expect(regimenStatus(reg({ freq: 'prn' }), [], NOW)).toMatchObject({ s: 'prn', text: 'As needed' });
    expect(regimenStatus(reg(), [], NOW)).toMatchObject({ s: 'due', text: 'Not logged yet' });
  });

  it('uses the most recent dose of this regimen only', () => {
    const doses = [dose(at(2026, 10, 12)), dose(at(2026, 10, 24)), dose(at(2026, 10, 25), 'other')];
    const s = regimenStatus(reg(), doses, NOW);
    expect(s.s).toBe('ok');
    expect(s.last?.getDate()).toBe(24);
    expect(s.due?.getDate()).toBe(31);
  });

  it('says tomorrow, today and late correctly for weekly doses', () => {
    expect(regimenStatus(reg(), [dose(at(2026, 10, 20))], NOW).text).toBe('Next: tomorrow');
    expect(regimenStatus(reg(), [dose(at(2026, 10, 19))], NOW)).toMatchObject({ s: 'due', text: 'Due today' });
    expect(regimenStatus(reg(), [dose(at(2026, 10, 18))], NOW)).toMatchObject({ s: 'late', text: 'Due 1 day ago' });
    expect(regimenStatus(reg(), [dose(at(2026, 10, 15))], NOW)).toMatchObject({ s: 'late', text: 'Due 4 days ago' });
  });

  it('handles twice-daily schedules by the hour', () => {
    expect(regimenStatus(reg({ freq: 'bid' }), [dose(at(2026, 10, 26, 8))], NOW).s).toBe('ok');
    expect(regimenStatus(reg({ freq: 'bid' }), [dose(at(2026, 10, 25, 20))], NOW).s).toBe('due');
  });
});

describe('adherenceDays', () => {
  it('returns n days ending today, marking logged days', () => {
    const days = adherenceDays('r1', [dose(at(2026, 10, 26)), dose(at(2026, 10, 19)), dose(at(2026, 10, 20), 'other')], 28, NOW);
    expect(days).toHaveLength(28);
    expect(days[27]).toMatchObject({ today: true, on: true });
    expect(days[20].on).toBe(true);
    expect(days[21].on).toBe(false);
    expect(days.filter(d => d.on)).toHaveLength(2);
    expect(days[0].date.getDate()).toBe(29);
  });
});

describe('set weekdays', () => {
  // NOW is Mon Oct 26, 2026, noon. Mon/Wed/Fri.
  const mwf = reg({ freq: 'days', weekdays: [5, 1, 3, 3, 9] });

  it('describes the days in week order and ignores bad values', () => {
    expect(freqText(mwf)).toBe('Mon, Wed, Fri');
    expect(freqText(reg({ freq: 'days', weekdays: [1, 2, 3, 4, 5] }))).toBe('Mon to Fri');
    expect(freqText(reg({ freq: 'days', weekdays: [0, 1, 2, 3, 4, 5, 6] }))).toBe('Every day');
    expect(intervalDays(mwf)).toBeCloseTo(7 / 3);
    expect(intervalDays(reg({ freq: 'days', weekdays: [] }))).toBeNull();
  });

  it('is due today on a scheduled day not yet dosed', () => {
    expect(regimenStatus(mwf, [dose(at(2026, 10, 23))], NOW)).toMatchObject({ s: 'due', text: 'Due today' });
  });

  it('moves to the next scheduled day once today is done', () => {
    const s = regimenStatus(mwf, [dose(at(2026, 10, 26, 8))], NOW);
    expect(s).toMatchObject({ s: 'ok' });
    expect(s.due?.getDate()).toBe(28);
    expect(s.due?.getHours()).toBe(8);
  });

  it("follows the calendar: a late dose doesn't move the next one", () => {
    // Monday's dose taken Tuesday: next is still Wednesday.
    const tue = at(2026, 10, 27, 12);
    const s = regimenStatus(mwf, [dose(at(2026, 10, 27, 9))], tue);
    expect(s.text).toBe('Next: tomorrow');
    expect(s.due?.getDate()).toBe(28);
  });

  it('shows a missed scheduled day as late until the next one comes', () => {
    const tue = at(2026, 10, 27, 12);
    expect(regimenStatus(mwf, [dose(at(2026, 10, 23))], tue)).toMatchObject({ s: 'late', text: 'Due 1 day ago' });
    const sun = at(2026, 11, 1, 12);
    expect(regimenStatus(mwf, [dose(at(2026, 10, 28))], sun)).toMatchObject({ s: 'late', text: 'Due 2 days ago' });
    // Monday arrives: the missed Friday drops, today is due.
    expect(regimenStatus(mwf, [dose(at(2026, 10, 28))], at(2026, 11, 2, 12))).toMatchObject({ s: 'due', text: 'Due today' });
  });

  it('asks for days when none are set', () => {
    expect(regimenStatus(reg({ freq: 'days', weekdays: [] }), [], NOW)).toMatchObject({ s: 'prn', text: 'Choose the days' });
  });
});

describe('leftToday', () => {
  const left = (regimens: Regimen[], doses: DoseEntry[], now = NOW) => leftToday(upcoming(regimens, doses, now), now);
  it('keeps the evening dose of a twice-daily regimen after the morning one is logged', () => {
    const bid = reg({ freq: 'bid' });
    expect(left([bid], [dose(at(2026, 10, 26, 8))])).toBe(1);
    expect(left([bid], [dose(at(2026, 10, 26, 20)), dose(at(2026, 10, 26, 8))], at(2026, 10, 26, 21))).toBe(0);
    // Morning dose not logged yet: both of today's doses are left.
    expect(left([bid], [dose(at(2026, 10, 25, 20))], at(2026, 10, 26, 9))).toBe(2);
  });
  it('gives the clock time of each dose still to come today', () => {
    const bid = reg({ freq: 'bid' });
    const times = (doses: DoseEntry[], now: Date) => timesToday(bid, regimenStatus(bid, doses, now), now).map(d => d.getHours());
    expect(times([dose(at(2026, 10, 26, 8))], NOW)).toEqual([20]);
    expect(times([dose(at(2026, 10, 25, 20))], at(2026, 10, 26, 9))).toEqual([8, 21]);
    expect(times([dose(at(2026, 10, 23, 8))], at(2026, 10, 26, 13))).toEqual([13]);
  });
  it('counts a due or overdue daily or weekly dose once and nothing once it is logged', () => {
    expect(left([reg({ freq: 'daily' })], [dose(at(2026, 10, 25, 9))])).toBe(1);
    expect(left([reg({ freq: 'daily' })], [dose(at(2026, 10, 26, 9))])).toBe(0);
    expect(left([reg()], [dose(at(2026, 10, 12))])).toBe(1);
    expect(left([reg({ freq: 'prn' }), reg({ id: 'p', paused: true })], [])).toBe(0);
  });
});

describe('start date', () => {
  it('is not due before the day it starts', () => {
    const s = regimenStatus(reg({ start: '2026-10-30' }), [], NOW);
    expect(s).toMatchObject({ s: 'ok', text: `Starts ${fmtDay(at(2026, 10, 30))}` });
    expect(s.due?.getDate()).toBe(30);
    expect(regimenStatus(reg({ start: '2026-10-27' }), [], NOW).text).toBe('Starts tomorrow');
    expect(regimenStatus(reg({ freq: 'bid', start: '2026-10-27' }), [], NOW).s).toBe('ok');
    expect(regimenStatus(reg({ start: '2026-10-26' }), [], NOW)).toMatchObject({ s: 'due', text: 'Not logged yet' });
    expect(regimenStatus(reg({ start: '' }), [], NOW).s).toBe('due');
    expect(regimenStatus(reg({ start: 'soon' }), [], NOW).s).toBe('due');
  });

  it('starts set weekdays on the first chosen day from the start date', () => {
    const s = regimenStatus(reg({ freq: 'days', weekdays: [1, 3, 5], start: '2026-10-31' }), [], NOW);
    expect(s.s).toBe('ok');
    expect([s.due?.getMonth(), s.due?.getDate()]).toEqual([10, 2]);
  });

  it('counts a restart from its new start date, not from the last dose before the break', () => {
    for (const r of [reg({ start: '2026-10-30' }), reg({ freq: 'days', weekdays: [5], start: '2026-10-30' })]) {
      const old = [dose(at(2026, 9, 1))];
      expect(regimenStatus(r, old, NOW).text).toBe(`Starts ${fmtDay(at(2026, 10, 30))}`);
      expect(regimenStatus(r, old, at(2026, 10, 30, 12)).text).toBe('Due today');
      expect(regimenStatus(r, old, at(2026, 11, 1, 12)).text).toBe('Due 2 days ago');
    }
  });

  it('keeps saying "Next" for set weekdays already under way when they were added here', () => {
    // Added on Tuesday (so it "starts" then) with Monday's dose filled in from paper.
    const r = reg({ freq: 'days', weekdays: [1, 3, 5], start: '2026-10-27' });
    expect(regimenStatus(r, [dose(at(2026, 10, 26))], at(2026, 10, 27, 12)).text).toBe('Next: tomorrow');
    expect(regimenStatus(r, [], at(2026, 10, 27, 12)).text).toBe('Starts tomorrow');
  });

  it('shows the year when the start is in another one', () => {
    expect(regimenStatus(reg({ start: '2062-10-30' }), [], NOW).text).toContain('2062');
  });

  it('never brings a dose forward', () => {
    expect(regimenStatus(reg({ start: '2026-10-30' }), [dose(at(2026, 10, 26))], NOW).due?.getDate()).toBe(2);
  });
});

it('ignores a dose dated in the future, so a wrong year cannot hide what is due', () => {
  const doses = [dose(at(2027, 10, 19)), dose(at(2026, 10, 19))];
  expect(regimenStatus(reg(), doses, NOW)).toMatchObject({ s: 'due', text: 'Due today' });
  expect(regimenStatus(reg({ freq: 'days', weekdays: [1] }), doses, NOW)).toMatchObject({ s: 'due', text: 'Due today' });
  // A few minutes ahead is a clock that runs slow, not a wrong date.
  const ahead = (min: number) => dose(new Date(NOW.getTime() + min * 6e4));
  expect(regimenStatus(reg(), [ahead(4)], NOW).s).toBe('ok');
  expect(regimenStatus(reg(), [ahead(6), dose(at(2026, 10, 19))], NOW).s).toBe('due');
});

describe('calendar days', () => {
  /** Logs a dose each day one is due, at 8 pm, for `days` days, and returns the days it landed on. */
  const follow = (freq: string, start: Date, days: number) => {
    const doses: DoseEntry[] = [], on: number[] = [];
    for (let i = 0; i < days; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, 20);
      const st = regimenStatus(reg({ freq, start: '' }), doses, d);
      if (st.s === 'ok') continue;
      doses.push(dose(d));
      on.push(d.getDay());
    }
    return on;
  };
  it('keeps twice and 3 times a week on the same days', () => {
    expect(follow('2w', at(2026, 10, 5), 28)).toEqual([1, 4, 1, 4, 1, 4, 1, 4]);
    expect(follow('3w', at(2026, 10, 5), 28)).toEqual([1, 3, 5, 1, 3, 5, 1, 3, 5, 1, 3, 5]);
  });
  it('never fits an extra dose into 7 days after a late one', () => {
    // Mon, then Thursday's taken on Friday: the next is Monday, not Sunday.
    const doses = [dose(at(2026, 10, 19)), dose(at(2026, 10, 23))];
    expect(regimenStatus(reg({ freq: '2w' }), doses, at(2026, 10, 24)).due?.getDate()).toBe(26);
  });
  it('keeps the clock time when the clocks change', () => {
    // US clocks go back on Nov 1, 2026: seven times 24 hours after 12:15 am Friday is still Thursday.
    const due = regimenStatus(reg(), [dose(new Date(2026, 9, 30, 0, 15))], at(2026, 10, 31)).due!;
    expect([due.getMonth(), due.getDate(), due.getHours(), due.getMinutes()]).toEqual([10, 6, 0, 15]);
  });
});
