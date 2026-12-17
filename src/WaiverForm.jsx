import { Fragment, useId, useRef, useState } from 'react';
import { ArrowUpRight, CircleCheck, Lock } from 'lucide-react';

// Where families register and pay. The button to it unlocks once the signed waiver is saved.
// If this is empty, the button stays locked even after the waiver is saved.
const REGISTER_URL = 'https://tms.ezfacility.com/OnlineRegistrations/Register.aspx?CompanyID=8390&GroupID=4190540';
// The Google Apps Script web app that saves signed waivers to Drive. See google-apps-script/waiver-storage.gs.
const SAVE_URL = 'https://script.google.com/macros/s/AKfycbxtWVZprDwBA6BKs2NwpL5VJ3mBCmcp6CooRlTugyULvDItV4fxtaygjwZPHTeo1yJu/exec';
const CONTACT_EMAIL = 'futurestarsyouthgames@gmail.com';

// Patterns the browser checks each box against. google-apps-script/waiver-storage.gs checks the same things.
const FULL_NAME = '\\s*\\S+\\s+\\S.*'; // At least two words.
const EMAIL = '[^\\s@]+@[^\\s@]+\\.[^\\s@]+';
const PHONE = '(\\D*\\d){10,}\\D*'; // At least 10 digits, however they are spaced.
const NAME_AND_PHONE = `(?=.*\\p{L})${PHONE}`;

// Today's date in the tournament's time zone, which is also how the signed PDF is dated.
const today = () => new Date().toLocaleDateString('en-US', { timeZone: 'America/New_York' });
// Limits for a minor's date of birth: the agreement covers minors under 18.
const yearsAgo = (years) => {
  const date = new Date();
  date.setFullYear(date.getFullYear() - years);
  return date.toISOString().slice(0, 10);
};

// Signature pad. A signature is a list of strokes, each a list of [x, y] points in PAD units,
// drawn as SVG so it scales with the page when the screen size changes.
const PAD = { width: 500, height: 150 };
const MIN_INK = 80; // Shortest total line, in PAD units, that counts as a signature rather than a stray tap.
const INK = { color: '#102442', width: 3 };
// The tiny line at the end makes a single tap, like the dot on an i, show up.
const strokePath = (points) => `M${points[0]}${points.slice(1).map((point) => `L${point}`).join('')}l.1 0`;
const inkLength = (strokes) => strokes.reduce((total, points) => (
  total + points.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - points[i][0], y - points[i][1]), 0)
), 0);

// The drawn signature as a PNG data URL, for the saved PDF.
function signatureImage(strokes) {
  const canvas = document.createElement('canvas');
  canvas.width = PAD.width * 2;
  canvas.height = PAD.height * 2;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(2, 2);
  Object.assign(ctx, { strokeStyle: INK.color, lineWidth: INK.width, lineCap: 'round', lineJoin: 'round' });
  strokes.forEach((points) => ctx.stroke(new Path2D(strokePath(points))));
  return canvas.toDataURL('image/png');
}

function SignaturePad({ strokes, onChange, ...svgProps }) {
  const drawing = useRef(false);

  const pointAt = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - box.left) / box.width) * PAD.width, ((e.clientY - box.top) / box.height) * PAD.height];
  };
  const start = (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    const point = pointAt(e);
    onChange((prev) => [...prev, [point]]);
  };
  const move = (e) => {
    if (!e.isPrimary || !drawing.current) return;
    const point = pointAt(e);
    onChange((prev) => [...prev.slice(0, -1), [...(prev.at(-1) ?? []), point]]);
  };
  const stop = (e) => { if (e.isPrimary) drawing.current = false; };

  return (
    <svg className="signature-canvas" viewBox={`0 0 ${PAD.width} ${PAD.height}`} role="img" fill="none" stroke={INK.color} strokeWidth={INK.width} strokeLinecap="round" strokeLinejoin="round" onPointerDown={start} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop} {...svgProps}>
      {strokes.map((points, i) => <path key={i} d={strokePath(points)} />)}
    </svg>
  );
}

