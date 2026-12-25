// Shows the pictures the game has drawn before their time (web/worker/ahead.ts), each when its time
// has come, on a canvas over the game's own. Input still goes to the one below.

interface Picture {
  image: ImageBitmap;
  at: number; // when it is to be shown, in ms since 1970
}

export class Pictures {
  private game: HTMLCanvasElement;
  private worker: Worker;
  private view: HTMLCanvasElement | undefined;
  private waiting: Picture[] = [];
  private on = false;
  private times: number[] = []; // the display's last frames
  private slot = 0; // counts them, for displays that are faster than the game draws

  constructor(game: HTMLCanvasElement, worker: Worker) {
    this.game = game;
    this.worker = worker;
  }

  /** Pictures that are ready besides the next one; 0: the game draws each as it is shown. */
  ahead(spare: number): void {
    this.worker.postMessage({ type: 'ahead', spare });
    if (spare > 0 && !this.on) requestAnimationFrame(this.frame);
    this.on = spare > 0;
    if (this.on) return;
    // The game draws on its own canvas again; until it has, the last picture stays
    for (const p of this.waiting.splice(0)) p.image.close();
    const view = this.view;
    this.view = undefined;
    setTimeout(() => view?.remove(), 100);
  }

  take(p: Picture): void {
    if (this.on) this.waiting.push(p);
    else p.image.close();
  }

  private frame = (t: number): void => {
    if (!this.on) return;
    requestAnimationFrame(this.frame);
    this.times.push(t);
    if (this.times.length > 21) this.times.shift();
    const between = this.times.slice(1).map((v, i) => v - this.times[i]).sort((a, b) => a - b);
    const display = between[between.length >> 1] ?? 1000 / 60;
    // The game draws up to 60 pictures a second: at 120 Hz each is shown for two frames
    const every = Math.max(1, Math.round(1000 / 60 / display));
    if (++this.slot % every !== 0) return;

    const at = performance.timeOrigin + t;
    const period = display * every;
    let due: Picture | undefined;
    while (this.waiting.length > 0 && this.waiting[0].at <= at + period / 2) {
      due?.image.close(); // its time has passed
      due = this.waiting.shift();
    }
    if (due) this.show(due.image);
    this.worker.postMessage({ type: 'slot', at, period, shown: !!due });
  };

  private show(image: ImageBitmap): void {
    if (!this.view) {
      this.view = document.createElement('canvas');
      this.view.className = 'pictures';
      this.game.after(this.view);
    }
    if (this.view.width !== image.width) this.view.width = image.width;
    if (this.view.height !== image.height) this.view.height = image.height;
    this.view.style.width = this.game.style.width;
    this.view.style.height = this.game.style.height;
    (this.view.getContext('bitmaprenderer', { alpha: false }) as ImageBitmapRenderingContext).transferFromImageBitmap(image);
  }
}
