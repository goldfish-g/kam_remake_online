// Whether the game stands still for long: paused, and nobody comes back to it. A phone may then turn its
// screen off (web/shell/screen.ts). A step of the game, or another view, ends it.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.

export const LONG = 3 * 60000;

export class RestWatch {
  private readonly tell: (resting: boolean) => void;
  private movedAt = 0;
  private resting = false;

  constructor(tell: (resting: boolean) => void) {
    this.tell = tell;
  }

  moved(now: number): void {
    this.movedAt = now;
    if (this.resting) this.tell(this.resting = false);
  }

  frame(now: number): void {
    if (!this.resting && now - this.movedAt > LONG) this.tell(this.resting = true);
  }
}
