import { Icon } from '../components/Icon';
import { useState } from 'react';
import type { DoseEntry, Regimen } from '../lib/types';
import { store, useLedger } from '../lib/store';
import { configured, useAccount } from '../lib/account';
import { adherenceDays, freqText, intervalDays, regimenStatus, type RegimenStatus } from '../lib/schedule';
import { tideOf, tideText } from '../lib/tide';
import { firstReminder, googleLink, icsFile, rrule, timesPerDay, type Reminder } from '../lib/calendar';
import { download } from '../lib/download';
import { drugAmount, isVolumeUnit, tinyDraw } from '../lib/doseMath';
import { checkRegimen } from '../lib/vial';
import { fmtDay, fmtNum } from '../lib/format';
import { glp1Overlap, usualMinutes } from '../lib/insights';
import { PEP } from '../data/peptides';
import { UNREGULATED_SOURCE } from '../data/options';
import { LegalChip, TierChip } from '../components/Chips';
import { Kinetic, Mast } from '../components/Mast';
import { useToast } from '../components/Toast';
import { NextShot } from '../components/NextShot';
import { TideChart } from '../components/Tidal';

export const regName = (r: Pick<Regimen, 'compoundId' | 'name'>) => PEP[r.compoundId]?.name ?? (r.name || 'Unnamed');

export type Actions = {
  addRegimen: () => void;
  editRegimen: (r: Regimen) => void;
  logDose: (r: Regimen) => void;
  /** Opens the dose form on a dose that is already logged. */
  editDose: (r: Regimen, d: DoseEntry) => void;
  checkin: () => void;
  /** Opens sign-in. */
  signIn: () => void;
};

export function Strip({ rid, doses }: { rid: string; doses: DoseEntry[] }) {
  const days = adherenceDays(rid, doses);
  const count = days.filter(d => d.on).length;
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="strip" role="img" aria-label={`Doses logged on ${count} of the last 28 days`}>
        {days.map((d, i) => (
          <i key={d.date.getTime()} className={`pop${d.on ? ' on' : ''}${d.today ? ' today' : ''}`} style={{ ['--i' as string]: i }} title={`${fmtDay(d.date)}${d.on ? ': dose logged' : ''}`} />
        ))}
      </div>
      <div className="strip-legend"><span>4 weeks ago</span><span>Today</span></div>
    </div>
  );
}

/** The label-mandated warning when two different GLP-1 medicines are tracked at the same time. */
export function Glp1Alert({ regimens }: { regimens: Regimen[] }) {
  const hits = glp1Overlap(regimens);
  if (!hits.length) return null;
  const names = [...new Set(hits.filter(r => r.compoundId !== 'cagrilintide').map(regName))];
  // Glemway is cagrilintide and semaglutide in one pen. Cagrilintide on its own isn't a GLP-1 medicine, so it's worded as an "if".
  const glemway = hits.some(r => r.compoundId === 'cagrilintide');
  return (
    <div className="alert caution" role="note">
      <b>{names.length > 1 ? `${names.join(' and ')} are ${names.length > 2 ? 'all' : 'both'} GLP-1 medicines.` : 'Glemway contains semaglutide, a GLP-1 medicine.'}</b>
      <span>{glemway && `If your cagrilintide is Glemway, it ${names.length > 1 ? 'contains semaglutide, another one' : `overlaps with ${names[0]}`}. `}The FDA labels for approved GLP-1 medicines don't recommend using one together with another GLP-1 medicine. If you're switching, pause the old one here. Ask your prescriber which one to continue.</span>
    </div>
  );
}

