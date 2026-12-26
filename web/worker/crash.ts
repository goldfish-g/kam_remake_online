// What is known when the game fails (Docs/WebPort/DESIGN.md 11, work package P6.10): the error, the
// Pascal functions it came from, and the end of the game's log. It becomes a file only when the player
// asks for it, and goes nowhere by itself.

/** The module comes without its functions' names, which would add a tenth to it (tools/build.sh). They
 *  are read when there is a stack trace to put them into. */
export function withNames(trace: string, symbols: string): string {
  const names = new Map(symbols.split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1)] as const));
  return trace.replace(/wasm-function\[(\d+)\]/g, (all, n) => (names.has(n) ? `${readable(names.get(n)!)} ${all}` : all));
}

/** KM_GAME$_$TKMGAME_$__$$_PLAYGAMETICK$$BOOLEAN is KM_GAME.TKMGAME.PLAYGAMETICK. */
export const readable = (name: string): string =>
  name.replace(/_\$__\$\$_|\$_\$|_\$\$_/g, '.').replace(/\$.*$/, '');

/** Where exceptions were raised. The module says so as each one is (KM_WebApp.NoteRaised), as it is too
 *  late when one arrives where it is reported; most are caught, so only the last few are kept. */
export class Raised {
  private last: { at: number; error: Error }[] = [];

  note(now: number): void {
    // Its text is made only when somebody reads it
    this.last.push({ at: now, error: new Error('raised') });
    if (this.last.length > 3) this.last.shift();
  }

  /** The newest first, none from long before. */
  traces(now: number): string[] {
    return this.last.filter((r) => now - r.at < 2000).map((r) => r.error.stack ?? '').reverse();
  }
}

export interface Fault {
  what: string;
  traces: string[];
  when: Date;
  /** Of the page and the browser: a line each. */
  about: string[];
}

const LOG_LINES = 200;

export function reportText(fault: Fault, log: string): string {
  const lines = log.trimEnd().split(/\r?\n/);
  return [
    `Knights and Merchants Remake in the browser: ${fault.when.toISOString()}`,
    ...fault.about,
    '',
    fault.what,
    ...fault.traces.flatMap((t) => ['', t.trimEnd()]),
    '',
    'The end of the game\'s log:',
    ...lines.slice(-LOG_LINES),
    '',
  ].join('\n');
}

/** 2026-12-25 14-03-59, for a file's name. */
export const stamp = (d: Date): string => d.toISOString().slice(0, 19).replace('T', ' ').replaceAll(':', '-');