// One labelled box. `full` makes it span the whole row.
function Field({ label, full = false, ...input }) {
  const id = useId();
  return (
    <div className={full ? 'waiver-field--full' : undefined}>
      <label className="waiver-label" htmlFor={id}>{label}</label>
      <input id={id} className="waiver-input" type="text" {...input} />
    </div>
  );
}

const newReference = () => `w-${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;

// The signature page of the waiver, with the same labels in the same order as the organizers' document.
// Submitting saves the signed waiver to Google Drive (google-apps-script/waiver-storage.gs, which prints
// these labels on the PDF), and the registration button unlocks only once it has saved.
export default function WaiverForm() {
  const [form, setForm] = useState({
    name: '', email: '', phone: '', address: '', asAdult: false, asGuardian: false, emergencyContact: '',
    minors: Array(3).fill({ name: '', dob: '' }),
  });
  const [strokes, setStrokes] = useState([]);
  const [typed, setTyped] = useState(false); // Sign with the typed name, for anyone who can't draw.
  const [status, setStatus] = useState('editing'); // editing | unsigned | saving | error | saved
  const [emailed, setEmailed] = useState(false);
  const lastAttempt = useRef({});
  const signatureBox = useRef(null);
  const id = useId();

  const set = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));
  const setMinor = (index, key, value) => setForm((prev) => ({
    ...prev, minors: prev.minors.map((minor, i) => (i === index ? { ...minor, [key]: value } : minor)),
  }));
  const textBox = (key) => ({ value: form[key], onChange: (e) => set(key, e.target.value) });

  const signed = typed || inkLength(strokes) >= MIN_INK;
  const saving = status === 'saving';
  const saved = status === 'saved';
  const minors = form.minors.filter((minor) => minor.name.trim());
  const covers = [form.asAdult && form.name, ...minors.map((minor) => minor.name)].filter(Boolean).map((name) => name.trim()).join(', ');

  let signingAsProblem = '';
  if (!form.asGuardian && form.minors.some((minor) => minor.name || minor.dob)) signingAsProblem = 'Check this box to sign for the minor player(s) listed below.';
  else if (!form.asAdult && !form.asGuardian) signingAsProblem = 'Choose who you are signing as.';

  // The browser checks every box before this runs, so only the signature is left to check here.
  const submit = async (e) => {
    e.preventDefault();
    if (!SAVE_URL || saving) return;
    if (!signed) {
      setStatus('unsigned');
      signatureBox.current.scrollIntoView({ block: 'center' });
      return;
    }
    setStatus('saving');
    try {
      const waiver = { ...form, minors, typed, signature: typed ? '' : signatureImage(strokes) };
      // Retrying the same details reuses the reference, so a waiver that did save isn't saved twice.
      const details = JSON.stringify(waiver);
      if (lastAttempt.current.details !== details) lastAttempt.current = { details, reference: newReference() };
      // Sent as plain text because Apps Script can't answer the browser check that a JSON content type triggers.
      const response = await fetch(SAVE_URL, { method: 'POST', body: JSON.stringify({ ...waiver, reference: lastAttempt.current.reference }) });
      const result = await response.json();
      if (!result.ok) throw new Error('Waiver was not saved');
      setEmailed(result.emailed);
      setStatus('saved');
    } catch {
      setStatus('error');
    }
  };

  return (
    <>
      {saved ? (
        <div className="waiver-panel" role="status">
          <p className="waiver-saved"><CircleCheck size={22} />Signed waiver saved for {covers}.</p>
          <p className="waiver-note">{emailed ? `We emailed a copy to ${form.email.trim()}. ` : ''}Continue below to complete registration.</p>
        </div>
      ) : (
        <form className="waiver-panel" onSubmit={submit}>
          <fieldset disabled={saving}>
            <div className="waiver-fields">
              <Field full label="Name of Parent/Guardian or Adult Participant:" {...textBox('name')} pattern={FULL_NAME} title="Enter a first and last name" autoComplete="name" maxLength={120} required />

              <div ref={signatureBox}>
                <p className="waiver-label" id={`${id}-signature`}>Signature:</p>
                <div className="signature-pad">
                  {typed ? (
                    <span className="signature-typed">{form.name}</span>
                  ) : (
                    <>
                      <SignaturePad strokes={strokes} onChange={setStrokes} aria-labelledby={`${id}-signature`} />
                      {strokes.length === 0 && <span className="signature-hint">Sign with your finger or mouse</span>}
                    </>
                  )}
                </div>
                <div className="signature-actions">
                  <button type="button" onClick={() => setTyped((v) => !v)}>{typed ? 'Draw my signature instead' : 'Use my typed name instead'}</button>
                  {!typed && strokes.length > 0 && <button type="button" onClick={() => setStrokes([])}>Clear</button>}
                </div>
                {status === 'unsigned' && !signed && <p className="waiver-error" role="alert">Please add your signature here.</p>}
              </div>
              <Field label="Date:" value={today()} readOnly />

              <Field label="Email:" type="email" {...textBox('email')} placeholder="We’ll send your signed copy here" pattern={EMAIL} title="Enter an email address like name@example.com" autoComplete="email" maxLength={200} required />
              <Field label="Phone:" type="tel" {...textBox('phone')} pattern={PHONE} title="Enter a phone number with area code" autoComplete="tel" maxLength={40} required />

              <Field full label="Address:" {...textBox('address')} placeholder="Street, city, state and ZIP" pattern=".*\S.*" title="Enter your address" maxLength={200} required />

              <div className="waiver-field--full signing-as" role="group" aria-labelledby={`${id}-signing-as`}>
                <p className="waiver-label" id={`${id}-signing-as`}>Signing as:</p>
                <label className="waiver-check">
                  <input type="checkbox" checked={form.asAdult} onChange={(e) => set('asAdult', e.target.checked)} />
                  <span>Adult participant (18+)</span>
                </label>
                <label className="waiver-check">
                  <input ref={(box) => { box?.setCustomValidity(signingAsProblem); }} type="checkbox" checked={form.asGuardian} onChange={(e) => set('asGuardian', e.target.checked)} />
                  <span>Parent/legal guardian of the minor player(s) below</span>
                </label>
              </div>

              {form.minors.map((minor, i) => {
                // A guardian signs for at least one minor, and every minor needs both a name and a date of birth.
                const required = Boolean(minor.name || minor.dob) || (i === 0 && form.asGuardian);
                return (
                  <Fragment key={i}>
                    <Field label={`Minor ${i + 1} Name:`} value={minor.name} onChange={(e) => setMinor(i, 'name', e.target.value)} placeholder={i > 0 ? 'Leave blank if not needed' : undefined} pattern={FULL_NAME} title="Enter a first and last name" autoComplete="off" maxLength={120} required={required} />
                    <Field label="Date of Birth:" aria-label={`Minor ${i + 1} Date of Birth`} type="date" value={minor.dob} onChange={(e) => setMinor(i, 'dob', e.target.value)} min={yearsAgo(18)} max={yearsAgo(0)} required={required} />
                  </Fragment>
                );
              })}

              <Field full label="Emergency Contact Name & Phone:" {...textBox('emergencyContact')} pattern={NAME_AND_PHONE} title="Enter a name and a phone number with area code" autoComplete="off" maxLength={200} required />
            </div>

            <button type="submit" className="submit-button" disabled={!SAVE_URL}>
              {saving ? 'Saving your waiver…' : SAVE_URL ? 'Submit signed waiver' : 'Online signing opens soon'}
            </button>
          </fieldset>
          {status === 'error' && (
            <p className="waiver-error" role="alert">We couldn’t confirm that your waiver was saved. Please try again. If it keeps happening, email <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.</p>
          )}
        </form>
      )}

      {saved && REGISTER_URL ? (
        <a className="register-button" href={REGISTER_URL} target="_blank" rel="noopener noreferrer">Continue to registration <ArrowUpRight size={18} /></a>
      ) : (
        <button type="button" className="register-button" disabled>
          <Lock size={16} />{saved ? 'Registration link coming soon' : 'Continue to registration'}
        </button>
      )}
    </>
  );
}
