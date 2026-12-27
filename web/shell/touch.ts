// Touch (Docs/WebPort/DESIGN.md 10; work package P5.4; owner's decision of 2026-12-20: basic touch
// in the first version, the Galaxy Z Fold7 being the reference device). Gestures become the mouse
// input the game already takes:
//   tap                  left click
//   long press (500 ms)  right click (orders)
//   one-finger drag      left-button drag (roads, fields, sliders)
//   two-finger drag      middle-button drag, which is the game's own map drag-scroll
//   pinch                wheel steps at the fingers' midpoint (zoom)
// and a keyboard button brings up the on-screen keyboard for text boxes.

export interface TouchTarget {
  // Positions are in CSS pixels on the canvas; the page converts them
  down(button: 'left' | 'right' | 'middle', x: number, y: number): void;
  up(button: 'left' | 'right' | 'middle', x: number, y: number): void;
  move(x: number, y: number): void;
  wheel(steps: number, x: number, y: number): void;
  // After the last finger lifts: a pointer left near a screen edge would scroll the view
  lifted(x: number, y: number): void;
}

const LONG_PRESS_MS = 500;
const SLOP = 10;            // CSS pixels a finger may wander and still tap
const PINCH_STEP = 1.15;    // change of finger distance per wheel step

type Gesture = 'none' | 'pending' | 'drag' | 'long' | 'two' | 'done';

export class TouchInput {
  private touches = new Map<number, { x: number; y: number; x0: number; y0: number }>();
  private gesture: Gesture = 'none';
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pinchBase = 0;
  private mid = { x: 0, y: 0 };
  private target: TouchTarget;

  constructor(target: TouchTarget) {
    this.target = target;
  }

  private midpoint(): { x: number; y: number; dist: number } {
    const [a, b] = [...this.touches.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dist: Math.hypot(a.x - b.x, a.y - b.y) };
  }

  down(id: number, x: number, y: number): void {
    if (this.touches.size >= 2) return; // a third finger is ignored
    this.touches.set(id, { x, y, x0: x, y0: y });
    if (this.touches.size === 1 && this.gesture === 'none') {
      this.gesture = 'pending';
      this.target.move(x, y);
      this.timer = setTimeout(() => this.longPress(), LONG_PRESS_MS);
    } else if (this.touches.size === 2) {
      clearTimeout(this.timer);
      const [first] = [...this.touches.values()];
      if (this.gesture === 'drag') this.target.up('left', first.x, first.y);
      if (this.gesture === 'pending' || this.gesture === 'drag') {
        const m = this.midpoint();
        this.gesture = 'two';
        this.mid = m;
        this.pinchBase = m.dist;
        this.target.move(m.x, m.y);
        this.target.down('middle', m.x, m.y);
      }
    }
  }

  private longPress(): void {
    if (this.gesture !== 'pending') return;
    const [t] = [...this.touches.values()];
    this.gesture = 'long';
    this.target.down('right', t.x0, t.y0);
    this.target.up('right', t.x0, t.y0);
    navigator.vibrate?.(15);
  }

  move(id: number, x: number, y: number): void {
    const t = this.touches.get(id);
    if (!t) return;
    t.x = x;
    t.y = y;
    if (this.gesture === 'pending' && Math.hypot(x - t.x0, y - t.y0) > SLOP) {
      clearTimeout(this.timer);
      this.gesture = 'drag';
      this.target.down('left', t.x0, t.y0);
    }
    if (this.gesture === 'drag') this.target.move(x, y);
    else if (this.gesture === 'two' && this.touches.size === 2) {
      const m = this.midpoint();
      this.mid = m;
      this.target.move(m.x, m.y);
      // Spreading the fingers zooms in, as the wheel turned away from the user does
      let steps = 0;
      while (m.dist >= this.pinchBase * PINCH_STEP) { this.pinchBase *= PINCH_STEP; steps++; }
      while (m.dist <= this.pinchBase / PINCH_STEP && this.pinchBase > 1) { this.pinchBase /= PINCH_STEP; steps--; }
      if (steps !== 0) {
        // The game's drag-scroll keeps the map under its starting point at the zoom it started
        // with; zooming in the middle of it would make the map jump, so it starts afresh
        this.target.up('middle', m.x, m.y);
        this.target.wheel(steps, m.x, m.y);
        this.target.down('middle', m.x, m.y);
      }
    }
  }

