import { describe, expect, it } from 'vitest';
import { calcAlerts, checkDraw, doseMath, drugAmount, isVolumeUnit, mgInUnits, SYRINGE_UNITS, tinyDraw, toMg, vialChecks } from '../doseMath';
import { checkDose, vialHints } from '../vial';

describe('toMg', () => {
  it('converts mcg and mg, and refuses units it cannot convert', () => {
    expect(toMg(250, 'mcg')).toBe(0.25);
    expect(toMg(2.5, 'mg')).toBe(2.5);
    expect(toMg(1, 'IU')).toBeNull();
    expect(toMg(1, 'mL')).toBeNull();
  });
});

describe('doseMath', () => {
  it('matches the worked example: 10 mg in 2 mL, 500 mcg dose', () => {
    const m = doseMath(500, 'mcg', 10, 2)!;
    expect(m.conc).toBe(5);
    expect(m.vol).toBeCloseTo(0.1);
    expect(m.units).toBeCloseTo(10);
    expect(m.mcgPerUnit).toBe(50);
    expect(m.perVial).toBeCloseTo(20);
    expect(m.doseMg).toBe(0.5);
  });

  it('matches the FDA-derived examples in the research notes', () => {
    expect(doseMath(250, 'mcg', 5, 2)!.units).toBeCloseTo(10);
    expect(doseMath(250, 'mcg', 10, 2)!.units).toBeCloseTo(5);
    expect(doseMath(1, 'mg', 10, 1)!.mcgPerUnit).toBe(100);
  });

  it('accepts form strings', () => {
    expect(doseMath('2.5', 'mg', '5', '1')!.units).toBeCloseTo(50);
  });

  it('returns null for missing, zero, negative or unconvertible input', () => {
    expect(doseMath('', 'mg', 10, 2)).toBeNull();
    expect(doseMath(1, 'mg', 0, 2)).toBeNull();
    expect(doseMath(1, 'mg', 10, -1)).toBeNull();
    expect(doseMath(1, 'IU', 10, 2)).toBeNull();
    expect(doseMath('abc', 'mg', 10, 2)).toBeNull();
  });
});

describe('mgInUnits', () => {
  it('turns drawn units back into a dose', () => {
    expect(mgInUnits(10, 5)).toBeCloseTo(0.5);
    // The classic 10x error: 50 units drawn instead of 5
    expect(mgInUnits(50, 5) / mgInUnits(5, 5)).toBeCloseTo(10);
  });
});

describe('checkDraw', () => {
  const m = doseMath(500, 'mcg', 10, 2)!; // 10 units
  it('only calls a draw a match when it is one', () => {
    expect(checkDraw(10, m)).toMatchObject({ tone: 'good' });
    expect(checkDraw(10.05, m)).toMatchObject({ tone: 'good' });
    expect(checkDraw(9.2, m)).toMatchObject({ tone: 'warn', text: expect.stringContaining('8% less') });
    expect(checkDraw(10.9, m)).toMatchObject({ tone: 'warn', text: expect.stringContaining('9% more') });
    expect(checkDraw(20, m)).toMatchObject({ tone: 'caution', text: expect.stringContaining('2× your prescribed dose. Stop') });
    expect(checkDraw(1, m).tone).toBe('caution');
  });
});

it('cautions about a draw under 2 units wherever one is shown', () => {
  expect(tinyDraw(doseMath(10, 'mcg', 10, 2))?.title).toMatch(/Under 2 units/);
  expect(tinyDraw(doseMath(500, 'mcg', 10, 2))).toBeNull();
  expect(tinyDraw(null)).toBeNull();
  // A dose given in syringe units is the draw, vial details or not.
  expect(tinyDraw(null, '1', 'units (syringe)')?.title).toMatch(/Under 2 units/);
  expect(tinyDraw(null, '5', 'units (syringe)')).toBeNull();
  expect(tinyDraw(null, '1', 'mg')).toBeNull();
  expect(tinyDraw(null, '', 'units (syringe)')).toBeNull();
});

describe('calcAlerts', () => {
  const tones = (dose: number, unit: string, vial: number, ml: number, syr: number) =>
    calcAlerts(doseMath(dose, unit, vial, ml)!, vial, ml, syr).map(a => a.tone);

  it('is silent for a clean whole-unit draw', () => {
    expect(tones(500, 'mcg', 10, 2, 50)).toEqual([]);
  });

  it('flags a dose bigger than the vial (likely mcg/mg mix-up)', () => {
    const a = calcAlerts(doseMath(20, 'mg', 10, 2)!, 10, 2, 100);
    expect(a[0].tone).toBe('danger');
    expect(a[0].title).toMatch(/larger than the whole vial/);
  });

  it('flags a draw that will not fit the syringe', () => {
    expect(tones(2, 'mg', 10, 2, 30)).toContain('danger');
  });

  it('warns when the draw is under 2 units', () => {
    expect(tones(50, 'mcg', 10, 1, 30)).toContain('warn');
  });

  it('warns on very concentrated solutions', () => {
    expect(calcAlerts(doseMath(5, 'mg', 50, 1)!, 50, 1, 30).some(a => /concentrated/.test(a.title))).toBe(true);
  });

  it('explains rounding to the nearest unit', () => {
    // 240 mcg from 10 mg in 2 mL is 4.8 units
    const a = calcAlerts(doseMath(240, 'mcg', 10, 2)!, 10, 2, 30);
    const info = a.find(x => x.tone === 'info')!;
    expect(info.title).toBe('Rounds to 5 units on the syringe.');
    expect(info.body).toMatch(/4\.2%/);
    expect(tones(300, 'mcg', 10, 3, 30)).toEqual([]);
  });
});

