// The page's own questions over the game: one sentence and a button or two. The game gets no input
// until they are answered (main.ts).

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.textContent = text;
  if (className) e.className = className;
  return e;
}

export const plural = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** Whether one is open. */
export const asking = (): boolean => document.querySelector('.question') !== null;

/** Buttons with what each one means. `otherwise`: what Esc means, if it means anything. */
export function question<T>(text: string, buttons: [label: string, value: T][], otherwise?: T): Promise<T> {
  return new Promise((done) => {
    const box = element('div', '', 'question');
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', text);
    const answer = (value: T) => {
      box.remove();
      document.getElementById('game')?.focus();
      done(value);
    };
    box.addEventListener('keydown', (e) => {
      e.stopPropagation(); // the key that closes it is not for the game
      if (e.key === 'Escape' && otherwise !== undefined) answer(otherwise);
    });
    const row = element('div');
    for (const [label, value] of buttons) {
      const b = element('button', label);
      b.type = 'button';
      b.addEventListener('click', () => answer(value));
      row.append(b);
    }
    const body = element('div');
    body.append(element('p', text), row);
    box.append(body);
    document.body.append(box);
    row.querySelector('button')?.focus();
  });
}
