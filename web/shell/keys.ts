// KeyboardEvent.code (the physical key) to the Windows virtual-key codes the game uses
// (Docs/WebPort/DESIGN.md 10). Keys left out are not passed to the game.
export const KEY_CODES: Record<string, number> = {
  Backspace: 8, Tab: 9, Enter: 13, NumpadEnter: 13, ShiftLeft: 16, ShiftRight: 16,
  ControlLeft: 17, ControlRight: 17, AltLeft: 18, AltRight: 18, Pause: 19, CapsLock: 20,
  Escape: 27, Space: 32, PageUp: 33, PageDown: 34, End: 35, Home: 36,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, PrintScreen: 44, Insert: 45, Delete: 46,
  Numpad0: 96, Numpad1: 97, Numpad2: 98, Numpad3: 99, Numpad4: 100, Numpad5: 101, Numpad6: 102,
  Numpad7: 103, Numpad8: 104, Numpad9: 105, NumpadMultiply: 106, NumpadAdd: 107,
  NumpadSubtract: 109, NumpadDecimal: 110, NumpadDivide: 111,
  // The game's music keys, as Windows numbers them
  AudioVolumeMute: 173, AudioVolumeDown: 174, AudioVolumeUp: 175,
  MediaTrackNext: 176, MediaTrackPrevious: 177, MediaStop: 178, MediaPlayPause: 179,
  Semicolon: 186, Equal: 187, Comma: 188, Minus: 189, Period: 190, Slash: 191, Backquote: 192,
  BracketLeft: 219, Backslash: 220, BracketRight: 221, Quote: 222, IntlBackslash: 226,
};
for (let i = 0; i < 26; i++) KEY_CODES[`Key${String.fromCharCode(65 + i)}`] = 65 + i;
for (let i = 0; i < 10; i++) KEY_CODES[`Digit${i}`] = 48 + i;
for (let i = 1; i <= 12; i++) KEY_CODES[`F${i}`] = 111 + i;

/**
 * Keys the browser keeps while the game has focus (trial T7 item b): F11 and F12 (full screen, its
 * tools), and Ctrl+R or Ctrl+F5 to reload. F5 alone is the game's normal speed, and the map
 * editor's fifth menu. The rest are the game's, but for the few a browser never gives up
 * (Ctrl+N, Ctrl+T, Ctrl+W, Ctrl+Tab), which the game does not use.
 */
export const isBrowserKey = (e: { code: string; ctrlKey: boolean; metaKey: boolean }): boolean =>
  e.code === 'F11' || e.code === 'F12' || ((e.ctrlKey || e.metaKey) && (e.code === 'KeyR' || e.code === 'F5'));
