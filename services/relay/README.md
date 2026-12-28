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
| `-tell` | our own servers get a mark of the player's device first (below) | they get the player's bytes alone |
| `-proxies` | how many proxies of our own stand before it; it takes the player's address from what they add to `X-Forwarded-For` | 0: the address that connects |
| `-connections` | connections at once for each address | 64 |
| `-rate` | KB a second, each way, for each connection | 512 |

`-proxies` has to be right. Too low, and all players count as one address, that of a proxy, and share its limit. Too high, and a player can write an address of their own choice.

## Whom a ban meets

A game server bans a player from a room by the address, and all players come to it from the relay's. So with `-tell` the relay begins each connection to a server of our own with a line of 40 bytes, `PLAYER <mark>`, and a server started with `KMR_RELAYED=1` goes by that instead of the address (`src/net/KM_NetServerLNet.pas`).

The mark is a keyed hash of the player's address and of what the browser calls itself (`User-Agent`). The relay draws the key at its start and has it in memory alone, so nobody can go back from a mark to an address, and after a new start all marks are others. Nothing is written down. The server forgets the marks it has banned when the room is empty.

- Two devices in one house are told apart if their browsers call themselves differently. Two phones of the same kind with the same browser are not: a ban meets both.
- Whoever changes the browser or the line gets another mark. In the desktop game a new address does the same.

## The way in

Browsers do not speak to the relay themselves but to the site's server (`tests/bench/web/server.ts`, started with `RELAY`). It hands on two things, and nothing else:

- `relay/health` and `relay/master/...`, pages like all others of the site;
- `play?pass=<pass>&host=<name>&port=<n>`, a WebSocket, as `/connect` here. The page asks for the pass at `relay/pass` right before it connects. A pass is random, good for one connection, and for a minute.

A WebSocket without a good pass, or from a page of another site, gets the same short 404 whatever was wrong. Neither the relay nor the game server hears of it, and the site's log has one line a minute with their number.

This is for sites behind a proxy that asks for a password: Safari sends none with a WebSocket. The proxy leaves `/play` alone open, and the page, which gives out the passes, stays behind the password. All browsers come in this way. In nginx, in the `server` block of the site:

```nginx
location = /play {
    auth_basic off;
    access_log off;
    limit_req zone=kmr_play burst=30 nodelay;
    limit_req_status 404;
    limit_req_log_level info;
    client_max_body_size 1k;
    if ($request_method != GET) { return 404; }
    if ($http_upgrade !~* "^websocket$") { return 404; }

    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header Authorization "";
    proxy_read_timeout 120s;
    proxy_send_timeout 120s;
    proxy_pass http://<the site's server>/play$is_args$args;
}
```

and outside of it, in the `http` block, what one address may ask for: `limit_req_zone $binary_remote_addr zone=kmr_play:1m rate=5r/s;`

- `= /play` and the fixed address in `proxy_pass` belong together: however a request spells the path, the server is asked for `/play` and nothing else.
- The site's server has to be the one that demands the pass **before** the proxy is opened.

`tools/multiplayer.sh` builds and starts it beside the game server, in a Docker network without a way out. The image is built only if the tests pass.
