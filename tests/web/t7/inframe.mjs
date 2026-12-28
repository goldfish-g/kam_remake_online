/**
 * WebKit for the checks (Docs/WebPort/trials/T8.md). Playwright's build of it for Linux draws no WebGL in a worker,
 * which Apple's Safari does, so the game does not start there. Here the game's worker runs in a frame of the page
 * instead, on the page's own thread. All else is as it is: the engine, the program, the page, storage, sound and
 * connections. So this shows what WebKit makes of the game, and nothing of how fast it is.
 */
export const inFrame = (page) => page.addInitScript(() => {
  if (window !== top) return;
  const Real = Worker;
  // Older ones of these builds (18.4) draw WebGL only on a canvas of the page, Apple's Safari from 17 on also on one
  // that is handed over. The game gets the page's own then
  let handed;
  if (!new OffscreenCanvas(8, 8).getContext('webgl2')) HTMLCanvasElement.prototype.transferControlToOffscreen = function () {
    this.transferToImageBitmap = () => {
      const copy = new OffscreenCanvas(this.width, this.height);
      copy.getContext('2d').drawImage(this, 0, 0);
      return copy.transferToImageBitmap();
    };
    return handed = this;
  };
  globalThis.Worker = class extends EventTarget {
    constructor(url, options) {
      if (!/worker\/worker\.js/.test(url)) return new Real(url, options);
      super();
      const { port1, port2 } = new MessageChannel(), frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;border:0;opacity:0.01;pointer-events:none';
      document.documentElement.append(frame);
      const w = frame.contentWindow, list = (t) => (Array.isArray(t) ? t : t?.transfer ?? []);
      this.postMessage = (m, t) => (handed && m.canvas === handed ? port1.postMessage({ ...m, canvas: undefined }, list(t).filter((x) => x !== handed)) : port1.postMessage(m, list(t)));
      this.terminate = () => frame.remove();
      port1.onmessage = (e) => {
        const heard = new MessageEvent('message', { data: e.data });
        this.onmessage?.(heard);
        this.dispatchEvent(heard);
      };
      w.postMessage = (m, t) => port2.postMessage(m, list(t));

      // A worker may ask for bytes and wait for them; a page may do so only for text, one byte to a letter. The first
      // bytes of a text can say that it is of another kind, and are lost then: the first one of a file is asked for
      // alone, and a blob gets one before it
      const Ask = w.XMLHttpRequest;
      const ask = (url, range) => {
        const x = new Ask();
        x.open('GET', url, false);
        x.overrideMimeType('text/plain; charset=x-user-defined');
        if (range) x.setRequestHeader('range', range);
        x.send();
        return x;
      };
      const bytes = (text) => Uint8Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));
      w.XMLHttpRequest = class extends Ask {
        open(method, url, wait = true, ...more) {
          this.now = wait ? undefined : { url, range: undefined, status: 0, data: undefined };
          if (wait) super.open(method, url, wait, ...more);
        }
        setRequestHeader(name, value) {
          if (!this.now) super.setRequestHeader(name, value);
          else if (/^range$/i.test(name)) this.now.range = value;
        }
        set timeout(ms) { if (!this.now) super.timeout = ms; }
        set responseType(type) { if (!this.now) super.responseType = type; }
        get status() { return this.now ? this.now.status : super.status; }
        get response() { return this.now ? this.now.data : super.response; }
        send(body) {
          const { now } = this;
          if (!now) return super.send(body);
          const [, from, to] = /(\d+)-(\d*)/.exec(now.range ?? '0-');
          const first = ask(now.url, `bytes=${from}-${from}`);
          now.status = first.status;
          if (first.status !== 206) return;
          const rest = to !== '' && +to <= +from ? undefined : ask(now.url, `bytes=${+from + 1}-${to}`);
          now.data = new Uint8Array([...bytes(first.responseText), ...(rest?.status === 206 ? bytes(rest.responseText) : [])]).buffer;
          now.status = now.range ? 206 : 200;
        }
      };
      w.FileReaderSync = class {
        readAsArrayBuffer(blob) {
          const url = URL.createObjectURL(new Blob(['x', blob]));
          try { return bytes(ask(url).responseText).slice(1).buffer; } finally { URL.revokeObjectURL(url); }
        }
      };
      w.addEventListener('error', (e) => this.onerror?.(new ErrorEvent('error', { message: e.message })));
      w.addEventListener('unhandledrejection', (e) => console.log(`PAGE ERROR in the frame: ${e.reason?.message ?? e.reason}`));
      const script = w.document.createElement('script');
      script.type = 'module';
      script.src = new URL(url, location.href).href;
      script.onload = () => { port2.onmessage = (e) => { if (handed && e.data.type === 'start') e.data.canvas = handed; w.onmessage?.(e); }; };
      w.document.head.append(script);
    }
  };
});

/**
 * Fingers in WebKit, which Playwright gives only taps: the pointer events that the page listens to, as Safari sends them.
 * `at`: when the finger did it (Date.now), which a browser says of its events however late the page hears of them.
 */
export const fingersOn = (page) => page.addInitScript(() => {
  const on = new Set();
  globalThis.theFinger = (what, x, y, id = 1, at = Date.now()) => {
    if (what === 'move' && !on.has(id)) return;
    if (what === 'down') on.add(id);
    const type = { down: 'pointerdown', move: 'pointermove', up: 'pointerup', lost: 'pointercancel' }[what];
    const e = new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: on.size === 1, bubbles: true, cancelable: true, clientX: x, clientY: y, button: what === 'move' ? -1 : 0, buttons: what === 'up' || what === 'lost' ? 0 : 1 });
    Object.defineProperty(e, 'timeStamp', { value: at - performance.timeOrigin });
    (document.elementFromPoint(x, y) ?? document.getElementById('game')).dispatchEvent(e);
    if (what === 'up' || what === 'lost') on.delete(id);
  };
});