const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** Calendar reminders for one regimen: pick the time, then add it to Google Calendar or download an .ics. */
function Reminders({ r, doses }: { r: Regimen; doses: DoseEntry[] }) {
  const toast = useToast();
  const rule = rrule(r);
  const usual = usualMinutes(r.id, doses);
  const first = usual ?? 9 * 60;
  const [times, setTimes] = useState(() => (timesPerDay(r) === 2 ? [hhmm(first), hhmm(first + 12 * 60)] : [hhmm(first)]));
  if (!rule) {
    return (
      <div className="inset small" role="note">
        Calendar reminders need fixed days. Tap <b>Edit</b> and set <b>How often</b> to <b>Certain days</b> (for example Mon and Thu) to add them.
      </div>
    );
  }
  const due = regimenStatus(r, doses).due;
  const rem: Reminder = {
    title: `${regName(r)} · ${fmtNum(Number(r.dose), 3)} ${r.unit}`,
    url: `${window.location.origin}${window.location.pathname}#today`,
    rule,
    starts: times.map(t => firstReminder(r, due, t)),
    uid: r.id,
  };
  const label = (i: number) => (times.length > 1 ? (i === 0 ? 'First dose' : 'Second dose') : 'Remind me at');
  return (
    <div className="inset stack" style={{ gap: 10 }}>
      <div className="row-wrap">
        {times.map((t, i) => (
          <label key={i} className="field" style={{ minWidth: 140 }}><span>{label(i)}</span>
            <input type="time" id={`rem-${r.id}-${i}`} value={t} onChange={e => setTimes(times.map((x, j) => (j === i ? e.target.value : x)))} />
          </label>
        ))}
      </div>
      <div className="row-wrap">
        {times.map((_, i) => (
          <a key={i} className="btn sm" href={googleLink(rem, i)} target="_blank" rel="noopener">
            {times.length > 1 ? `Google Calendar (${i === 0 ? 'first' : 'second'})` : 'Google Calendar'}
          </a>
        ))}
        <button type="button" className="btn ghost sm" onClick={() => {
          download(`${regName(r).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-reminders.ics`, icsFile(rem), 'text/calendar');
          toast('Calendar file saved. Open it to add the reminders.');
        }}>Apple or other calendar</button>
      </div>
      <p className="xsmall muted">
        Starts {rem.starts[0].toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}, then {freqText(r).toLowerCase()}. Your calendar sends the reminder, with the peptide's name and dose. If you change the schedule here, add it again and delete the old one.
      </p>
    </div>
  );
}

function RegimenCard({ r, doses, actions, example, i = 0 }: { r: Regimen; doses: DoseEntry[]; actions?: Actions; example?: boolean; i?: number }) {
  const toast = useToast();
  const [remind, setRemind] = useState(false);
  const p = PEP[r.compoundId];
  const st: RegimenStatus = example ? { s: 'due', text: 'Due today' } : regimenStatus(r, doses);
  const { math, checks } = checkRegimen(r);
  const tiny = tinyDraw(math);
  // Scheduled regimens show their tide; as-needed ones keep the row of days.
  const every = intervalDays(r);
  const mine = doses.filter(d => d.rid === r.id).map(d => new Date(d.at).getTime());
  return (
    <article className={`tile regimen rise${r.paused ? ' paused' : ''}${example ? ' example' : ''}`} style={{ ['--i' as string]: i + 2 }} aria-hidden={example || undefined}>
      <div className="top">
        <span className="label">{freqText(r)} · {r.route}</span>
        <span className="due" data-s={st.s}>{st.text}</span>
      </div>
      <div className="stack" style={{ gap: 6 }}>
        <h3 className="name">{regName(r)} <span>{fmtNum(Number(r.dose), 3)} {r.unit}</span></h3>
        {math && (
          <p className="sub">
            {isVolumeUnit(r.unit)
              ? <>Each dose is about <b>{drugAmount(math.doseMg, p?.defaultUnit)}</b> ({fmtNum(Number(r.vialMg))} mg in {fmtNum(Number(r.diluentMl))} mL). Confirm with your pharmacist.</>
              : <>Draw <b>{fmtNum(math.units, 1)} units</b> on a U-100 syringe ({fmtNum(Number(r.vialMg))} mg vial + {fmtNum(Number(r.diluentMl))} mL). Confirm with your pharmacist.</>}
          </p>
        )}
      </div>
      {tiny && <div className="alert warn"><b>{tiny.title}</b><span>{tiny.body}</span></div>}
      {checks.length > 0 && (
        <div className="alert danger"><b>The dose and vial numbers don't add up.</b><span>{checks[0].title} Tap Edit to check them.</span></div>
      )}
      {!example && <NextShot r={r} doses={doses} />}
      {p && <div className="row-wrap"><TierChip t={p.tier} /><LegalChip k={p.legal} /></div>}
      {r.prescriber && <div className="sub">Prescribed by {r.prescriber}</div>}
      {r.source === UNREGULATED_SOURCE && (
        <div className="alert warn"><b>Unregulated source.</b><span>Products sold online as "research use only" aren't checked for identity, dose, sterility, or endotoxin. See Safety for testing data.</span></div>
      )}
      {every && !example && mine.length ? (
        <div className="stack" style={{ gap: 6 }}>
          <TideChart times={mine} every={every} days={28} label={`Last 4 weeks: ${mine.length} dose${mine.length === 1 ? '' : 's'} logged. The water is high after each dose and lies flat while one is overdue.`} />
          <div className="strip-legend"><span>4 weeks ago</span><span>{tideText(tideOf(r, st), st)}</span></div>
        </div>
      ) : <Strip rid={r.id} doses={example ? [] : doses} />}
      {remind && !example && <Reminders r={r} doses={doses} />}
      {!example && actions && (
        <div className="row-wrap">
          {!r.paused && <button className="btn sm" onClick={() => actions.logDose(r)}>Log dose</button>}
          <button className="btn ghost sm" onClick={() => actions.editRegimen(r)}>Edit</button>
          {!r.paused && r.freq !== 'prn' && <button className="btn quiet sm" aria-expanded={remind} onClick={() => setRemind(!remind)}>Reminders</button>}
          <button className="btn quiet sm" onClick={() => { store.saveRegimen({ ...r, paused: !r.paused }); toast(r.paused ? 'Resumed.' : 'Paused. Your history is kept.'); }}>
            {r.paused ? 'Resume' : 'Pause'}
          </button>
          {p && <a className="btn quiet sm" href={`#${p.id}`}>About {p.name}</a>}
        </div>
      )}
    </article>
  );
}

