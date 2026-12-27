# The relay

A browser opens no TCP connections, and the game's servers speak nothing else. The relay stands between them: a WebSocket on one side, a TCP connection on the other, the game's own bytes unchanged in both directions. `Docs/WebPort/DESIGN.md` 9.2 and 9.3 say what it serves; `main.go` lists the addresses.

Where it leads:

- to the servers it was started with (`-servers "Name=host:port"`), and to nothing else unless it was given a master server;
- with `-master <address>` also to the servers on that master server's list, at the port listed there, and only if their address is one of the open internet. **This is off, and stays off until the project's owner has decided about playing with the desktop game's players.**

It announces nothing to anyone. It writes down no names and no messages, only how many connections there are and what it refused.

| Setting | Meaning | Otherwise |
|---|---|---|
| `-listen` | address it listens on | `:8080` |
| `-servers` | servers of our own, separated by commas | none |
| `-master` | master server whose servers may be reached too | none |
| `-announcement` | a text file, shown beside the list of servers | nothing |
| `-proxies` | how many proxies of our own stand before it; it takes the player's address from what they add to `X-Forwarded-For` | 0: the address that connects |
| `-connections` | connections at once for each address | 64 |
| `-rate` | KB a second, each way, for each connection | 512 |

`-proxies` has to be right. Too low, and all players count as one address, that of a proxy, and share its limit. Too high, and a player can write an address of their own choice.

`tools/multiplayer.sh` builds and starts it beside the game server, in a Docker network without a way out. The image is built only if the tests pass.
