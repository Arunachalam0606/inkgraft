import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { WalkFigure } from '../figure/WalkFigures';
import { toured } from '../lib/prefs';
import { useBackClose } from './Sheet';
import { Button } from './ui';

const STEPS = [
  { title: 'Your files stay on this device.', body: 'Open a file and inkgraft works on it right here in the browser. Nothing is uploaded, so it works offline too.' },
  { title: 'Edit the text in place.', body: 'Click a line in a PDF and type. inkgraft keeps the original font, so the change looks as if it were printed that way.' },
  { title: 'Make a scanned copy.', body: 'Turn a clean PDF into a believable scan with tilt, paper tone and grain, in Office, photocopier or phone looks.' },
  { title: 'Ask your PDF.', body: 'Get a summary or an answer from a model that runs on your device. The document never leaves it.' },
];

/** First-run tour: four cards, shown once, reopened from the Help entry. `open` is controlled by the app. */
export function Walkthrough({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [step, setStep] = useState(0);
  const dialog = useRef<HTMLDivElement>(null);
  const finish = () => { toured.set(true); onClose(); };
  useBackClose(open, finish);
  useEffect(() => { if (open) { setStep(0); requestAnimationFrame(() => dialog.current?.focus()); } }, [open]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') finish(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });
  const last = step === STEPS.length - 1, s = STEPS[step];

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[60] grid place-items-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
          <div className="absolute inset-0 bg-black/60" onClick={finish} />
          <div ref={dialog} tabIndex={-1} role="dialog" aria-modal aria-labelledby="walk-title" className="relative outline-none grid max-h-[calc(100dvh-2rem)] w-full max-w-[860px] overflow-y-auto rounded-[20px] bg-raised shadow-[0_30px_80px_-20px_#000000a0] md:grid-cols-[1.05fr_1fr]">
            <div className="grid min-h-[220px] place-items-center bg-pine p-6 md:min-h-[440px]"><div className="aspect-[360/290] w-full max-w-[380px]"><WalkFigure step={step} /></div></div>
            <div className="flex flex-col gap-4 p-7 md:p-9">
              <div className="flex gap-1.5" aria-hidden>{STEPS.map((_, i) => <i key={i} className={`h-1 flex-1 rounded-full transition-colors duration-300 ${i <= step ? 'bg-fg' : 'bg-line-strong'}`} />)}</div>
              <p className="font-mono text-[12px] text-muted">{step + 1} of {STEPS.length}</p>
              <h2 id="walk-title" className="text-[clamp(24px,3vw,30px)] leading-[1.1] font-medium tracking-[-0.03em]">{s.title}</h2>
              <p className="text-[15px] leading-relaxed text-muted">{s.body}</p>
              <div className="mt-auto flex items-center justify-between gap-3 pt-4">
                <Button variant="secondary" size="sm" onClick={finish}>Skip tour</Button>
                <Button size="sm" onClick={() => (last ? finish() : setStep(step + 1))} >{last ? 'Done' : 'Next'}</Button>
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
