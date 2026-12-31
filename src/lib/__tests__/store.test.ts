import { describe, expect, it } from 'vitest';
import { LedgerStore, STORAGE_KEY, merge, normalize } from '../store';
import { MemoryKV, check, dose, reg } from './helpers';

describe('normalize', () => {
  it('rejects things that are not a ledger', () => {
    expect(normalize(null)).toBeNull();
    expect(normalize('hello')).toBeNull();
    expect(normalize({ foo: 1 })).toBeNull();
  });

  it('drops malformed items, fills missing arrays, and sorts newest first', () => {
    const l = normalize({
      regimens: [reg('a'), { name: 'no id' }],
      doses: [dose('1', '2026-10-01T09:00:00Z'), dose('2', '2026-10-20T09:00:00Z'), { id: 'x' }],
      checkins: [{ id: 'c', at: '2026-10-02T09:00:00Z', notes: '' }],
    })!;
    expect(l.regimens.map(r => r.id)).toEqual(['a']);
    expect(l.doses.map(d => d.id)).toEqual(['2', '1']);
    expect(l.checkins[0]).toMatchObject({ effects: [], flags: [] });
  });

  it('drops doses and check-ins whose date cannot be read, and keeps the rest', () => {
    const l = normalize({
      regimens: [reg('a')],
      doses: [dose('1', '2026-10-01T09:00:00Z'), dose('2', 'not a date'), dose('3', ''), dose('4', '2026-10-20T09:00')],
      checkins: [check('c1', 'yesterday'), check('c2', '2026-10-02T09:00:00Z'), { id: 'c3', at: 1760000000000 }],
    })!;
    expect(l.regimens.map(r => r.id)).toEqual(['a']);
    expect(l.doses.map(d => d.id)).toEqual(['4', '1']);
    expect(l.checkins.map(c => c.id)).toEqual(['c2']);
    for (const e of [...l.doses, ...l.checkins]) expect(Number.isNaN(new Date(e.at).getTime())).toBe(false);
  });
});

describe('normalize with damaged fields', () => {
  it('turns wrong types into ones every screen can show', () => {
    const l = normalize(JSON.parse(`{
      "regimens": [{ "id": "a", "dose": 2.5, "name": null, "vialMg": 10, "weekdays": "Mon", "paused": "no" }, null, 7],
      "doses": [{ "id": "1", "at": "2026-10-01T09:00:00Z", "rid": "a", "amount": 5, "site": null, "notes": { "x": 1 } }],
      "checkins": [
        { "id": "c", "at": "2026-10-02T09:00:00Z", "effects": "Nausea", "flags": {}, "weight": "180.5", "overall": "4", "sleep": "great", "notes": 5 },
        { "id": "d", "at": "2026-10-03T09:00:00Z", "effects": ["Nausea", null, 3], "flags": null, "weight": -4, "weightUnit": 7 }
      ]
    }`))!;
    expect(l.regimens).toHaveLength(1);
    expect(l.regimens[0]).toMatchObject({ id: 'a', dose: '2.5', name: '', vialMg: '10', diluentMl: '', freq: '' });
    expect(l.regimens[0].weekdays).toBeUndefined();
    expect(l.regimens[0].paused).toBe(false);
    expect(l.doses[0]).toMatchObject({ rid: 'a', amount: '5', site: '', notes: '', name: '' });
    const [d, c] = l.checkins;
    expect(c).toMatchObject({ effects: [], flags: [], weight: 180.5, overall: 4, notes: '5' });
    expect(c.sleep).toBeUndefined();
    expect(d).toMatchObject({ effects: ['Nausea'], flags: [] });
    expect(d.weight).toBeUndefined();
    expect(d.weightUnit).toBeUndefined();
  });

  it('leaves a sound log exactly as it was', () => {
    const l = { version: 1, regimens: [{ ...reg('a'), weekdays: [1, 4], paused: true, createdAt: '2026-10-01' }], doses: [dose('1', '2026-10-01T09:00:00Z')], checkins: [{ ...check('c', '2026-10-02T09:00:00Z'), weight: 180, weightUnit: 'lb', overall: 4 }] };
    expect(normalize(JSON.parse(JSON.stringify(l)))).toStrictEqual(l);
  });

  it('reads a list that is not a list as empty', () => {
    expect(normalize({ regimens: [reg('a')], doses: 'none', checkins: { a: 1 } })).toMatchObject({ doses: [], checkins: [] });
  });
});

