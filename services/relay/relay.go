package main

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
)

// Close codes the game's page knows (web/worker/net.ts)
const (
	notAllowed    websocket.StatusCode = 4001
	connectFailed websocket.StatusCode = 4002
	tooMany       websocket.StatusCode = 4003
)

const (
	dialTimeout  = 8 * time.Second
	pingEvery    = 20 * time.Second
	writeTimeout = 20 * time.Second
	largestFrame = 1 << 20 // the game sends at most 64 KB at once
)

type server struct {
	name, host string
	port       int
}

func (s server) key() string { return key(s.host, strconv.Itoa(s.port)) }

func key(host, port string) string { return strings.ToLower(host) + ":" + port }

// parseServers reads "Name=host:port,Name=host:port".
func parseServers(list string) ([]server, error) {
	var all []server
	for _, one := range strings.Split(list, ",") {
		if one = strings.TrimSpace(one); one == "" {
			continue
		}
		name, at, ok := strings.Cut(one, "=")
		host, port, err := net.SplitHostPort(at)
		n, bad := strconv.Atoi(port)
		if !ok || err != nil || bad != nil || n < 1 || n > 65535 || host == "" {
			return nil, fmt.Errorf("not a server: %q (name=host:port)", one)
		}
		all = append(all, server{name, host, n})
	}
	return all, nil
}

type options struct {
	own          []server
	master       string
	announcement string
	tell         bool
	proxies      int
	perAddress   int
	rate         int
}

type relay struct {
	options
	key       []byte // for the marks (whose); nowhere but here, and another after every start
	list      *masterList
	open      atomic.Int64
	mu        sync.Mutex
	connected map[string]int
}

func newRelay(o options) *relay {
	key := make([]byte, 32)
	rand.Read(key)
	return &relay{options: o, key: key, list: newMasterList(o.master), connected: map[string]int{}}
}

func (r *relay) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) { fmt.Fprintf(w, "ok %d\n", r.open.Load()) })
	mux.HandleFunc("GET /connect", r.connect)
	r.masterRoutes(mux)
	return mux
}

// address is the player's: what the outermost proxy of our own saw, as anybody can send the header.
func (r *relay) address(req *http.Request) string {
	host, _, err := net.SplitHostPort(req.RemoteAddr)
	if err != nil {
		host = req.RemoteAddr
	}
	if r.proxies == 0 {
		return host
	}
	// Fewer than there are proxies: somebody at home, who has not come through all of them
	seen := strings.Split(strings.Join(req.Header.Values("X-Forwarded-For"), ","), ",")
	if one := strings.TrimSpace(seen[max(len(seen)-r.proxies, 0)]); one != "" {
		return one
	}
	return host
}

// whose is the mark of a player's device: the same for each of its connections until the relay is started anew. A ban
// from a room goes by it, as the game server sees all players come from the relay's address. It is made of the
// address and of what the browser calls itself, and neither can be read or guessed from it without the key.
func (r *relay) whose(address string, req *http.Request) string {
	// A device changes the second half of an IPv6 address as it likes; the first is the household's
	if ip, err := netip.ParseAddr(address); err == nil && ip.Unmap().Is6() {
		home, _ := ip.WithZone("").Prefix(64)
		address = home.String()
	}
	h := hmac.New(sha256.New, r.key)
	fmt.Fprintf(h, "%s\n%s", address, req.UserAgent())
	return hex.EncodeToString(h.Sum(nil)[:16])
}

func (r *relay) enter(address string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.connected[address] >= r.perAddress {
		return false
	}
	r.connected[address]++
	r.open.Add(1)
	return true
}

func (r *relay) leave(address string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.connected[address]--; r.connected[address] <= 0 {
		delete(r.connected, address)
	}
	r.open.Add(-1)
}

// dialer returns what may connect to this server, or nil if it is none of those that may be reached; and whether the
// server is one of our own.
func (r *relay) dialer(ctx context.Context, host, port string) (*net.Dialer, bool) {
	for _, s := range r.own {
		if s.key() == key(host, port) {
			return &net.Dialer{Timeout: dialTimeout}, true
		}
	}
	if r.list.has(ctx, key(host, port)) {
		return &net.Dialer{Timeout: dialTimeout, Control: onlyOpenInternet}, false
	}
	return nil, false
}

