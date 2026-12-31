import { useMemo, useState } from 'react';
import type { DoseEntry, Regimen } from '../lib/types';
import { store, useLedger } from '../lib/store';
import { freqText } from '../lib/schedule';
import { drugAmount, isVolumeUnit, tinyDraw } from '../lib/doseMath';
import { checkDose } from '../lib/vial';
import { DAY, SOON, fmtNum, fmtTime, newId, toLocalInput } from '../lib/format';
import { BELLY, bellyHour, lastUsedBySite, nextBellyHour, nextSite, siteLabel, sitePlan } from '../lib/sites';
import { INJECTABLE, ROUTES } from '../data/options';
import { PEP } from '../data/peptides';
import { BodyMap } from '../components/BodyMap';
import { BellyClock } from '../components/BellyClock';
import { Sheet } from '../components/Sheet';
import { Syringe } from '../components/Syringe';
import { UnitOptions } from '../components/UnitPicker';
import { useToast } from '../components/Toast';
import { useFieldError } from '../components/FieldError';
import { LeaveFoot, useLeaveGuard } from '../components/LeaveGuard';
import { regName } from '../views/PeptidesView';

const blank = (r: Regimen, site = '') => ({ amount: r.dose, unit: r.unit, at: toLocalInput(new Date()), route: r.route, site, notes: '' });
const ago = (t: Date) => {
  const d = Math.round((Date.now() - t.getTime()) / DAY);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
};