const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };

export function PeptidesView(actions: Actions) {
  const { regimens, doses } = useLedger();
  const signedIn = !!useAccount().user;
  const [introHidden, setIntroHidden] = useState(() => lsGet('pl-intro-hidden') === '1');
  const active = regimens.filter(r => !r.paused);
  const paused = regimens.filter(r => r.paused);
  const due = active.filter(r => ['due', 'late'].includes(regimenStatus(r, doses).s)).length;
  const example: Regimen = { id: 'example', compoundId: 'tirzepatide', name: '', dose: '2.5', unit: 'mg', freq: 'weekly', everyDays: '', route: 'Subcutaneous injection', prescriber: 'your clinician', source: '', start: '', vialMg: '', diluentMl: '', notes: '' };

  return (
    <section className="view">
      <Mast>
        <p className="when rise"><b>Peptides</b><span>{paused.length ? `${paused.length} paused` : 'What you take, and when'}</span></p>
        {regimens.length
          ? <Kinetic a={`${active.length} being tracked.`} b={due ? `${due} due today.` : 'Nothing due today.'} />
          : <Kinetic a="Nothing tracked yet." b="Add what you were prescribed." />}
        <div className="head-actions rise" style={{ ['--i' as string]: 3 }}>
          <button className="btn" onClick={actions.addRegimen}>
            <Icon name="add" size={20} />
            Add a peptide
          </button>
          <a className="btn ghost" href="#learn">Browse the library</a>
        </div>
      </Mast>

      <Glp1Alert regimens={regimens} />

      {!(introHidden && regimens.length) && (
        <section className="tile lemon rise" aria-label="About this log" style={{ ['--i' as string]: 2 }}>
          <div className="rowhead">
            <span className="badge" aria-hidden="true">
              <Icon name="notice" />
            </span>
            <span className="stack" style={{ gap: 2, flex: 1, minWidth: 0 }}>
              <span className="label">Before you start</span>
              <h2 className="lead">Four things to know</h2>
            </span>
            {regimens.length > 0 && <button className="btn quiet sm" onClick={() => { lsSet('pl-intro-hidden', '1'); setIntroHidden(true); }}>Hide</button>}
          </div>
          <ul className="notes">
            <li>This is a journal for doses and symptoms, built to share with your clinician. It never suggests a dose; enter the one you were prescribed.</li>
            <li>{signedIn
              ? 'Your log syncs to your account, so it follows you to any device you sign in on. Only you can see it. Use Export on Trends to keep a copy.'
              : configured
                ? "Signed out, everything you enter stays in this browser on this device. Sign in (top right) to sync it across your devices; each person in your home can have their own account. Use Export on Trends to keep a copy."
                : "Everything you enter stays in this browser on this device. There's no account and no server. Use Export on Trends to keep a copy."}</li>
            <li>Most peptides promoted online are unapproved, and products sold as "research use only" aren't tested for what's in the vial. Check the library before you log something new.</li>
            <li>If you feel seriously unwell, stop and get help. The daily check-in flags emergency symptoms.</li>
          </ul>
        </section>
      )}

      {regimens.length === 0 ? (
        <>
          <div className="empty">
            <h2 className="lead">Nothing tracked yet</h2>
            <p className="sub">Add a peptide or medication you've been prescribed. You'll get a due-date status, its tide over the last 4 weeks, and injection-site rotation.</p>
            <button className="btn" onClick={actions.addRegimen}>Add a peptide</button>
          </div>
          <RegimenCard r={example} doses={[]} example />
        </>
      ) : (
        <>
          {active.map((r, i) => <RegimenCard key={r.id} r={r} doses={doses} actions={actions} i={i} />)}
          {paused.length > 0 && (
            <details className="tile">
              <summary className="spread"><span className="label">Paused ({paused.length})</span><span className="chev" aria-hidden="true">›</span></summary>
              <div className="stack">{paused.map(r => <RegimenCard key={r.id} r={r} doses={doses} actions={actions} />)}</div>
            </details>
          )}
        </>
      )}
    </section>
  );
}
