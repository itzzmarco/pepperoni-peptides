import { useState } from 'react';
import type { Checkin } from '../lib/types';
import { store, useLedger } from '../lib/store';
import { SOON, newId, toLocalInput } from '../lib/format';
import { EFFECTS, RED_FLAGS, SCALES } from '../data/options';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { useFieldError } from '../components/FieldError';
import { LeaveFoot, useLeaveGuard } from '../components/LeaveGuard';

const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter(x => x !== v) : [...list, v]);

export function CheckinSheet({ onClose, onBackfill }: { onClose: () => void; onBackfill?: () => void }) {
  const toast = useToast();
  const { fail, errFor, invalid } = useFieldError('c-err');
  const { checkins } = useLedger();
  const [vals, setVals] = useState<Partial<Record<(typeof SCALES)[number][0], number>>>({});
  const [effects, setEffects] = useState<string[]>([]);
  const [flags, setFlags] = useState<string[]>([]);
  const [weight, setWeight] = useState('');
  const [wUnit, setWUnit] = useState(() => checkins.find(c => c.weightUnit)?.weightUnit ?? 'lb');
  const [notes, setNotes] = useState('');
  const [when, setWhen] = useState(() => toLocalInput(new Date()));
  // Entered values are not thrown away by a stray dismiss: a changed check-in asks first (LeaveGuard).
  const guard = useLeaveGuard(JSON.stringify([vals, effects, flags, weight, wUnit, notes, when]), onClose);
  const { close } = guard;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const at = when ? new Date(when) : new Date();
    if (isNaN(at.getTime())) { fail('c-at', 'Enter a valid date and time.'); return; }
    if (at.getTime() > Date.now() + SOON) { fail('c-at', "That's in the future. Pick today or an earlier day."); return; }
    const entry: Checkin = { id: newId(), at: at.toISOString(), effects, flags, notes: notes.trim(), ...vals };
    if (weight.trim() && !(Number(weight) > 0)) { fail('c-weight', 'Enter a weight above 0, or leave it blank.'); return; }
    if (Number(weight) > 0) { entry.weight = Number(weight); entry.weightUnit = wUnit; }
    store.addCheckin(entry);
    toast(flags.length ? 'Saved. Please get medical help now.' : 'Check-in saved.');
    onClose();
  };

  return (
    <Sheet onClose={close} label="Daily check-in">
      <form className="stack gap-4" onSubmit={submit} noValidate>
        <div className="sheet-head">
          <div>
            <h2>Daily check-in</h2>
            <p className="small muted mt-1">1 is poor, 5 is great. Skip anything you like.</p>
            {onBackfill && <p className="small mt-2">Catching up from paper? <button type="button" className="linkish" onClick={() => guard.ask(onBackfill)}>Fill in past days</button></p>}
          </div>
          <button type="button" className="icon-btn" onClick={close} aria-label="Close"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
        </div>
        {/* The form comes in tiles, like the dose and regimen sheets: how you feel, when and weight, side effects, emergencies, notes. */}
        <section className="tile" aria-label="How you feel">
          {SCALES.map(([k, l]) => (
            <div className="field" key={k}>
              <span>{l}</span>
              <div className="scale" role="group" aria-label={l}>
                {[1, 2, 3, 4, 5].map(n => (
                  <button type="button" key={n} aria-pressed={vals[k] === n} onClick={() => setVals({ ...vals, [k]: vals[k] === n ? undefined : n })}>{n}</button>
                ))}
              </div>
            </div>
          ))}
        </section>
        <section className="tile" aria-label="When and weight">
          <label className="field"><span>When</span><input type="datetime-local" id="c-at" {...invalid('c-at')} value={when} max={toLocalInput(new Date())} onChange={e => setWhen(e.target.value)} /></label>
          {errFor('c-at')}
          <div className="grid-2">
            <label className="field"><span>Weight <small>(optional)</small></span><input type="number" id="c-weight" {...invalid('c-weight')} step="any" min="0" inputMode="decimal" value={weight} onChange={e => setWeight(e.target.value)} /></label>
            <label className="field"><span>Unit</span><select id="c-wunit" value={wUnit} onChange={e => setWUnit(e.target.value)}><option>lb</option><option>kg</option></select></label>
          </div>
          {errFor('c-weight')}
        </section>
        <div className="tile">
          <fieldset className="field">
            <legend>Side effects today</legend>
            <div className="checks peachy">
              {EFFECTS.map(x => <label key={x}><input type="checkbox" checked={effects.includes(x)} onChange={() => setEffects(toggle(effects, x))} />{x}</label>)}
            </div>
          </fieldset>
        </div>
        <div className="tile">
          <fieldset className="field">
            <legend className="tone-danger">Emergency symptoms</legend>
            <div className="checks red">
              {RED_FLAGS.map(x => <label key={x}><input type="checkbox" checked={flags.includes(x)} onChange={() => setFlags(toggle(flags, x))} />{x}</label>)}
            </div>
          </fieldset>
          {flags.length > 0 && (
            <div className="alert danger" role="alert">
              <b>These symptoms need medical care now.</b>
              <span>Call 911 or go to the nearest emergency room. Don't wait to finish this form. For a possible overdose or poisoning, call Poison Control at 1-800-222-1222. If you're having thoughts of harming yourself, call or text 988.</span>
            </div>
          )}
        </div>
        <label className="field tile gap-2"><span>Notes <small>(optional)</small></span><textarea id="c-notes" maxLength={500} value={notes} onChange={e => setNotes(e.target.value)} /></label>
        <LeaveFoot guard={guard}>
          <button type="button" className="btn ghost" onClick={close}>Cancel</button>
          <button type="submit" className="btn">Save check-in</button>
        </LeaveFoot>
      </form>
    </Sheet>
  );
}