describe('doses measured as liquid', () => {
  it('turns syringe units into the drug amount', () => {
    // 20 mg in 2 mL is 10 mg/mL; 50 units is 0.5 mL, which holds 5 mg
    const m = doseMath(50, 'units (syringe)', 20, 2)!;
    expect(m.vol).toBeCloseTo(0.5);
    expect(m.doseMg).toBeCloseTo(5);
    expect(m.units).toBeCloseTo(50);
    expect(m.perVial).toBeCloseTo(4);
    expect(doseMath(0.5, 'mL', 20, 2)!.doseMg).toBeCloseTo(5);
    expect(doseMath(2, 'capsule', 20, 2)).toBeNull();
  });

  it('writes the amount in mcg for compounds dosed in mcg', () => {
    expect(drugAmount(0.25, 'mcg')).toBe('250 mcg');
    expect(drugAmount(2.5)).toBe('2.5 mg');
    expect(isVolumeUnit('units (syringe)') && isVolumeUnit('mL') && !isVolumeUnit('mg')).toBe(true);
  });
});

describe('vialChecks', () => {
  const r = (dose: string, unit: string, vialMg: string, diluentMl: string) => ({ dose, unit, vialMg, diluentMl });

  it('passes plausible vials', () => {
    expect(vialChecks(r('50', SYRINGE_UNITS, '30', '3'))).toEqual([]);
    expect(vialChecks(r('250', 'mcg', '5', '2'))).toEqual([]);
    expect(vialChecks(r('5', 'mg', '30', '3'))).toEqual([]);
  });

  it('catches the tirzepatide mix-up: 50 "mg" from a 30 mg vial with "300 mL" of water', () => {
    const c = vialChecks(r('50', 'mg', '30', '300'));
    expect(c.map(x => x.title)).toEqual(['300 mL is more liquid than a vial holds.', 'One dose would be more than the whole vial (30 mg).']);
    expect(c[0].fix?.set).toEqual({ diluentMl: '3' });
    expect(c[1].fix?.set).toEqual({ unit: SYRINGE_UNITS });
    // With both fixes, 50 units of a 10 mg/mL vial is 5 mg.
    expect(vialChecks(r('50', SYRINGE_UNITS, '30', '3'))).toEqual([]);
    expect(doseMath('50', SYRINGE_UNITS, '30', '3')!.doseMg).toBeCloseTo(5);
  });

  it('flags a draw bigger than the syringe', () => {
    const c = vialChecks(r('2', 'mg', '10', '10'));
    expect(c).toHaveLength(1);
    expect(c[0].title).toBe("That's 200 units, more than a 1 mL syringe holds.");
    expect(c[0].fix?.set.unit).toBe(SYRINGE_UNITS);
  });

  it('only offers syringe units when the number could be a draw and the compound is drawn that way', () => {
    expect(vialChecks(r('500', 'mg', '10', '2'))[0].fix).toBeUndefined();
    expect(vialChecks(r('50', 'mg', '10', '2'), { unitsUsual: false })[0].fix).toBeUndefined();
  });

  it('gives no one-tap fix when the liquid is far off either way', () => {
    const c = vialChecks(r('', 'mg', '', '20'));
    expect(c[0].fix).toBeUndefined();
  });

  it('allows larger vials for products sold by the mL', () => {
    expect(vialHints('l-carnitine').liquidLimit).toBe(30);
    expect(vialHints('tirzepatide')).toEqual({ liquidLimit: 10, unitsUsual: true });
    expect(vialHints('ghk-cu').unitsUsual).toBe(false);
    expect(vialHints(undefined).unitsUsual).toBe(true);
  });

  it('hides the math while something is off', () => {
    const bad = checkDose({ compoundId: 'tirzepatide', vialMg: '30', diluentMl: '300' }, '50', 'mg');
    expect(bad.math).toBeNull();
    expect(bad.checks).toHaveLength(2);
    const good = checkDose({ compoundId: 'tirzepatide', vialMg: '30', diluentMl: '3' }, '50', SYRINGE_UNITS);
    expect(good.checks).toEqual([]);
    expect(good.math!.doseMg).toBeCloseTo(5);
    expect(checkDose({ compoundId: 'tirzepatide', vialMg: '', diluentMl: '' }, '50', 'mg')).toEqual({ math: null, checks: [] });
  });
});
