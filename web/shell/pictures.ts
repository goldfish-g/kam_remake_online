// Shows the pictures the game has drawn before their time (web/worker/ahead.ts), each when its time
// has come, on a canvas over the game's own. Input still goes to the one below. The game says when it
// begins and ends to draw ahead: it draws on its own canvas until this one is ready, and again, under
// this one, before this one goes, so that nothing is missing in between.

interface Picture {
  image: ImageBitmap;
  at: number; // when it is to be shown, in ms since 1970
}

export class Pictures {
  private game: HTMLCanvasElement;
  private worker: Worker;
  private view: HTMLCanvasElement | undefined;
  private cover: HTMLCanvasElement | undefined; // the game's last own picture, until there is one here
  private waiting: Picture[] = [];
  private on = false;
  private until: number | undefined; // from then on the game's own canvas is seen again
  private times: number[] = []; // the display's last frames
  private slot = 0; // counts them, for displays that are faster than the game draws

  constructor(game: HTMLCanvasElement, worker: Worker) {
    this.game = game;
    this.worker = worker;
  }

  begin(): void {
    this.until = undefined;
    if (!this.on) requestAnimationFrame(this.frame);
    this.on = true;
  }

  /** The game's own canvas has the picture for `at`, and those after it. */
  end(at: number): void {
    this.until = at;
  }

  private leave(): void {
    this.on = false;
    this.until = undefined;
    for (const p of this.waiting.splice(0)) p.image.close();
    this.cover?.remove();
    this.view?.remove();
    this.cover = this.view = undefined;
  }

  private over(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.className = 'pictures';
    c.width = this.game.width;
    c.height = this.game.height;
    c.style.width = this.game.style.width;
    c.style.height = this.game.style.height;
    this.game.after(c);
    return c;
  }

  take(p: Picture): void {
    if (this.on) this.waiting.push(p);
    else p.image.close();
  }

  private frame = (t: number): void => {
    if (!this.on) return;
    if (this.until !== undefined && performance.timeOrigin + t >= this.until - 8) return this.leave();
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
    else if (!this.view && !this.cover) {
      // The game's canvas is empty as soon as a picture is taken from it
      this.cover = this.over();
      this.cover.getContext('2d', { alpha: false })!.drawImage(this.game, 0, 0, this.cover.width, this.cover.height);
    }
    this.worker.postMessage({ type: 'slot', at, period, shown: due?.at });
  };

  private show(image: ImageBitmap): void {
    this.view ??= this.over();
    this.cover?.remove();
    this.cover = undefined;
    if (this.view.width !== image.width) this.view.width = image.width;
    if (this.view.height !== image.height) this.view.height = image.height;
    this.view.style.width = this.game.style.width;
    this.view.style.height = this.game.style.height;
    (this.view.getContext('bitmaprenderer', { alpha: false }) as ImageBitmapRenderingContext).transferFromImageBitmap(image);
  }
}
