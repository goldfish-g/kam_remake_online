// Saves, replays and maps as files: what the player sees of it (Docs/WebPort/DESIGN.md 6.5; work
// package P6.6), which is as little as possible. The game's "Open from a file" (KM_WebFiles) opens
// the browser's own file window, and what was chosen, or dropped on the page, is then in the game's
// list, selected. There are words only when something would be replaced, or went wrong. The worker
// reads, checks and stores (web/worker/transfer.ts); names in the files are a stranger's, so they are
// only ever shown as text.
import type { Choice, Folder, Item, Kind, Refused } from '../worker/transfer.ts';
import { element, question } from './box.ts';

export type PlanItem = Omit<Item, 'files'>;
export interface Plan { id: number; items: PlanItem[]; refused: Refused[]; left: number }
/** What became of each: its name in the game, or why there is none. `shown`: the list on the screen has one of them. */
export interface Done { id: number; results: { name?: string; why?: string }[]; shown: boolean; online: boolean }
export interface Chosen { path: string; file: File }

export interface FilesHost {
  post(message: Record<string, unknown>): void;
  /** Before a question opens: keys and buttons held are released. */
  opening(): void;
  /** The browser's own file window opens, which may end full screen, or has closed. */
  picking(open: boolean): void;
  notice(text: string): void;
}

/** More than this is not a choice of saves and maps, but a folder dropped by mistake. */
const MOST_FILES = 20000;

/** What stands in the way of those that are here already, in one sentence. */
export function alreadyHere(items: PlanItem[]): string {
  const [one] = items;
  if (items.length > 1) return `${items.length} of these are already here.`;
  const [here, file] = [one.there?.saved, one.tells?.saved];
  if (here !== undefined && file !== undefined && here !== file) return `"${one.name}" is already here, and ${here > file ? 'newer' : 'older'}.`;
  return `"${one.name}" is already here.`;
}

export function furtherOn(items: PlanItem[]): string {
  const [one] = items;
  if (items.length > 1) return `You have played ${items.length} of these campaigns here as well.`;
  const [here, file] = [one.there?.open, one.tells?.open];
  if (here === undefined || here === file) return `You have played ${one.title} here as well.`;
  return `${one.title}: you are at mission ${here} here, and at mission ${file} in the file.`;
}

/** Why something is not in the game, in one sentence; nothing if all is well. */
export function wentWrong(refused: Refused[], taken: number): string | undefined {
  if (refused.length === 0) return taken > 0 ? undefined : 'There is nothing for the game in it.';
  const [{ name, why }] = refused;
  return `"${name}"${refused.length > 1 ? ` and ${refused.length - 1} more` : ''} could not be opened: ${why}.`;
}

/** Where it is, when the list on the screen does not show it. */
export function whereItIs(items: { folder: Folder; name: string }[], online = false): string {
  const maps = online ? 'Multiplayer' : 'Map Editor';
  const list = {
    Saves: 'Load Game', SavesMP: online ? 'Multiplayer' : 'Replay Viewer', SavesCMP: 'Campaigns', Maps: 'Play Single Map', MapsMP: maps, MapsDL: maps,
    Campaigns: 'Campaigns', Music: 'Options', 'Modding graphics': 'Options',
  }[items[0].folder];
  return items.length === 1 ? `"${items[0].name}" is under "${list}" now.` : `${items.length} things are in the game now.`;
}

export class Files {
  private host: FilesHost;
  private id = 0;
  private plan_: Plan | undefined;
  private input = element('input');
  private line: HTMLElement | undefined;
  private lineTimer = 0;

  constructor(host: FilesHost) {
    this.host = host;
    this.input.type = 'file';
    this.input.multiple = true;
    this.input.hidden = true;
    this.input.addEventListener('change', () => {
      this.host.picking(false);
      this.examine([...this.input.files ?? []].map((file) => ({ path: file.name, file })));
    });
    this.input.addEventListener('cancel', () => this.host.picking(false));
    document.body.append(this.input);
  }