  up(id: number, cancelled: boolean): void {
    const t = this.touches.get(id);
    if (!t) return;
    this.touches.delete(id);
    switch (this.gesture) {
      case 'pending':
        clearTimeout(this.timer);
        if (!cancelled) {
          this.target.down('left', t.x0, t.y0);
          this.target.up('left', t.x0, t.y0);
        }
        this.gesture = 'done';
        break;
      case 'drag':
        this.target.up('left', t.x, t.y);
        this.gesture = 'done';
        break;
      case 'two':
        this.target.up('middle', this.mid.x, this.mid.y);
        this.gesture = 'done';
        break;
    }
    if (this.touches.size === 0) {
      this.gesture = 'none';
      this.target.lifted(t.x, t.y);
    }
  }

  // The page lost focus or was hidden: forget the fingers without a word to the game, whose
  // buttons the page releases itself
  cancel(): void {
    clearTimeout(this.timer);
    this.touches.clear();
    this.gesture = 'none';
  }
}

// The on-screen keyboard: a button (for the page to place) that focuses a hidden text field. What is typed there goes to
// the game as characters; Backspace and Enter as keys. A phone's keyboard hands over the whole word it is at with
// every letter and may change it afterwards, so the game is told what became different in the field. The field
// begins with a space, so that Backspace has something to delete and keyboards report it.
/** A sign cut into a stone button as the game's own are: light, with its shade to the lower right */
export function sign(path: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 26 24');
  for (const [fill, at] of [['#2c261c', 'translate(1 1)'], ['#fffffc', '']]) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', path); p.setAttribute('fill', fill); p.setAttribute('transform', at);
    svg.append(p);
  }
  return svg;
}

export function onScreenKeyboard(send: (e: unknown) => void, backToGame: () => void): HTMLButtonElement {
  const field = document.createElement('input');
  field.id = 'typed';
  field.type = 'text';
  field.autocomplete = 'off';
  field.setAttribute('autocapitalize', 'off');
  field.setAttribute('autocorrect', 'off');
  field.spellcheck = false;
  // 16 px keeps mobile browsers from zooming the page on focus
  field.style.cssText = 'position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0;font-size:16px;border:0;padding:0;';
  // An iPhone or iPad moves the whole page up until the field is above the keyboard. At the top it is already
  if (globalThis.CSS?.supports?.('-webkit-touch-callout', 'none')) { field.style.bottom = 'auto'; field.style.top = '0'; }
  let told = ' ';
  const reset = () => { field.value = told = ' '; field.setSelectionRange(1, 1); };
  const key = (vk: number) => {
    send({ kind: 'keyDown', vk, shift: 0, isFirst: true });
    send({ kind: 'keyUp', vk, shift: 0 });
  };
  field.addEventListener('input', () => {
    const was = [...told], now = [...field.value];
    let same = 0;
    while (same < was.length && was[same] === now[same]) same++;
    for (let i = same; i < was.length; i++) key(8);
    for (const ch of now.slice(same)) send({ kind: 'char', codepoint: ch.codePointAt(0) });
    told = field.value;
    if (!told) reset();
  });
  field.addEventListener('keydown', (e) => {
    // Keys with no text; characters arrive through the input event
    if (e.key === 'Enter') { key(13); reset(); e.preventDefault(); }
    else if (e.key === 'Escape') { key(27); field.blur(); backToGame(); }
    e.stopPropagation();
  });
  field.addEventListener('blur', reset);
  document.body.append(field);

  const button = document.createElement('button');
  button.id = 'keyboard';
  // Three rows of keys
  button.append(sign('M1 4h4v4h-4z M7 4h4v4h-4z M13 4h4v4h-4z M19 4h4v4h-4z M1 10h4v4h-4z M7 10h4v4h-4z M13 10h4v4h-4z M19 10h4v4h-4z M5 16h14v4h-14z'));
  button.title = 'Keyboard';
  button.addEventListener('pointerdown', (e) => e.preventDefault()); // keep the canvas's focus until the field takes it
  button.addEventListener('click', () => {
    if (document.activeElement === field) { field.blur(); backToGame(); }
    else { reset(); field.focus(); }
  });
  return button;
}
