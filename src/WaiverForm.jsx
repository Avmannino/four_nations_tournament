import { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, CircleCheck, Lock } from 'lucide-react';

// Where families register and pay. The button to it unlocks once the signed waiver is saved.
// If this is empty, the button stays locked even after the waiver is saved.
const REGISTER_URL = 'https://tms.ezfacility.com/OnlineRegistrations/Register.aspx?CompanyID=8390&GroupID=4190540';
// The Google Apps Script web app that saves signed waivers to Drive. See google-apps-script/waiver-storage.gs.
const SAVE_URL = 'https://script.google.com/macros/s/AKfycbxtWVZprDwBA6BKs2NwpL5VJ3mBCmcp6CooRlTugyULvDItV4fxtaygjwZPHTeo1yJu/exec';
const CONTACT_EMAIL = 'futurestarsyouthgames@gmail.com';

const FULL_NAME = '\\s*\\S+\\s+\\S.*'; // A first and last name: at least two words.
const PHONE = '(\\D*\\d){10,}\\D*'; // At least 10 digits, however they are spaced.
const NAME_AND_PHONE = `(?=.*\\p{L})${PHONE}`;
const matches = (pattern, value) => new RegExp(`^${pattern}$`, 'u').test(value);
const isEmail = (value) => /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(value.trim());

// How each field is named in the message under the submit button, in the order they appear on the form.
const FIELD_NAMES = {
  player: 'Player’s full name',
  guardian: 'Parent or legal guardian’s full name',
  email: 'Parent or legal guardian’s email',
  phone: 'Phone',
  address: 'Address',
  emergency: 'Emergency Contact Name & Phone',
  agreed: 'Confirmation checkbox',
  signature: 'Electronic signature',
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

function SignaturePad({ strokes, onChange, ...padProps }) {
  const pad = useRef(null);
  const drawing = useRef(false);

  // Stops phones from scrolling the page with the finger, which also cuts the stroke off. CSS touch-action alone
  // isn't reliable on iPhones, and React's own touch handlers can't block scrolling, so these are added directly.
  useEffect(() => {
    const element = pad.current;
    const blockScroll = (e) => { if (e.cancelable) e.preventDefault(); };
    element.addEventListener('touchstart', blockScroll, { passive: false });
    element.addEventListener('touchmove', blockScroll, { passive: false });
    return () => {
      element.removeEventListener('touchstart', blockScroll);
      element.removeEventListener('touchmove', blockScroll);
    };
  }, []);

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
    <div ref={pad} className="signature-canvas" role="img" onPointerDown={start} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop} {...padProps}>
      <svg viewBox={`0 0 ${PAD.width} ${PAD.height}`} fill="none" stroke={INK.color} strokeWidth={INK.width} strokeLinecap="round" strokeLinejoin="round">
        {strokes.map((points, i) => <path key={i} d={strokePath(points)} />)}
      </svg>
    </div>
  );
}

