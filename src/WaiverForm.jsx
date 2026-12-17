import { useId, useRef, useState } from 'react';
import { ArrowUpRight, Lock } from 'lucide-react';

// TODO: paste the EZFacility registration link here once organizers provide it.
// Until then, the button stays locked even when the form is complete.
const REGISTER_URL = '';

// A first and last name: at least two words.
const FULL_NAME = '\\s*\\S+\\s+\\S.*';
const isFullName = (value) => new RegExp(`^${FULL_NAME}$`).test(value);

// Signature pad. A signature is a list of strokes, each a list of [x, y] points in PAD units,
// drawn as SVG so it scales with the page when the screen size changes.
const PAD = { width: 500, height: 150 };
const MIN_INK = 80; // Shortest total line, in PAD units, that counts as a signature rather than a stray tap.
const strokePath = (points) => `M${points[0]}${points.map((point) => `L${point}`).join('')}`;
const inkLength = (strokes) => strokes.reduce((total, points) => (
  total + points.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - points[i][0], y - points[i][1]), 0)
), 0);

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
    <svg className="signature-canvas" viewBox={`0 0 ${PAD.width} ${PAD.height}`} role="img" onPointerDown={start} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop} {...svgProps}>
      {strokes.map((points, i) => <path key={i} d={strokePath(points)} />)}
    </svg>
  );
}

// Signing form at the bottom of the waiver page. The registration button stays locked until every field is complete.
// Nothing entered here is saved or sent anywhere.
export default function WaiverForm() {
  const [playerName, setPlayerName] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [guardianName, setGuardianName] = useState('');
  const [strokes, setStrokes] = useState([]);
  const [typed, setTyped] = useState(false); // Sign with the typed name, for anyone who can't draw.
  const id = useId();

  const signed = typed || inkLength(strokes) >= MIN_INK;
  const complete = isFullName(playerName) && agreed && isFullName(guardianName) && signed;

  return (
    <>
      <div className="waiver-panel">
        <label className="waiver-label" htmlFor={`${id}-player`}>Player’s full name *</label>
        <input id={`${id}-player`} className="waiver-input" type="text" value={playerName} onChange={(e) => setPlayerName(e.target.value)} placeholder="First and last name" pattern={FULL_NAME} title="Enter a first and last name" autoComplete="off" maxLength={120} required />

        <label className="waiver-label" htmlFor={`${id}-guardian`}>Parent or legal guardian’s full name *</label>
        <input id={`${id}-guardian`} className="waiver-input" type="text" value={guardianName} onChange={(e) => setGuardianName(e.target.value)} placeholder="Type your full legal name" pattern={FULL_NAME} title="Enter your full legal name" autoComplete="off" maxLength={120} required />

        <label className="waiver-check">
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} required />
          <span>I confirm that I am the player’s parent or legal guardian and have read, understood and agree to the tournament waiver and terms and conditions. *</span>
        </label>

        <p className="waiver-label" id={`${id}-signature`}>Parent or legal guardian’s electronic signature *</p>
        <div className="signature-pad">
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
      </div>

      {complete && REGISTER_URL ? (
        <a className="register-button" href={REGISTER_URL} target="_blank" rel="noopener noreferrer">Continue to registration <ArrowUpRight size={18} /></a>
      ) : (
        <button type="button" className="register-button" disabled>
          <Lock size={16} />{complete ? 'Registration link coming soon' : 'Continue to registration'}
        </button>
      )}
    </>
  );
}
