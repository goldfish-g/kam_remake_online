// Starting the game from the player's own KaM Remake installation: what the player sees of it
// (Docs/WebPort/DESIGN.md 7.3; work package P5.7). Only with ?own in the address. The window asks
// for the folder, or for a zip file of it, which every phone can choose; shows how far the reading
// is; and says what is missing or different. The worker does the work (web/worker/own.ts).
import type { Absent, OwnSite, Said } from '../worker/own.ts';
import { element, plural } from './files.ts';
import type { Chosen } from './files.ts';

/** More than this is not the game's folder, which holds about 10,000 files. */
export const MOST_FILES = 60000;

const WHY = { missing: 'missing', different: 'different', unreadable: 'cannot be read', 'not kept': 'no room for it' };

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

  private show(title: string, ...content: (Node | undefined)[]): void {
    if (!this.box) {
      this.box = element('div', '', 'question files own');
      this.box.setAttribute('role', 'dialog');
      this.box.setAttribute('aria-modal', 'true');
      this.box.append(element('div'));
      document.body.append(this.box);
    }
    this.box.setAttribute('aria-label', title);
    const body = this.box.firstElementChild!;
    body.replaceChildren(element('h2', title), ...content.filter((c): c is Node => c !== undefined));
    body.scrollTop = 0;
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
    const row = element('div', '', 'row');
    const buttons = ([[folder, 'Choose the folder...'], [input, 'Choose a .zip file...']] as const).map(([i, label]) => {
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
    buttons[0].className = 'main';
    row.append(...buttons, input, folder);

    const complaint = said && element('div', '', 'said');
    if (said?.why) complaint!.append(element('p', said.why));
    else if (said) {
      const other = said.needed.some((f) => f.why === 'different');
      complaint!.append(element('p', other
        ? `That is KaM Remake, but another version of it. This page needs the files of release ${site.release}; ${plural(said.needed.length, 'file')} the game cannot do without ${said.needed.length === 1 ? 'is' : 'are'} different or missing there.`
        : `That KaM Remake is not complete: ${plural(said.needed.length, 'file')} the game cannot do without ${said.needed.length === 1 ? 'is' : 'are'} missing or cannot be read.`),
      this.list(said.needed));
    }
    this.asking = true;
    this.show('KaM Remake from your own files',
      complaint,
      element('p', `This page plays KaM Remake with the files of your own installation, release ${site.release}. Choose the folder it is installed in: the one that has KaM_Remake.exe in it.`),
      row,
      element('p', phone
        ? 'On a phone or tablet: on your PC, right-click that folder and make a .zip file of it, copy the file to this device, and choose it here. If you have copied the folder itself, newer browsers can take that too.'
        : `On Windows it is usually in "Program Files (x86)" or "Program Files", named "KaM Remake Beta ${site.release}". You can also drag the folder onto this page.`),
      element('p', 'The files are checked and copied into this browser, once: about 700 MB. They are not sent anywhere. Your browser may ask whether to "upload" them; it means that this page may read them.', 'small'));
  }

  chosen(files: Chosen[]): void {
    if (!this.asking || files.length === 0) return;
    if (files.length > MOST_FILES) {
      this.ask(this.site, { why: `That folder holds more than ${MOST_FILES} files. Choose the one KaM Remake itself is in.`, needed: [], maps: [], others: [] });
      return;
    }
    this.asking = false;
    // The browser may delete what it keeps when space runs short, unless asked not to
    navigator.storage?.persist?.().catch(() => {});
    this.bar = undefined;
    const bar = element('progress');
    bar.setAttribute('aria-label', 'Reading your files');
    this.show('KaM Remake from your own files', element('p', 'Checking your files and copying them into this browser. This is needed once.'), bar);
    this.bar = bar;
    this.answer(files);
  }

  progress(part: number): void {
    if (this.bar) this.bar.value = part;
  }

  /** What the game will do without. */
  report(said: Said): void {
    const start = element('button', 'Start the game', 'main');
    start.type = 'button';
    start.addEventListener('click', () => {
      this.close();
      this.answer([]);
    });
    const row = element('div', '', 'row');
    row.append(start);
    const { maps, others } = said;
    this.show(maps.length + others.length > 0 ? 'Your game is ready, but not everything was there' : 'Your game is ready',
      said.notKept !== undefined ? element('p', `This browser did not keep the files (${said.notKept}). You can play now, but the next visit will ask for them again.`, 'said') : undefined,
      maps.length > 0 ? element('p', `Left out, because files of theirs are missing or different in your folder: ${plural(maps.length, 'map or campaign', 'maps and campaigns')}.`) : undefined,
      maps.length > 0 ? this.list(maps.map(({ name, why }) => ({ path: name, why }))) : undefined,
      others.length > 0 ? element('p', `The game does without ${plural(others.length, 'other file')}: voices, music, pictures or sounds of maps.`) : undefined,
      others.length > 0 ? this.list(others) : undefined,
      row);
  }

  private list(files: Absent[]): HTMLElement {
    const box = element('details');
    const ul = element('ul');
    for (const f of files.slice(0, 200)) ul.append(element('li', `${f.path}: ${WHY[f.why]}`));
    if (files.length > 200) ul.append(element('li', `and ${files.length - 200} more`));
    box.append(element('summary', 'Show which'), ul);
    box.open = files.length <= 5;
    return box;
  }
}
