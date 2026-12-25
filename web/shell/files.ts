// Saves, replays and maps as files: what the player sees of it (Docs/WebPort/DESIGN.md 6.5; work
// package P6.6). A window opens from the game's lists ("Open from a file...", KM_WebFiles) or when
// files are dropped on the page. It says where saves are kept, takes files, shows what stands in the
// way of each and asks before anything is replaced. The worker reads, checks and stores
// (web/worker/transfer.ts); names in the files are a stranger's, so they are only ever shown as text.
import type { Choice, Refused } from '../worker/transfer.ts';

export interface PlanItem { kind: string; folder: string; name: string; about: string; state: 'new' | 'same' | 'exists' | 'game'; there?: string }
export interface Own { saves: number; maps: number; progress: number; bytes: number }
export interface Chosen { path: string; file: File }

export interface FilesHost {
  post(message: Record<string, unknown>): void;
  /** Before the window opens and after it closes: the game gets no input in between. */
  opening(): void;
  closed(): void;
  /** The browser's own file window is about to open; it may end full screen. */
  picking(): void;
}

/** More than this is not a choice of saves and maps, but a folder chosen by mistake. */
const MOST_FILES = 20000;

export const plural = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const size = (bytes: number) => (bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`);

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.textContent = text;
  if (className) e.className = className;
  return e;
}

export class FilesWindow {
  private host: FilesHost;
  private box: HTMLDivElement | undefined;
  private body = element('div');
  private id = 0;
  private items: PlanItem[] = [];
  private refused: Refused[] = [];
  private left = 0;
  private own: Own = { saves: 0, maps: 0, progress: 0, bytes: 0 };
  private savedLine: HTMLParagraphElement | undefined;

  constructor(host: FilesHost) {
    this.host = host;
  }

  get open(): boolean { return this.box !== undefined; }

  // --- the window ---
  private show(title: string, ...content: (Node | undefined)[]): void {
    if (!this.box) {
      this.host.opening();
      this.box = element('div', '', 'question files');
      this.box.setAttribute('role', 'dialog');
      this.box.setAttribute('aria-modal', 'true');
      this.box.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') this.close();
      });
      this.box.append(this.body);
      document.body.append(this.box);
    }
    this.box.setAttribute('aria-label', title);
    this.body.replaceChildren(element('h2', title), ...content.filter((c): c is Node => c !== undefined));
    this.body.scrollTop = 0;
    this.body.querySelector('button')?.focus({ preventScroll: true });
  }

  close(): void {
    if (!this.box) return;
    this.box.remove();
    this.box = undefined;
    this.savedLine = undefined;
    this.id++; // an answer still to come is for nobody
    this.host.closed();
  }

  private button(label: string, click: () => void, main = false): HTMLButtonElement {
    const b = element('button', label, main ? 'main' : '');
    b.type = 'button';
    b.addEventListener('click', click);
    return b;
  }

  private row(...buttons: (HTMLElement | undefined)[]): HTMLDivElement {
    const row = element('div', '', 'row');
    row.append(...buttons.filter((b): b is HTMLElement => b !== undefined));
    return row;
  }

  // --- the first page: where saves are kept, files in, everything out ---
  start(own: Own, kind?: number): void {
    this.own = own;
    const maps = kind === 2;
    const what = element('p', maps
      ? 'Choose a file saved from this game, or a map: its whole folder, or its files (.dat, .map and the rest).'
      : 'Choose a file saved from this game in any browser, or a saved game of the desktop game: its .sav, .bas and .rpl files together. '
        + 'Its replay is part of a saved game and comes with it.');
    const input = element('input');
    input.type = 'file';
    input.multiple = true;
    input.hidden = true;
    input.dataset.for = 'files';
    const folder = element('input');
    folder.type = 'file';
    folder.hidden = true;
    folder.dataset.for = 'folder';
    // On a phone a player has single files to bring; few phone browsers can choose a folder
    const folders = 'webkitdirectory' in folder && !matchMedia('(pointer: coarse)').matches;
    if (folders) folder.webkitdirectory = true;
    for (const i of [input, folder])
      i.addEventListener('change', () => this.examine([...i.files ?? []].map((file) => ({ path: file.webkitRelativePath || file.name, file }))));
    const pick = (i: HTMLInputElement) => () => {
      this.host.picking();
      i.value = ''; // the same file again counts as a change
      i.click();
    };

    const things = [own.saves > 0 && plural(own.saves, 'saved game'), own.maps > 0 && plural(own.maps, 'map'),
      own.progress > 0 && `the progress in ${plural(own.progress, 'campaign')}`].filter(Boolean).join(', ');
    this.savedLine = element('p', '', 'said');
    this.savedLine.setAttribute('role', 'status');
    this.show('Open from a file', what,
      this.row(this.button('Choose files...', pick(input), true), folders ? this.button('Choose a folder...', pick(folder)) : undefined, input, folder),
      element('h3', 'Playing on somewhere else'),
      element('p', `Your saved games and maps are kept in this browser, on this device, and only for this web address: ${location.host}. `
        + 'Another browser, another device and another address of the game each have their own. '
        + 'To take yours along, save them to one file here, and open that file there in this same window.'),
      element('p', 'The browser deletes them when you clear its data for this site, and may do so when space runs short. A file is safe from that.'),
      things ? this.row(this.button(`Save everything to one file`, () => {
        this.savedLine!.textContent = 'Packing...';
        this.host.post({ type: 'exportAll' });
      })) : undefined,
      element('p', things ? `That is ${things}${own.bytes > 0 ? ` (${size(own.bytes)})` : ''}.` : 'There is nothing of yours here yet.', 'small'),
      this.savedLine,
      this.row(this.button('Close', () => this.close())));
  }

  // --- files chosen or dropped ---
  examine(chosen: Chosen[]): void {
    if (chosen.length === 0) return;
    if (chosen.length > MOST_FILES) {
      this.result([], [{ name: 'That folder', why: `it holds more than ${MOST_FILES} files; choose the game's folder, or one folder in it` }], 0);
      return;
    }
    this.id++;
    this.show('Open from a file', element('p', `Looking through ${plural(chosen.length, 'file')}...`), this.row(this.button('Cancel', () => this.close())));
    this.host.post({ type: 'importFiles', id: this.id, files: chosen });
  }

  plan(m: { id: number; items: PlanItem[]; refused: Refused[]; left: number }): void {
    if (m.id !== this.id || !this.open) return;
    this.items = m.items;
    this.refused = m.refused;
    this.left = m.left;
    // What nothing stands in the way of comes in. A map with the name of one of the game's own comes
    // in beside it, as those are never replaced; and the rest is asked, one by one
    const choices: (Choice | undefined)[] = m.items.map((i) => (i.state === 'new' ? 'bring' : i.state === 'game' ? 'both' : i.state === 'same' ? 'skip' : undefined));
    this.ask(choices);
  }

  private ask(choices: (Choice | undefined)[]): void {
    const at = choices.indexOf(undefined);
    if (at < 0) {
      if (choices.every((c) => c === 'skip')) this.result(choices.map(() => ({})), this.refused, this.left);
      else {
        this.show('Open from a file', element('p', 'Bringing it in...'));
        this.host.post({ type: 'importStore', id: this.id, choices });
      }
      return;
    }
    const item = this.items[at];
    const progress = item.kind === 'progress';
    const more = this.items.filter((i, k) => choices[k] === undefined && (i.kind === 'progress') === progress).length - 1;
    const all = element('input');
    all.type = 'checkbox';
    const allLine = element('label', '', 'all');
    allLine.append(all, ` Do the same for ${more === 1 ? 'the other one' : `the other ${more}`}`);
    const answer = (choice: Choice) => () => {
      choices[at] = choice;
      if (all.checked) this.items.forEach((i, k) => { if (choices[k] === undefined && (i.kind === 'progress') === progress) choices[k] = choice; });
      this.ask(choices);
    };
    const table = element('dl');
    table.append(element('dt', 'Here now'), element('dd', item.there ?? 'something this game cannot read'), element('dt', 'In the file'), element('dd', item.about));
    this.show(progress ? 'There is progress in this campaign already' : `There is a ${item.kind === 'map' ? 'map' : 'saved game'} of this name already`,
      element('p', item.name, 'name'), table, more > 0 ? allLine : undefined,
      this.row(progress ? undefined : this.button('Keep both', answer('both'), true), this.button('Leave it out', answer('skip')),
        this.button('Replace the one here', answer('replace')), this.items.length > 1 ? this.button('Cancel all', () => this.close()) : undefined));
  }

  done(m: { id: number; results: { name?: string; why?: string }[] }): void {
    if (m.id !== this.id || !this.open) return;
    this.result(m.results, this.refused, this.left);
  }

  private result(results: { name?: string; why?: string }[], refused: Refused[], left: number): void {
    const list = (title: string, lines: string[]): Node | undefined => {
      if (lines.length === 0) return undefined;
      const box = element('section');
      const ul = element('ul');
      for (const l of lines.slice(0, 50)) ul.append(element('li', l));
      if (lines.length > 50) ul.append(element('li', `and ${lines.length - 50} more`));
      box.append(...(title ? [element('h3', title)] : []), ul);
      return box;
    };
    const items = results.length > 0 ? this.items : [];
    const came = items.filter((_, i) => results[i].name !== undefined);
    const failed = items.flatMap((item, i) => (results[i].why === undefined ? [] : [{ name: item.name, why: results[i].why! }]));
    const said = items.flatMap((item, i) => (results[i].name === undefined ? [] : [`${results[i].name}: ${item.about}${results[i].name === item.name || item.kind === 'progress' ? '' : ` ("${item.name}" was taken)`}`]));
    const same = items.filter((i) => i.state === 'same').map((i) => i.name);
    const where = [
      came.some((i) => i.folder === 'Saves') && 'Saved games are under "Single Player", "Load Game", and in the "Replay Viewer".',
      came.some((i) => i.folder === 'SavesMP') && 'Multiplayer games are in the "Replay Viewer", among the multiplayer ones.',
      came.some((i) => i.folder === 'SavesCMP') && 'Campaigns are under "Single Player", "Campaigns".',
      came.some((i) => i.folder === 'Maps') && 'Maps are under "Single Player", "Play Single Map", and in the map editor.',
      came.some((i) => i.folder === 'MapsMP' || i.folder === 'MapsDL') && 'Multiplayer and downloaded maps are in the map editor; those that can be played alone are under "Play Single Map" too.',
    ].filter((s): s is string => !!s);
    const nothing = items.length === 0 && refused.length === 0;
    this.show(came.length > 0 ? 'It is in the game now' : 'Nothing was brought in',
      nothing ? element('p', 'There is no saved game and no map of this game in it.') : undefined,
      list('', said),
      ...where.map((s) => element('p', s, 'small')),
      list('Here already, exactly the same', same),
      list('Could not be brought in', [...failed, ...refused].map((r) => `${r.name}: ${r.why}`)),
      left > 0 && !nothing ? element('p', `${plural(left, 'other file')} in it ${left === 1 ? 'is' : 'are'} no saved game or map and ${left === 1 ? 'was' : 'were'} left out.`, 'small') : undefined,
      this.row(this.button('Close', () => this.close(), true), this.button('More files...', () => this.host.post({ type: 'countFiles' }))));
  }

  // --- out ---
  /** Hands a file to the browser's downloads. */
  download(m: { name: string; blob: Blob; all: boolean }): void {
    const url = URL.createObjectURL(m.blob);
    const save = () => {
      const a = element('a');
      a.href = url;
      a.download = m.name;
      a.hidden = true;
      document.body.append(a);
      a.click();
      a.remove();
    };
    const text = `"${m.name}" (${size(m.blob.size)}) goes to this browser's downloads.`;
    const how = ' Where you want to play on, open it with "Open from a file..." in the list of saved games or maps.';
    if (m.all && this.open && this.savedLine) {
      this.savedLine.textContent = text + how;
      setTimeout(() => URL.revokeObjectURL(url), 600000);
    } else {
      const box = element('div', '', 'notice');
      const gone = () => { box.remove(); URL.revokeObjectURL(url); };
      box.append(element('span', text + how), this.button('Again', save), this.button('OK', gone));
      document.getElementById('notices')!.append(box);
      setTimeout(gone, 60000);
    }
    save();
  }

  downloadFailed(m: { why: string; all: boolean }): string | undefined {
    const text = `It could not be saved to a file: ${m.why}`;
    if (!m.all || !this.open || !this.savedLine) return text;
    this.savedLine.textContent = text;
    return undefined;
  }
}

// --- files dropped on the page, folders with all that is in them ---
const readAll = async (dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> => {
  const reader = dir.createReader();
  const all: FileSystemEntry[] = [];
  for (;;) {
    const some = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
    if (some.length === 0) return all;
    all.push(...some);
  }
};

export async function dropped(data: DataTransfer, most = MOST_FILES): Promise<Chosen[]> {
  // Entries are to be had only now, before the first wait
  const entries = [...data.items].filter((i) => i.kind === 'file').map((i) => i.webkitGetAsEntry?.() ?? i.getAsFile());
  const found: Chosen[] = [];
  const walk = async (e: FileSystemEntry | File | null): Promise<void> => {
    if (!e || found.length > most) return;
    if (e instanceof File) found.push({ path: e.name, file: e });
    else if (e.isFile) {
      const file = await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no));
      found.push({ path: e.fullPath.replace(/^\//, ''), file });
    } else for (const inside of await readAll(e as FileSystemDirectoryEntry)) await walk(inside);
  };
  for (const e of entries) await walk(e);
  return found;
}
