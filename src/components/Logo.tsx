// The wordmark from docs/design/inkgraft-wordmark.svg: letters follow the text colour; the bar over the i and the
// cursor between "ink" and "graft" are the mint "live" accent.
const MINT = 'var(--mint-deep)';
const I = <><rect x="116" y="105" width="32" height="11" rx="2" fill={MINT} /><rect x="124" y="132" width="16" height="88" /></>;
const CURSOR = <rect x="335" y="114" width="6" height="122" rx="2" fill={MINT} />;
const G = 'M 426 132 L 426 224 C 426 244 413 254 392 254 C 376 254 365 247 362 236 L 377 232 C 380 238 385 241 393 241 C 404 241 410 235 410 223 L 410 208 C 405 215 397 219 388 219 C 371 219 360 202 360 175 C 360 148 371 130 389 130 C 398 130 405 134 410 141 L 410 132 Z M 393 144 C 382 144 376 156 376 175 C 376 194 382 205 393 205 C 404 205 410 194 410 175 C 410 156 404 144 393 144 Z';

/** Square mark for tight spaces: the cursor and the g on a pine tile. */
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="shrink-0">
      <rect width="32" height="32" rx="8" fill="#0c3b2b" />
      <rect x="8" y="6" width="2.5" height="20" rx="1" fill="#a1ffcb" />
      <path transform="translate(-48.2 -16.6) scale(.17)" fill="#fff" fillRule="evenodd" d={G} />
    </svg>
  );
}

export function Logo({ height = 24 }: { height?: number }) {
  return (
    <svg height={height} width={(height * 560) / 162} viewBox="112 96 560 162" role="img" aria-label="inkgraft" fill="currentColor" className="shrink-0">
      {I}
      <path d="M 162 220 L 162 132 L 177 132 L 177 145 C 182 135 191 130 203 130 C 219 130 228 141 228 160 L 228 220 L 212 220 L 212 162 C 212 150 206 144 196 144 C 185 144 178 151 178 163 L 178 220 ZM 248 100 L 264 100 L 264 169 L 295 132 L 314 132 L 284 167 L 316 220 L 297 220 L 273 179 L 264 189 L 264 220 L 248 220 Z" />
      {CURSOR}
      <path fillRule="evenodd" d={G} />
      <path fillRule="evenodd" d="M 446 220 L 446 132 L 461 132 L 461 146 C 465 136 473 130 484 130 C 487 130 489 130.5 491 131 L 491 146 C 488 145.5 485 145 482 145 C 469 145 462 153 462 167 L 462 220 ZM 505 154 C 508 138 520 130 536 130 C 554 130 564 140 564 159 L 564 220 L 549 220 L 549 208 C 544 216 535 221 524 221 C 510 221 501 212 501 198 C 501 182 513 173 534 170 L 548 168 L 548 160 C 548 149 543 143 534 143 C 525 143 520 148 519 156 Z M 548 180 L 535 182 C 522 184 516 189 516 197 C 516 204 521 209 529 209 C 540 209 548 201 548 190 ZM 588 220 L 588 145 L 576 145 L 576 132 L 588 132 L 588 121 C 588 106 597 98 612 98 C 615 98 618 98.5 620 99 L 620 112 C 618 111.5 616 111 614 111 C 607 111 604 115 604 122 L 604 132 L 619 132 L 619 145 L 604 145 L 604 220 ZM 636 108 L 652 108 L 652 132 L 665 132 L 665 145 L 652 145 L 652 198 C 652 205 655 208 662 208 C 664 208 666 207.5 668 207 L 668 220 C 665 220.5 662 221 659 221 C 644 221 636 213 636 198 L 636 145 L 625 145 L 625 132 L 636 132 Z" />
    </svg>
  );
}
