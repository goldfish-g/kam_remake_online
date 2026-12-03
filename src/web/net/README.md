# Web network transports

Same-named replacements for the game's LNet transport units (`src/net/*LNet.pas`). The web build
puts this folder ahead of `src/net` on the unit path, so `KM_NetClient`, `KM_NetServer`,
`KM_NetUDP` and `KM_HTTPClient` pick these up unchanged. Each keeps the public members of the
unit it replaces.

| Unit | Web behaviour |
|---|---|
| `KM_NetClientLNet` | WebSocket to the relay (work package P7.1). Until then, connecting fails with a message. |
| `KM_HTTPClientLNet` | `fetch` through the relay (P7.2). Until then, requests fail with a message. |
| `KM_NetServerLNet` | A page cannot accept connections, so starting a server raises, as LNet does when it cannot listen. |
| `KM_NetUDPLNet` | No LAN discovery in the browser: sending and listening do nothing. |