const newReference = () => `w-${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;

// Signing form at the bottom of the waiver page. Submitting saves the signed waiver to Google Drive
// (google-apps-script/waiver-storage.gs), and the registration button unlocks only once it has saved.
export default function WaiverForm() {
  const [playerName, setPlayerName] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [strokes, setStrokes] = useState([]);
  const [typed, setTyped] = useState(false); // Sign with the typed name, for anyone who can't draw.
  const [status, setStatus] = useState('editing'); // editing | saving | error | saved
  const [flagged, setFlagged] = useState([]); // Fields that were missing or incorrect when Submit was last pressed.
  const [emailed, setEmailed] = useState(false);
  const lastAttempt = useRef({});
  const id = useId();

  const signed = typed || inkLength(strokes) >= MIN_INK;
  // What is wrong with each field, or '' if it is fine. Keep these at least as strict as readEntry in waiver-storage.gs.
  const check = (value, valid, fix) => (valid ? '' : value.trim() ? fix : 'left blank');
  let emergencyFix = 'enter a name and a phone number with area code';
  if (matches(PHONE, emergencyContact)) emergencyFix = 'add the contact’s name';
  else if (/\p{L}/u.test(emergencyContact)) emergencyFix = 'add a phone number with area code';
  const problems = {
    player: check(playerName, matches(FULL_NAME, playerName), 'enter a first and last name'),
    guardian: check(guardianName, matches(FULL_NAME, guardianName), 'enter a first and last name'),
    email: check(email, isEmail(email), 'enter an email address like name@example.com'),
    phone: check(phone, matches(PHONE, phone), 'enter at least 10 digits, including the area code'),
    address: check(address, address.trim() !== '', ''),
    emergency: check(emergencyContact, matches(NAME_AND_PHONE, emergencyContact), emergencyFix),
    agreed: agreed ? '' : 'check the box',
    signature: signed ? '' : strokes.length > 0 ? 'too short, please sign again' : 'left blank',
  };
  const toFix = flagged.filter((field) => problems[field]); // Each one clears as soon as it is fixed.
  const invalid = (field) => toFix.includes(field) || undefined;
  const saving = status === 'saving';
  const saved = status === 'saved';

  const submit = async (e) => {
    e.preventDefault();
    if (!SAVE_URL || saving) return;
    const found = Object.keys(problems).filter((field) => problems[field]);
    setFlagged(found);
    if (found.length > 0) {
      setStatus('editing');
      return;
    }
    setStatus('saving');
    try {
      const waiver = { playerName, guardianName, email, phone, address, emergencyContact, agreed, typed, signature: typed ? '' : signatureImage(strokes) };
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
          <p className="waiver-saved"><CircleCheck size={22} />Signed waiver saved for {playerName.trim()}.</p>
          <p className="waiver-note">{emailed ? `We emailed a copy to ${email.trim()}. ` : ''}Continue below to complete registration.</p>
        </div>
      ) : (
        <form className="waiver-panel" onSubmit={submit} noValidate>
          <fieldset disabled={saving}>
            <label className="waiver-label" htmlFor={`${id}-player`}>Player’s full name *</label>
            <input id={`${id}-player`} className="waiver-input" aria-invalid={invalid('player')} type="text" value={playerName} onChange={(e) => setPlayerName(e.target.value)} placeholder="First and last name" pattern={FULL_NAME} title="Enter a first and last name" autoComplete="off" maxLength={120} required />

            <label className="waiver-label" htmlFor={`${id}-guardian`}>Parent or legal guardian’s full name *</label>
            <input id={`${id}-guardian`} className="waiver-input" aria-invalid={invalid('guardian')} type="text" value={guardianName} onChange={(e) => setGuardianName(e.target.value)} placeholder="Type your full legal name" pattern={FULL_NAME} title="Enter your full legal name" autoComplete="off" maxLength={120} required />

            <label className="waiver-label" htmlFor={`${id}-email`}>Parent or legal guardian’s email *</label>
            <input id={`${id}-email`} className="waiver-input" aria-invalid={invalid('email')} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="We’ll send your signed copy here" autoComplete="email" maxLength={200} required />

            <label className="waiver-label" htmlFor={`${id}-phone`}>Phone *</label>
            <input id={`${id}-phone`} className="waiver-input" aria-invalid={invalid('phone')} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Include the area code" pattern={PHONE} title="Enter a phone number with area code" autoComplete="tel" maxLength={40} required />

            <label className="waiver-label" htmlFor={`${id}-address`}>Address *</label>
            <input id={`${id}-address`} className="waiver-input" aria-invalid={invalid('address')} type="text" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street, city, state and ZIP" maxLength={200} required />

            <label className="waiver-label" htmlFor={`${id}-emergency`}>Emergency Contact Name &amp; Phone *</label>
            <input id={`${id}-emergency`} className="waiver-input" aria-invalid={invalid('emergency')} type="text" value={emergencyContact} onChange={(e) => setEmergencyContact(e.target.value)} placeholder="Name and phone number with area code" pattern={NAME_AND_PHONE} title="Enter a name and a phone number with area code" autoComplete="off" maxLength={200} required />

            {/* Keep this wording the same as CONFIRMATION in google-apps-script/waiver-storage.gs, which prints it on the PDF. */}
            <label className="waiver-check">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} aria-invalid={invalid('agreed')} required />
              <span>I confirm that I am the player’s parent or legal guardian and have read, understood and agree to the tournament waiver and terms and conditions. *</span>
            </label>

            <p className="waiver-label" id={`${id}-signature`}>Parent or legal guardian’s electronic signature *</p>
            <div className={invalid('signature') ? 'signature-pad signature-pad--invalid' : 'signature-pad'}>
              {typed ? (
                <span className="signature-typed">{guardianName}</span>
              ) : (
                <>
                  <SignaturePad strokes={strokes} onChange={setStrokes} aria-labelledby={`${id}-signature`} aria-describedby={`${id}-note`} />
                  {strokes.length === 0 && <span className="signature-hint">Sign with your finger or mouse</span>}
                </>
              )}
            </div>
            <div className="signature-actions">
              <button type="button" onClick={() => setTyped((v) => !v)}>{typed ? 'Draw my signature instead' : 'Use my typed name instead'}</button>
              {!typed && strokes.length > 0 && <button type="button" onClick={() => setStrokes([])}>Clear</button>}
            </div>
            <p className="waiver-note" id={`${id}-note`}>By signing above, you agree to sign electronically.</p>

            <button type="submit" className="submit-button" disabled={!SAVE_URL}>
              {saving ? 'Saving your waiver…' : SAVE_URL ? 'Submit signed waiver' : 'Online signing opens soon'}
            </button>
          </fieldset>
          {toFix.length > 0 && (
            <div className="waiver-error" role="alert">
              <p>Please fix the highlighted fields, then submit again:</p>
              <ul>{toFix.map((field) => <li key={field}><strong>{FIELD_NAMES[field]}:</strong> {problems[field]}</li>)}</ul>
            </div>
          )}
          {status === 'error' && (
            <p className="waiver-error" role="alert">We couldn’t confirm that your waiver was saved. Please try again. If it keeps happening, email <a href={`mailto:${CONTACT_EMAIL}`} target="_top">{CONTACT_EMAIL}</a>.</p>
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
