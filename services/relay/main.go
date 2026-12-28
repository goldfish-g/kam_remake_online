// The relay between browsers, which speak only WebSocket, and game servers, which speak only TCP
// (Docs/WebPort/DESIGN.md 9.2 and 9.3).
//
//	/connect?host=<name>&port=<n>   a WebSocket: "connected" as text once the server is there, then its bytes and ours
//	/master/serverquery.php         the list of servers, one per line: name,address,port,dedicated,os
//	/master/announcements.php       what the game shows beside the list
//	/master/maps.php                the game says which map is played
//	/health                         "ok", and how many are connected
//
// It connects to the servers it was started with (-servers) and, only if it was given a master server
// (-master), to those on that server's list. Whatever else is asked for is refused before anything
// is looked up. A server from the list must have an address of the open internet: a list cannot
// lead into the network the relay stands in.
package main

import (
	"flag"
	"log"
	"net/http"
	"os"
	"strings"
	"time"
)

func main() {
	listen := flag.String("listen", ":8080", "address to listen on")
	servers := flag.String("servers", "", "servers of our own: name=host:port, separated by commas")
	master := flag.String("master", "", "address of a master server whose servers may be reached too; none if empty")
	announcement := flag.String("announcement", "", "a file with what the game shows beside the list of servers, if there is no master server")
	tell := flag.Bool("tell", false, "tell our own servers who a connection belongs to, by a mark that says nothing else (KMR_RELAYED there)")
	proxies := flag.Int("proxies", 0, "how many proxies of our own stand before the relay and add to X-Forwarded-For")
	perAddress := flag.Int("connections", 64, "connections at once for each address of a player")
	rate := flag.Int("rate", 512, "KB a second, each way, for each connection")
	flag.Parse()

	own, err := parseServers(*servers)
	if err != nil {
		log.Fatal(err)
	}
	text := ""
	if *announcement != "" {
		b, err := os.ReadFile(*announcement)
		if err != nil {
			log.Fatal(err)
		}
		text = string(b)
	}
	r := newRelay(options{own: own, master: strings.TrimSuffix(*master, "/"), announcement: text, tell: *tell, proxies: *proxies, perAddress: *perAddress, rate: *rate * 1024})
	s := &http.Server{Addr: *listen, Handler: r.handler(), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: time.Minute, MaxHeaderBytes: 16 << 10}
	log.Printf("listening on %s; %d servers of our own; master server: %q", *listen, len(own), *master)
	log.Fatal(s.ListenAndServe())
}