  /** The browser's file window. It opens only soon after the player's press; the game may have kept
   *  them waiting for longer, and then another press is needed. */
  async pick(): Promise<void> {
    if (navigator.userActivation?.isActive === false) {
      this.host.opening();
      if (!await question('Choose the file to open.', [['Choose', true], ['Cancel', false]], false)) return;
    }
    this.host.picking(true);
    this.input.value = ''; // the same file again counts as a change
    this.input.click();
  }

  /** Says that something is going on, once it takes longer than a moment. */
  busy(text?: string): void {
    clearTimeout(this.lineTimer);
    this.line?.remove();
    this.line = undefined;
    if (text) this.lineTimer = window.setTimeout(() => {
      this.line = element('div', text, 'line');
      this.line.setAttribute('role', 'status');
      document.body.append(this.line);
    }, 700);
  }

  // --- files chosen or dropped ---
  examine(chosen: Chosen[]): void {
    if (chosen.length === 0) return;
    if (chosen.length > MOST_FILES) {
      this.host.notice(`These are more than ${MOST_FILES} files. Choose fewer.`);
      return;
    }
    this.busy('Opening...');
    this.host.post({ type: 'importFiles', id: ++this.id, files: chosen });
  }

  async plan(m: Plan): Promise<void> {
    if (m.id !== this.id) return;
    this.busy();
    // What nothing stands in the way of comes in. A map with the name of one of the game's own comes
    // in beside it, as those are never replaced; and the player is asked about the rest
    const choices = m.items.map((i): Choice => (i.state === 'game' ? 'both' : i.state === 'exists' ? 'skip' : 'bring'));
    const ask = async (kinds: Kind[], words: (items: PlanItem[]) => string, keep: [string, Choice]): Promise<void> => {
      const items = m.items.filter((i) => i.state === 'exists' && kinds.includes(i.kind));
      if (items.length === 0) return;
      this.host.opening();
      const choice = await question<Choice>(words(items), [keep, ['Replace', 'replace']], 'skip');
      m.items.forEach((item, i) => { if (items.includes(item)) choices[i] = choice; });
    };
    await ask(['save', 'map', 'music'], alreadyHere, ['Keep both', 'both']);
    await ask(['campaign', 'graphics'], alreadyHere, ['Keep mine', 'skip']); // there can be only one of these
    await ask(['progress'], furtherOn, ['Keep mine', 'skip']);
    if (m.id !== this.id) return;
    this.plan_ = m;
    if (choices.some((c) => c !== 'skip')) this.host.post({ type: 'importStore', id: m.id, choices });
    else this.done({ id: m.id, results: choices.map(() => ({})), shown: true });
  }

  done(m: Done): void {
    const plan = this.plan_;
    if (m.id !== this.id || !plan) return;
    this.plan_ = undefined;
    const failed = plan.items.flatMap(({ name }, i) => (m.results[i].why === undefined ? [] : [{ name, why: m.results[i].why! }]));
    const wrong = wentWrong([...failed, ...plan.refused], plan.items.length);
    if (wrong) this.host.notice(wrong);
    const here = plan.items.flatMap(({ kind, folder, title }, i) => (m.results[i].name === undefined ? [] : [{ folder, name: kind === 'progress' ? title : m.results[i].name! }]));
    if (here.length > 0 && !m.shown) this.host.notice(whereItIs(here, m.online));
  }

  // --- out ---
  /** Takes something of the player's own out of the game, which may be the only copy there is. */
  async remove(path: string): Promise<void> {
    this.host.opening();
    if (await question(`Remove "${path.split('/').filter((p) => p !== '').pop()}"?`, [['Remove', true], ['Cancel', false]], false))
      this.host.post({ type: 'remove', path });
  }

  /** Hands a file to the browser, which saves it as it saves any other. */
  download(m: { name: string; blob: Blob }): void {
    this.busy();
    const a = element('a');
    a.href = URL.createObjectURL(m.blob);
    a.download = m.name;
    a.hidden = true;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 600000);
  }

  downloadFailed(m: { why: string }): void {
    this.busy();
    this.host.notice(`It could not be saved: ${m.why}.`);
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
