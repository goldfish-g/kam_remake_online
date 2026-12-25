// Starting the game from the player's own KaM Remake installation: what the player sees of it
// (Docs/WebPort/DESIGN.md 7.3; work package P5.7). Only with ?own in the address. The window asks
// for the folder, or for a zip file of it, which every phone can choose; shows how far the reading
// is; and says something more only when something is missing. The worker does the work
// (web/worker/own.ts).
import type { OwnSite, Said } from '../worker/own.ts';
import { element, plural, question } from './box.ts';
import type { Chosen } from './files.ts';

/** More than this is not the game's folder, which holds about 10,000 files. */
export const MOST_FILES = 60000;

const some = (names: string[], most: number) => (names.length > most ? `${names.slice(0, most).join(', ')} and ${names.length - most} more` : names.join(', '));

/** Why the game cannot start from what was chosen, in one sentence. */
export function useless({ why, needed }: Said): string {
  if (why) return why;
  if (needed.some((f) => f.why === 'different')) return 'That is another version of KaM Remake.';
  return `That KaM Remake is not complete: ${some(needed.map((f) => f.path), 1)} ${needed.length === 1 ? 'is' : 'are'} missing.`;
}

/** What the game does without, in one sentence. */
export function without({ maps, others, notKept }: Said): string {
  if (notKept !== undefined) return 'This browser did not keep the files, so the next visit asks for them again.';
  const what = [maps.length > 0 && `${plural(maps.length, 'map')} (${some(maps.map((m) => m.name.replace(/^.*\//, '')), 3)})`,
    others.length > 0 && plural(others.length, 'sound or picture', 'sounds and pictures')].filter(Boolean);
  return `Not in your folder: ${what.join(' and ')}.`;
}

export class OwnWindow {
  private answer: (files: Chosen[]) => void;
  private box: HTMLDivElement | undefined;
  private bar: HTMLProgressElement | undefined;
  private asking = false;
  private site: OwnSite = { release: '', open: [] };

  /** `answer`: the files chosen, or an empty list for "start the game". */
  constructor(answer: (files: Chosen[]) => void) {
    this.answer = answer;
  }

  /** Whether files dropped on the page are for this window. */
  get waiting(): boolean { return this.asking; }

  private show(...content: Node[]): void {
    if (!this.box) {
      this.box = element('div', '', 'question own');
      this.box.setAttribute('role', 'dialog');
      this.box.setAttribute('aria-modal', 'true');
      this.box.setAttribute('aria-label', 'Your KaM Remake');
      this.box.append(element('div'));
      document.body.append(this.box);
    }
    const body = this.box.firstElementChild!;
    body.replaceChildren(...content);
    this.bar = undefined;
    body.querySelector('button')?.focus({ preventScroll: true });
  }

  close(): void {
    this.box?.remove();
    this.box = undefined;
    this.asking = false;
  }

  ask(site: OwnSite, said?: Said): void {
    this.site = site;
    const input = element('input');
    input.accept = '.zip,application/zip';
    const folder = element('input');
    folder.webkitdirectory = true;
    const row = element('div');
    const buttons = ([[folder, 'Choose the folder'], [input, 'Choose a zip file']] as const).map(([i, label]) => {
      i.type = 'file';
      i.hidden = true;
      i.addEventListener('change', () => this.chosen([...i.files ?? []].map((file) => ({ path: file.webkitRelativePath || file.name, file }))));
      const b = element('button', label);
      b.type = 'button';
      b.addEventListener('click', () => {
        i.value = ''; // the same folder again counts as a change
        i.click();
      });
      return b;
    });
    // On a phone the zip file is the way that works everywhere
    const phone = matchMedia('(pointer: coarse)').matches;
    if (phone) buttons.reverse();
    row.append(...buttons, input, folder);
    this.asking = true;
    this.show(...(said ? [element('p', useless(said), 'wrong')] : []),
      element('p', `Choose your KaM Remake folder, release ${site.release}${phone ? ', or a zip file of it' : ''}. About 700 MB are copied into this browser.`), row);
  }

  chosen(files: Chosen[]): void {
    if (!this.asking || files.length === 0) return;
    if (files.length > MOST_FILES) {
      this.ask(this.site, { why: 'That folder holds much more than KaM Remake.', needed: [], maps: [], others: [] });
      return;
    }
    this.asking = false;
    // The browser may delete what it keeps when space runs short, unless asked not to
    navigator.storage?.persist?.().catch(() => {});
    const bar = element('progress');
    bar.setAttribute('aria-label', 'Copying your files');
    this.show(element('p', 'Copying your files'), bar);
    this.bar = bar;
    this.answer(files);
  }

  progress(part: number): void {
    if (this.bar) this.bar.value = part;
  }

  /** What the game will do without. */
  report(said: Said): void {
    this.close();
    void question(without(said), [['Start the game', true]]).then(() => this.answer([]));
  }
}
