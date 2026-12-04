import './walk.css';

const PINE = '#0c3b2b', PINE2 = '#124a37', PAPER = '#f4f1ea', INK = '#17211c', MINT = '#a1ffcb';

/** A sheet of paper with grey text lines; `lines` are [y, width] pairs. */
function Page({ x = 0, y = 0, lines, children }: { x?: number; y?: number; lines: [number, number][]; children?: React.ReactNode }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width="170" height="220" rx="4" fill="#00000040" transform="translate(6 8)" />
      <rect width="170" height="220" rx="4" fill={PAPER} />
      <rect x="18" y="20" width="70" height="8" rx="4" fill={INK} />
      {lines.map(([ly, w], i) => <rect key={i} x="18" y={ly} width={w} height="5" rx="2.5" fill={INK} opacity=".28" />)}
      {children}
    </g>
  );
}
const LINES: [number, number][] = [[46, 134], [60, 120], [74, 134], [88, 96], [118, 134], [132, 128], [146, 110], [160, 134], [174, 70]];

/** 1. Files stay on this device: a sheet drops into the device; nothing goes up. */
function Local() {
  return (
    <>
      <g transform="translate(60 70)">
        <path d="M0 90 L120 30 L240 90 L120 150Z" fill={PINE2} />
        <path d="M0 90 L120 150 L120 200 L0 140Z" fill="#0a3125" />
        <path d="M240 90 L120 150 L120 200 L240 140Z" fill="#0e4030" />
        <path d="M0 90 L120 30 L240 90 L120 150Z" fill="none" stroke="#ffffff22" />
        <path d="M70 86 L120 61 L170 86 L120 111Z" fill="#06241a" />
        <g className="wf-drop"><path d="M92 40 L120 26 L148 40 L120 54Z" fill={PAPER} /><path d="M92 40 L120 54 L120 62 L92 48Z" fill="#cfcabd" /><path d="M148 40 L120 54 L120 62 L148 48Z" fill="#e1ddd0" /></g>
        <circle cx="120" cy="176" r="4" fill={MINT} className="wf-pulse" />
      </g>
      <path d="M130 62 C 180 8, 250 8, 300 62" fill="none" stroke="#ffffff55" strokeWidth="2" strokeDasharray="5 6" />
      <g transform="translate(215 24)"><circle r="13" fill={PINE} stroke="#ffffff55" strokeWidth="2" /><path d="M-7 -7 L7 7 M7 -7 L-7 7" stroke={MINT} strokeWidth="2.4" strokeLinecap="round" /></g>
      <text x="180" y="284" textAnchor="middle" fill="#ffffffb3" fontFamily="JetBrains Mono Variable, monospace" fontSize="13">0 bytes uploaded</text>
    </>
  );
}

/** 2. Edit text in place: a line is selected and a new value is typed in the same face. */
function InPlace() {
  return (
    <>
      <Page x={52} y={30} lines={LINES.filter((_, i) => i !== 3)}>
        <rect x="14" y="82" width="104" height="18" rx="3" fill={MINT} opacity=".55" />
        <rect x="18" y="87" width="40" height="8" rx="2" fill={INK} opacity=".75" />
        <g className="wf-type"><text x="18" y="96" fill={INK} fontFamily="Georgia, serif" fontSize="12.5" fontWeight="600">4’0” → 3’10”</text></g>
        <rect x="96" y="84" width="1.5" height="14" fill={INK} className="wf-caret" />
      </Page>
      <rect x="238" y="96" width="102" height="30" rx="8" fill={PINE2} stroke="#ffffff33" />
      <text x="250" y="115" fill="#fff" fontFamily="JetBrains Mono Variable, monospace" fontSize="11.5">Georgia · 12</text>
    </>
  );
}

/** 3. Scanned copy: a lamp sweeps down the page and leaves the look of a scan behind it. */
function Scanned() {
  return (
    <>
      <Page x={95} y={30} lines={LINES} />
      <g transform="translate(95 30)">
        <rect className="wf-sweep" x="-8" y="-4" width="186" height="5" rx="2.5" fill={MINT} />
        <rect className="wf-sweep" x="-8" y="-52" width="186" height="48" fill={MINT} opacity=".14" />
      </g>
      <rect x="95" y="30" width="170" height="220" rx="4" fill="none" stroke="#ffffff22" />
      <text x="180" y="272" textAnchor="middle" fill="#ffffffb3" fontFamily="JetBrains Mono Variable, monospace" fontSize="12">tilt 0.6° · paper · grain</text>
    </>
  );
}

/** 4. Ask your PDF: a question, then the passage it came from lights up. */
function Ask() {
  return (
    <>
      <Page x={60} y={36} lines={LINES}>
        <rect className="wf-hit" x="12" y="112" width="146" height="26" rx="3" fill={MINT} opacity=".6" />
      </Page>
      <g transform="translate(206 70)">
        <rect width="118" height="34" rx="14" fill={PINE2} stroke="#ffffff33" /><rect x="14" y="14" width="70" height="5" rx="2.5" fill="#fff" opacity=".7" />
        <g transform="translate(0 52)"><rect width="118" height="70" rx="14" fill={MINT} />
          <rect x="14" y="16" width="86" height="5" rx="2.5" fill={PINE} opacity=".8" /><rect x="14" y="30" width="64" height="5" rx="2.5" fill={PINE} opacity=".8" />
          <text x="14" y="55" fill={PINE} fontFamily="JetBrains Mono Variable, monospace" fontSize="11">p.2</text></g>
      </g>
    </>
  );
}

const FIGS = [Local, InPlace, Scanned, Ask];

export function WalkFigure({ step }: { step: number }) {
  const Fig = FIGS[step];
  return (
    <svg viewBox="0 0 360 290" role="img" aria-label={['A page dropping into a device, nothing leaving it', 'A line of text being retyped in the same font', 'A lamp scanning down a page', 'A question and the passage that answers it'][step]} className="size-full">
      <Fig />
    </svg>
  );
}