func (r *relay) connect(w http.ResponseWriter, req *http.Request) {
	address := r.address(req)
	// Only pages of the relay's own address: Accept compares Origin with Host
	ws, err := websocket.Accept(w, req, &websocket.AcceptOptions{CompressionMode: websocket.CompressionDisabled})
	if err != nil {
		return // it has answered
	}
	defer ws.CloseNow()
	ws.SetReadLimit(largestFrame)
	if !r.enter(address) {
		ws.Close(tooMany, "too many connections")
		return
	}
	defer r.leave(address)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	host, port := req.URL.Query().Get("host"), req.URL.Query().Get("port")
	dialer, own := r.dialer(ctx, host, port)
	if dialer == nil {
		log.Printf("refused: %q port %q", host, port)
		ws.Close(notAllowed, "this server cannot be reached from here")
		return
	}
	tcp, err := dialer.DialContext(ctx, "tcp", net.JoinHostPort(host, port))
	if err != nil {
		log.Printf("%s:%s: %v", host, port, err)
		ws.Close(connectFailed, "the server does not answer")
		return
	}
	defer tcp.Close() // Go sets TCP_NODELAY by itself
	if own && r.tell {
		if _, err := fmt.Fprintf(tcp, "PLAYER %s\n", r.whose(address, req)); err != nil {
			return
		}
	}
	// The browser sees the WebSocket open before the server has answered: this tells it
	if err := ws.Write(ctx, websocket.MessageText, []byte("connected")); err != nil {
		return
	}

	from := time.Now()
	ended := make(chan error, 3)
	var up, down atomic.Int64
	go func() { ended <- toServer(ctx, ws, tcp, &pace{rate: r.rate}, &up) }()
	go func() { ended <- toBrowser(ctx, tcp, ws, &pace{rate: r.rate}, &down) }()
	go func() { ended <- keepAlive(ctx, ws) }()
	err = <-ended
	if errors.Is(err, io.EOF) {
		ws.Close(websocket.StatusNormalClosure, "")
	}
	log.Printf("%s:%s: %.0f s, %d KB to it, %d KB from it", host, port, time.Since(from).Seconds(), up.Load()/1024, down.Load()/1024)
}

func toServer(ctx context.Context, ws *websocket.Conn, tcp net.Conn, p *pace, sum *atomic.Int64) error {
	for {
		kind, data, err := ws.Read(ctx)
		if err != nil {
			return err
		}
		if kind != websocket.MessageBinary {
			return errors.New("not binary")
		}
		if err := p.wait(ctx, len(data)); err != nil {
			return err
		}
		tcp.SetWriteDeadline(time.Now().Add(writeTimeout))
		if _, err := tcp.Write(data); err != nil {
			return err
		}
		sum.Add(int64(len(data)))
	}
}

func toBrowser(ctx context.Context, tcp net.Conn, ws *websocket.Conn, p *pace, sum *atomic.Int64) error {
	buffer := make([]byte, 32<<10)
	for {
		n, err := tcp.Read(buffer)
		if n > 0 {
			if err := p.wait(ctx, n); err != nil {
				return err
			}
			c, cancel := context.WithTimeout(ctx, writeTimeout)
			sent := ws.Write(c, websocket.MessageBinary, buffer[:n])
			cancel()
			if sent != nil {
				return sent
			}
			sum.Add(int64(n))
		}
		if err != nil {
			return err // io.EOF: the server has closed
		}
	}
}

// keepAlive finds out when a browser is gone without a word, and keeps proxies from closing a quiet line.
func keepAlive(ctx context.Context, ws *websocket.Conn) error {
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(pingEvery):
		}
		c, cancel := context.WithTimeout(ctx, 2*pingEvery)
		err := ws.Ping(c)
		cancel()
		if err != nil {
			return err
		}
	}
}

// pace holds a connection to its bytes a second; two seconds' worth may come at once.
type pace struct {
	rate int
	free time.Time
}

func (p *pace) wait(ctx context.Context, n int) error {
	now := time.Now()
	if p.free.Before(now.Add(-2 * time.Second)) {
		p.free = now.Add(-2 * time.Second)
	}
	p.free = p.free.Add(time.Duration(float64(n) / float64(p.rate) * float64(time.Second)))
	if early := p.free.Sub(now); early > 0 {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(early):
		}
	}
	return nil
}