/** `onFix` opens the regimen's settings, for vial details that don't add up. With `edit`, the sheet changes that logged dose instead of adding one. */
export function DoseSheet({ r: initial, edit, onClose, onFix }: { r: Regimen; edit?: DoseEntry; onClose: () => void; onFix?: (r: Regimen) => void }) {
  const toast = useToast();
  const { fail, errFor, invalid } = useFieldError('d-err');
  const { doses, regimens } = useLedger();
  const active = regimens.filter(x => !x.paused);
  const [r, setR] = useState(initial);
  // This peptide's next spot in its own rotation starts out picked. `auto` stays true until the person taps a spot.
  const [first] = useState(() => nextSite(initial, doses));
  const [d, setD] = useState(() => (edit ? { amount: edit.amount, unit: edit.unit, at: toLocalInput(new Date(edit.at)), route: edit.route, site: edit.site, notes: edit.notes } : blank(initial, first?.site)));
  const [auto, setAuto] = useState(!edit && !!first);
  const last = useMemo(() => lastUsedBySite(doses), [doses]);
  // This regimen's belly-clock history, newest first.
  const bellyDoses = useMemo(() => doses.filter(x => x.rid === r.id && bellyHour(x.site)).slice(0, 3), [doses, r.id]);
  const recent = bellyDoses.map(x => bellyHour(x.site)!);
  const [view, setView] = useState<'clock' | 'body'>((edit ? bellyHour(edit.site) : first?.hour) ? 'clock' : 'body');
  const next = nextBellyHour(recent[0] ?? null, last);
  // Closing a changed form asks first (LeaveGuard). A suggested spot isn't a change until the person taps one, and
  // picking another peptide starts a new form.
  const form = JSON.stringify({ ...d, site: auto ? '' : d.site });
  const [base, setBase] = useState(form);
  const guard = useLeaveGuard(form === base ? '' : form, onClose);
  const { close } = guard;

  const set = (k: keyof typeof d) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setD({ ...d, [k]: e.target.value });
  /** Picks the suggested spot for `x` given this way, and the view it's shown in. */
  const suggest = (x: Regimen, route: string, prefer?: 'clock' | 'map') => {
    const s = nextSite({ ...x, route }, doses, prefer);
    setAuto(!!s);
    if (!prefer) setView(s?.hour ? 'clock' : 'body');
    return s?.site ?? '';
  };
  const setRoute = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const route = e.target.value;
    setD({ ...d, route, site: auto || !d.site ? suggest(r, route) : d.site });
  };
  const showView = (v: 'clock' | 'body') => {
    setView(v);
    if (auto) setD({ ...d, site: suggest(r, d.route, v === 'clock' ? 'clock' : 'map') });
  };
  const pickSite = (site: string) => { setAuto(false); setD({ ...d, site }); };
  const amt = Number(d.amount);
  const unitDiffers = d.unit !== r.unit;
  const amountDiffers = !unitDiffers && Number(r.dose) > 0 && amt > 0 && Math.abs(amt / Number(r.dose) - 1) > 0.01;
  const injectable = INJECTABLE.has(d.route);
  // Sites that fit how it's given (under the skin or into the muscle) and the drug's label.
  const plan = sitePlan(d.route, r.compoundId);
  const clock = view === 'clock' && !!plan?.belly;
  const siteFits = !d.site || !plan || plan.sites.includes(d.site) || (plan.belly && !!bellyHour(d.site));
  const { math, checks } = checkDose(r, d.amount, d.unit);
  const tiny = tinyDraw(math, d.amount, d.unit);
  // A logged dose can outlive the regimen it belonged to; then there is no prescribed dose to show.
  const tracked = !edit || regimens.some(x => x.id === r.id);
  const hour = bellyHour(d.site);

  const switchTo = (x: Regimen) => {
    const fresh = blank(x, suggest(x, x.route));
    setR(x);
    setD(fresh);
    setBase(JSON.stringify({ ...fresh, site: '' }));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const at = new Date(d.at || Date.now());
    if (!(amt > 0)) { fail('d-amount', 'Enter the amount you took.'); return; }
    if (isNaN(at.getTime())) { fail('d-at', 'Enter a valid date and time.'); return; }
    // A dose dated ahead would count as the latest one and hide the doses really due.
    if (at.getTime() > Date.now() + SOON) { fail('d-at', "That's in the future. Pick now or an earlier time."); return; }
    // Saving under the same id replaces the dose being edited.
    store.applyBatch({ doses: [{ id: edit?.id ?? newId(), rid: r.id, name: regName(r), at: at.toISOString(), amount: d.amount, unit: d.unit, route: d.route, site: injectable && siteFits ? d.site : '', notes: d.notes.trim() }] });
    toast(edit ? 'Dose updated.' : `Logged ${regName(r)} at ${fmtTime(at)}.`);
    onClose();
  };

  // Why the picked spot was suggested, for this peptide and this view.
  const why = auto && d.site ? nextSite({ ...r, route: d.route }, doses, clock ? 'clock' : 'map')?.why ?? '' : '';
  let siteNote = '';
  if (auto && why) {
    siteNote = `${why}. Tap another spot if you use a different one.`;
  } else if (hour) {
    const ri = recent.indexOf(hour);
    siteNote = hour === next ? `One hour clockwise from ${recent[0] ?? 12} o'clock.` : ri >= 0 ? `Used ${ago(new Date(bellyDoses[ri].at))}. Try ${next} o'clock, the next hour clockwise.` : 'Not used recently.';
  } else if (d.site) {
    const t = last[d.site];
    siteNote = t && Date.now() - t.getTime() < 3 * DAY ? 'Used in the last 3 days. Try a different spot to let it recover.' : t ? `Last used ${ago(t)}.` : 'Not used yet.';
  }

  return (
    <Sheet onClose={close} label={`${edit ? 'Edit' : 'Log'} ${regName(r)}`}>
      <form className="stack" style={{ gap: 14 }} onSubmit={submit} noValidate>
        <div className="sheet-head">
          <div className="stack" style={{ gap: 4 }}>
            <span className="eyebrow">{edit ? 'Edit this dose' : 'Log a dose'}</span>
            <h2 style={{ fontSize: '1.75rem' }}>{regName(r)}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={close} aria-label="Close">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>

        {active.length > 1 && !edit && (
          <div className="pick" role="group" aria-label="Peptide" style={{ margin: '0 -16px', padding: '0 16px 2px' }}>
            {active.map(x => <button key={x.id} type="button" className="fchip" aria-pressed={x.id === r.id} onClick={() => x.id !== r.id && switchTo(x)}>{regName(x)}</button>)}
          </div>
        )}

        {tracked && <section className="tile lilac" aria-label="Prescribed dose">
          <div className="spread"><span className="label">Prescribed</span><span className="sub">{freqText(r)}</span></div>
          <span className="mid">{fmtNum(Number(r.dose), 3)}<small> {r.unit}</small></span>
          {math && injectable && (
            <div className="stack" style={{ gap: 8 }}>
              {isVolumeUnit(d.unit)
                ? <p className="small">That's <b className="mono" style={{ color: 'var(--lilac-ink)' }}>{drugAmount(math.doseMg, PEP[r.compoundId]?.defaultUnit)}</b> ({fmtNum(math.vol, 2)} mL) from a vial with {fmtNum(Number(r.vialMg))} mg in {fmtNum(Number(r.diluentMl))} mL.</p>
                : <p className="small">Draw to <b className="mono" style={{ color: 'var(--lilac-ink)' }}>{fmtNum(math.units, 1)} units</b> ({fmtNum(math.vol, 2)} mL) on a U-100 syringe. {fmtNum(Number(r.vialMg))} mg vial + {fmtNum(Number(r.diluentMl))} mL water.</p>}
              <div className="syringe-wrap"><Syringe units={math.units} cap={math.units > 50 ? 100 : 50} /></div>
              <a className="small" href="#calculator">How this is calculated</a>
            </div>
          )}
          {tiny && injectable && <div className="alert warn"><b>{tiny.title}</b><span>{tiny.body}</span></div>}
          {checks.length > 0 && injectable && (
            <div className="alert danger" role="alert">
              <b>These numbers don't add up, so there's no draw to show.</b>
              {checks.map(c => <span key={c.title}>{c.title} {c.body}</span>)}
              {onFix && <div style={{ marginTop: 6 }}><button type="button" className="btn sm" onClick={() => guard.ask(() => onFix(r))}>Fix {regName(r)}'s details</button></div>}
            </div>
          )}
        </section>}

        <section className="tile" aria-label="What you took">
          <div className="grid-3">
            <label className="field"><span>Amount</span><input type="number" id="d-amount" {...invalid('d-amount')} step="any" min="0" inputMode="decimal" value={d.amount} onChange={set('amount')} /></label>
            <label className="field"><span>Unit</span><select id="d-unit" value={d.unit} onChange={set('unit')}><UnitOptions compoundId={r.compoundId} /></select></label>
          </div>
          {errFor('d-amount')}
          {(amountDiffers || unitDiffers) && (
            <p className="alert warn" role="status">
              {unitDiffers
                ? `The unit differs from your saved regimen (${r.unit}). Double-check mcg vs mg.`
                : `This differs from your saved dose (${fmtNum(Number(r.dose), 3)} ${r.unit}). Only change a dose on your prescriber's advice.`}
            </p>
          )}
          <div className="grid-2">
            <div className="stack" style={{ gap: 6 }}>
              <label className="field"><span>When</span><input type="datetime-local" id="d-at" {...invalid('d-at')} value={d.at} max={toLocalInput(new Date())} onChange={set('at')} /></label>
              {errFor('d-at')}
            </div>
            <label className="field"><span>How it was taken</span><select id="d-route" value={d.route} onChange={setRoute}>{ROUTES.map(x => <option key={x}>{x}</option>)}</select></label>
          </div>
        </section>

        {injectable && plan && (
          <section className="tile sky" aria-labelledby="site-h">
            <h3 id="site-h" className="eyebrow" style={{ color: 'var(--sky-ink)' }}>Injection site</h3>
            {plan.belly && (
              <div className="seg" role="group" aria-label="Site view">
                <button type="button" aria-pressed={clock} onClick={() => showView('clock')}>Belly clock</button>
                <button type="button" aria-pressed={!clock} onClick={() => showView('body')}>Body map</button>
              </div>
            )}
            {clock ? (
              <>
                <BellyClock key={r.id} selected={hour} next={next} recent={recent} onSelect={h => pickSite(hour === h ? '' : `belly-${h}`)} />
                <p className="small" style={{ color: 'var(--ink-2)' }}>Looking down at your belly, 12 is toward your chest. Move one hour clockwise each injection and stay about 2 in (5 cm) from your navel, or use the spacing your nurse gave you.</p>
                <div className="site-legend" style={{ justifyContent: 'flex-start' }}>
                  <span><i style={{ background: 'var(--sky-ink)' }} />Selected</span>
                  <span><i style={{ boxShadow: 'inset 0 0 0 2px var(--sky-ink)', background: 'var(--surface)' }} />Next clockwise</span>
                  <span><i style={{ background: 'color-mix(in srgb, var(--peach-bar) 36%, var(--surface))' }} />Used recently</span>
                </div>
                {bellyDoses.length > 0 && (
                  <div className="recent"><span className="xsmall" style={{ background: 'none', padding: 0, color: 'var(--ink-2)' }}>Recent</span>
                    {bellyDoses.map(x => <span key={x.id}>{bellyHour(x.site)} o'clock · {ago(new Date(x.at))}</span>)}
                  </div>
                )}
              </>
            ) : (
              <BodyMap selected={hour ? '' : d.site} onSelect={pickSite} last={last} plan={plan} route={d.route}
                suggested={nextSite({ ...r, route: d.route }, doses, 'map')?.site} />
            )}
            <div style={{ borderTop: '1px solid color-mix(in srgb, var(--sky-ink) 15%, transparent)', paddingTop: 12 }}>
              <p className="spread" style={{ fontWeight: 600, fontSize: '1.125rem', justifyContent: 'flex-start', gap: 8 }}>
                {d.site && siteFits ? siteLabel(d.site, d.route) : clock ? `Suggested: ${BELLY.find(b => b.h === next)!.label}` : 'Tap where you injected'}
                {auto && d.site && siteFits && <span className="chip" style={{ background: 'var(--surface)', color: 'var(--sky-ink)' }}>Next in rotation</span>}
              </p>
              <p className="small" style={{ color: siteNote.startsWith('Used') ? 'var(--peach-ink)' : 'var(--ink-2)' }}>{d.site && siteFits ? siteNote : clock ? (recent[0] ? `One hour clockwise from ${recent[0]} o'clock. Tap the spot you used.` : 'Start anywhere, then move one hour clockwise each time.') : 'Optional, but it powers site rotation.'}</p>
            </div>
          </section>
        )}

        <label className="field tile" style={{ gap: 8 }}><span>Notes <small>(optional)</small></span><input type="text" id="d-notes" maxLength={200} placeholder="e.g. new vial, mild sting" value={d.notes} onChange={set('notes')} /></label>
        <LeaveFoot guard={guard}>
          <button type="button" className="btn ghost" onClick={close}>Cancel</button>
          <button type="submit" className="btn">{edit ? 'Save changes' : 'Save dose'}</button>
        </LeaveFoot>
      </form>
    </Sheet>
  );
}
