# Web network transports

Same-named replacements for the game's LNet transport units (`src/net/*LNet.pas`). The web build
puts this folder ahead of `src/net` on the unit path, so `KM_NetClient`, `KM_NetServer`,
`KM_NetUDP` and `KM_HTTPClient` pick these up unchanged. Each keeps the public members of the
unit it replaces.

| Unit | Web behaviour |
|---|---|
| `KM_NetClientLNet` | A WebSocket to the relay (`Docs/WebPort/DESIGN.md` 9.1). What has arrived is asked for from `UpdateStateIdle`. |
| `KM_HTTPClientLNet` | `fetch` through the relay: of the address asked for, only the page and its question count. |
| `KM_NetServerLNet` | A page cannot accept connections, so starting a server raises, as LNet does when it cannot listen. |
| `KM_NetUDPLNet` | No LAN discovery in the browser: sending and listening do nothing. |

`KM_HostNet` holds the calls to the browser's side, `web/worker/net.ts`. A build without a browser has no
connections: there each one fails at once.