describe('merge', () => {
  it('adds only new ids and counts them', () => {
    const base = normalize({ regimens: [reg('a')], doses: [dose('1', '2026-10-01T00:00:00Z')], checkins: [] })!;
    const inc = normalize({ regimens: [reg('a'), reg('b')], doses: [dose('1', '2026-10-01T00:00:00Z'), dose('2', '2026-10-05T00:00:00Z')], checkins: [check('c', '2026-10-03T00:00:00Z')] })!;
    const { ledger, added } = merge(base, inc);
    expect(added).toBe(3);
    expect(ledger.regimens.map(r => r.id)).toEqual(['a', 'b']);
    expect(ledger.doses.map(d => d.id)).toEqual(['2', '1']);
  });
});

describe('LedgerStore', () => {
  it('starts empty, saves to storage, and notifies subscribers', () => {
    const kv = new MemoryKV();
    const s = new LedgerStore(kv);
    let calls = 0;
    s.subscribe(() => calls++);
    s.saveRegimen(reg('a'));
    s.addDose(dose('1', '2026-10-01T00:00:00Z'));
    s.addCheckin(check('c', '2026-10-02T00:00:00Z'));
    expect(calls).toBe(3);
    expect(JSON.parse(kv.getItem(STORAGE_KEY)!).regimens).toHaveLength(1);
    expect(new LedgerStore(kv).get().doses).toHaveLength(1);
  });

  it('updates a regimen in place and keeps doses when a regimen is deleted', () => {
    const s = new LedgerStore(new MemoryKV());
    s.saveRegimen(reg('a'));
    s.saveRegimen({ ...reg('a'), dose: '2' });
    s.addDose(dose('1', '2026-10-01T00:00:00Z'));
    expect(s.get().regimens).toHaveLength(1);
    expect(s.get().regimens[0].dose).toBe('2');
    s.deleteRegimen('a');
    expect(s.get().regimens).toHaveLength(0);
    expect(s.get().doses).toHaveLength(1);
    s.deleteDose('1');
    expect(s.get().doses).toHaveLength(0);
  });

  it('survives corrupt storage', () => {
    const kv = new MemoryKV();
    kv.data.set(STORAGE_KEY, '{not json');
    expect(new LedgerStore(kv).get().regimens).toEqual([]);
  });

  it('keeps working in memory and reports when the browser will not save', () => {
    const kv = new MemoryKV();
    kv.fail = true;
    const s = new LedgerStore(kv);
    s.saveRegimen(reg('a'));
    expect(s.persistent).toBe(false);
    expect(s.get().regimens).toHaveLength(1);
    expect(new LedgerStore(null).get().regimens).toEqual([]);
  });

  it('adds to what another tab saved, even when this tab never heard about it', () => {
    const kv = new MemoryKV();
    const a = new LedgerStore(kv), b = new LedgerStore(kv);
    a.saveRegimen(reg('a'));
    a.addDose(dose('1', '2026-10-01T00:00:00Z'));
    b.addDose(dose('2', '2026-10-02T00:00:00Z'));
    expect(new LedgerStore(kv).get()).toMatchObject({ regimens: [{ id: 'a' }], doses: [{ id: '2' }, { id: '1' }] });
    const erased: string[] = [];
    a.onLocalChange = k => erased.push(...k);
    a.clearAll();
    expect(erased).toEqual(['regimen:a', 'dose:2', 'dose:1']);
  });

  it('keeps an entry it couldn’t save when another tab saves', () => {
    const kv = new MemoryKV();
    const a = new LedgerStore(kv), b = new LedgerStore(kv);
    kv.fail = true;
    a.addDose(dose('2', '2026-10-02T00:00:00Z'));
    kv.fail = false;
    b.addDose(dose('3', '2026-10-03T00:00:00Z'));
    a.reload(); // the browser's storage event
    expect(a.get().doses.map(d => d.id)).toEqual(['3', '2']);
    a.addDose(dose('4', '2026-10-04T00:00:00Z'));
    expect(new LedgerStore(kv).get().doses.map(d => d.id)).toEqual(['4', '3', '2']);
    // A delete that couldn't be saved isn't undone by the next change.
    kv.fail = true;
    a.deleteDose('2');
    kv.fail = false;
    a.addDose(dose('5', '2026-10-05T00:00:00Z'));
    expect(new LedgerStore(kv).get().doses.map(d => d.id)).toEqual(['5', '4', '3']);
  });

  it('imports backups, rejecting invalid files', () => {
    const s = new LedgerStore(new MemoryKV());
    s.saveRegimen(reg('a'));
    expect(s.importBackup({ nope: true })).toBeNull();
    expect(s.importBackup(JSON.parse(JSON.stringify({ version: 1, regimens: [reg('a'), reg('b')], doses: [], checkins: [] })))).toBe(1);
    s.clearAll();
    expect(s.get()).toEqual({ version: 1, regimens: [], doses: [], checkins: [] });
  });
});
