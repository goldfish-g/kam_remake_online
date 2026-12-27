// A phone's screen stays on while a mission or a multiplayer room or game is open: a player who watches a
// battle touches nothing, and a phone that falls asleep drops out of the game with the others
// (Docs/WebPort/DESIGN.md 10). In the menu it goes dark as always, and when the game stands still for long
// (`RestWatch`). A browser has this at a secure address only; at any other the phone goes by its own setting.
//
// Only erasable TypeScript syntax is used, so Node can run these files directly.

interface Lock {
  readonly released: boolean;
  release(): Promise<void>;
  addEventListener(type: 'release', heard: () => void): void;
}
interface Page {
  readonly hidden: boolean;
  request?: () => Promise<Lock>;
}

export class ScreenOn {
  /** How often the screen was kept on, and how often the browser said no: for the checks. */
  readonly counts = { kept: 0, refused: 0 };
  private readonly page: Page;
  private wanted = false;
  private lock: Lock | undefined;
  private asking = false;

  constructor(page: Page) {
    this.page = page;
  }

  get on(): boolean {
    return this.lock !== undefined;
  }

  want(on: boolean): void {
    this.wanted = on;
    if (on) return this.again();
    this.lock?.release().catch(() => {});
    this.lock = undefined;
  }

  /**
   * The browser lets the screen go when the page is hidden, and may do so or refuse for reasons of its
   * own, such as a low battery. So this is called whenever the page comes back and when it is touched.
   */
  again(): void {
    if (!this.wanted || this.lock || this.asking || this.page.hidden || !this.page.request) return;
    this.asking = true;
    this.page.request().then((lock) => {
      this.asking = false;
      if (!this.wanted || lock.released) return void lock.release().catch(() => {});
      this.lock = lock;
      this.counts.kept++;
      lock.addEventListener('release', () => { if (this.lock === lock) this.lock = undefined; });
    }, () => {
      this.asking = false;
      this.counts.refused++;
    });
  }
}

export const screenOf = (doc: Document): Page => {
  const lock = (navigator as any).wakeLock;
  return {
    get hidden() { return doc.hidden; },
    request: lock && (() => lock.request('screen')),
  };
};
