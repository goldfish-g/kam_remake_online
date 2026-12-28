package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// echo is a game server that sends back what it gets.
func echo(t *testing.T) (host string, port int) {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			go func() { defer c.Close(); io.Copy(c, c) }()
		}
	}()
	return "127.0.0.1", l.Addr().(*net.TCPAddr).Port
}

func start(t *testing.T, o options) string {
	t.Helper()
	if o.perAddress == 0 {
		o.perAddress = 8
	}
	if o.rate == 0 {
		o.rate = 100 << 20
	}
	s := httptest.NewServer(newRelay(o).handler())
	t.Cleanup(s.Close)
	return s.URL
}

func dial(t *testing.T, at, host string, port int, header http.Header) (*websocket.Conn, error) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, at+"/connect?host="+host+"&port="+strconv.Itoa(port), &websocket.DialOptions{HTTPHeader: header})
	if err == nil {
		c.SetReadLimit(1 << 24)
		t.Cleanup(func() { c.CloseNow() })
	}
	return c, err
}

// closedWith waits until the relay closes the connection, and says with which code.
func closedWith(t *testing.T, c *websocket.Conn) websocket.StatusCode {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	for {
		if _, _, err := c.Read(ctx); err != nil {
			return websocket.CloseStatus(err)
		}
	}
}

// next is the next message of the server's, after what the relay says itself.
func next(ctx context.Context, c *websocket.Conn) ([]byte, error) {
	for {
		kind, b, err := c.Read(ctx)
		if err != nil || kind == websocket.MessageBinary {
			return b, err
		}
		if string(b) != "connected" {
			return nil, fmt.Errorf("the relay says %q", b)
		}
	}
}

func get(t *testing.T, at string) string {
	t.Helper()
	r, err := http.Get(at)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(r.Body)
	if r.StatusCode != 200 {
		return r.Status
	}
	return string(b)
}

func TestBytesGoBothWays(t *testing.T) {
	host, port := echo(t)
	at := start(t, options{own: []server{{"Ours", host, port}}})
	c, err := dial(t, at, host, port, nil)
	if err != nil {
		t.Fatal(err)
	}
	sent := make([]byte, 3<<20)
	rand.Read(sent)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	go func() {
		for rest := sent; len(rest) > 0; {
			n := min(len(rest), 60000)
			if c.Write(ctx, websocket.MessageBinary, rest[:n]) != nil {
				return
			}
			rest = rest[n:]
		}
	}()
	var got []byte
	for len(got) < len(sent) {
		b, err := next(ctx, c)
		if err != nil {
			t.Fatal(err)
		}
		got = append(got, b...)
	}
	if !bytes.Equal(got, sent) {
		t.Fatal("not what was sent")
	}
}

func TestOnlyListedServers(t *testing.T) {
	host, port := echo(t)
	_, other := echo(t)
	at := start(t, options{own: []server{{"Ours", host, port}}})
	for _, to := range []struct {
		host string
		port int
	}{{host, other}, {"localhost", port}, {"192.168.0.1", 80}, {"", port}, {"127.0.0.1%00", port}, {"[::1]", port}, {"127.1", port}, {host, 0}} {
		c, err := dial(t, at, to.host, to.port, nil)
		if err != nil {
			continue // not even answered
		}
		if code := closedWith(t, c); code != notAllowed {
			t.Errorf("%s:%d: %v", to.host, to.port, code)
		}
	}
}

func TestServerGone(t *testing.T) {
	l, _ := net.Listen("tcp", "127.0.0.1:0")
	port := l.Addr().(*net.TCPAddr).Port
	at := start(t, options{own: []server{{"Ours", "127.0.0.1", port}}})
	c, err := dial(t, at, "127.0.0.1", port, nil)
	if err != nil {
		t.Fatal(err)
	}
	s, _ := l.Accept()
	s.Close()
	if code := closedWith(t, c); code != websocket.StatusNormalClosure {
		t.Errorf("a server that closes: %v", code)
	}
	l.Close()
	if c, err = dial(t, at, "127.0.0.1", port, nil); err != nil {
		t.Fatal(err)
	}
	if code := closedWith(t, c); code != connectFailed {
		t.Errorf("a server that is not there: %v", code)
	}
}

func TestBrowserGone(t *testing.T) {
	l, _ := net.Listen("tcp", "127.0.0.1:0")
	defer l.Close()
	port := l.Addr().(*net.TCPAddr).Port
	at := start(t, options{own: []server{{"Ours", "127.0.0.1", port}}})
	c, err := dial(t, at, "127.0.0.1", port, nil)
	if err != nil {
		t.Fatal(err)
	}
	s, _ := l.Accept()
	c.CloseNow()
	s.SetReadDeadline(time.Now().Add(5 * time.Second))
	if _, err := s.Read(make([]byte, 1)); err != io.EOF {
		t.Errorf("the server's side is not closed: %v", err)
	}
	for i := 0; i < 50 && !strings.HasPrefix(get(t, at+"/health"), "ok 0"); i++ {
		time.Sleep(20 * time.Millisecond)
	}
	if got := get(t, at+"/health"); got != "ok 0\n" {
		t.Error(got)
	}
}

func TestOtherSites(t *testing.T) {
	host, port := echo(t)
	at := start(t, options{own: []server{{"Ours", host, port}}})
	if _, err := dial(t, at, host, port, http.Header{"Origin": {"https://elsewhere.example"}}); err == nil {
		t.Error("another site's page may connect")
	}
	if _, err := dial(t, at, host, port, http.Header{"Origin": {at}}); err != nil {
		t.Error(err)
	}
}

func TestWhoseConnection(t *testing.T) {
	host, port := echo(t)
	of := func(at, seen, browser string) string {
		c, err := dial(t, at, host, port, http.Header{"X-Forwarded-For": {seen}, "User-Agent": {browser}})
		if err != nil {
			t.Fatal(err)
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		c.Write(ctx, websocket.MessageBinary, []byte("game"))
		var got []byte
		for !bytes.HasSuffix(got, []byte("game")) {
			b, err := next(ctx, c)
			if err != nil {
				t.Fatal(err)
			}
			got = append(got, b...)
		}
		return strings.TrimSuffix(string(got), "game")
	}
	own := options{own: []server{{"Ours", host, port}}, tell: true, proxies: 2}
	at := start(t, own)
	const phone, laptop = "a phone's browser", "a laptop's"
	mark := of(at, "5.5.5.5, 10.0.0.1", phone)
	if len(mark) != 40 || !strings.HasPrefix(mark, "PLAYER ") || !strings.HasSuffix(mark, "\n") {
		t.Fatalf("the server reads 40 bytes: %q", mark)
	}
	if of(at, "5.5.5.5, 10.0.0.1", phone) != mark || of(at, "9.9.9.9, 5.5.5.5, 10.0.0.1", phone) != mark {
		t.Error("the same device, whatever it says itself")
	}
	if of(at, "5.5.5.5, 10.0.0.1", laptop) == mark || of(at, "6.6.6.6, 10.0.0.1", phone) == mark {
		t.Error("another device")
	}
	if of(at, "192.168.1.5", phone) == of(at, "192.168.1.6", phone) {
		t.Error("two at home, who come through one proxy alone")
	}
	if of(at, "2001:db8:1:2:aaaa::1, 10.0.0.1", phone) != of(at, "2001:db8:1:2:bbbb::7, 10.0.0.1", phone) {
		t.Error("the same house, another of its addresses")
	}
	if of(start(t, own), "5.5.5.5, 10.0.0.1", phone) == mark {
		t.Error("another start, another key")
	}
	own.tell = false
	if of(start(t, own), "5.5.5.5, 10.0.0.1", phone) != "" {
		t.Error("nothing is said unless it is asked for")
	}
}

func TestTooMany(t *testing.T) {
	host, port := echo(t)
	at := start(t, options{own: []server{{"Ours", host, port}}, perAddress: 2, proxies: 1})
	from := func(a string) *websocket.Conn {
		c, err := dial(t, at, host, port, http.Header{"X-Forwarded-For": {"1.2.3.4, " + a}})
		if err != nil {
			t.Fatal(err)
		}
		return c
	}
	talks := func(c *websocket.Conn) bool {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		c.Write(ctx, websocket.MessageBinary, []byte("x"))
		b, err := next(ctx, c)
		return err == nil && string(b) == "x"
	}
	if !talks(from("5.5.5.5")) || !talks(from("5.5.5.5")) {
		t.Fatal("two are allowed")
	}
	if code := closedWith(t, from("5.5.5.5")); code != tooMany {
		t.Errorf("the third: %v", code)
	}
	if !talks(from("6.6.6.6")) {
		t.Error("another player's first")
	}
}

func TestPace(t *testing.T) {
	p := &pace{rate: 1000}
	from := time.Now()
	p.wait(context.Background(), 2000) // two seconds' worth at once
	if time.Since(from) > 100*time.Millisecond {
		t.Error("waits too early")
	}
	p.wait(context.Background(), 300)
	if d := time.Since(from); d < 250*time.Millisecond || d > 2*time.Second {
		t.Errorf("300 bytes more took %v", d)
	}
}

func TestOwnList(t *testing.T) {
	at := start(t, options{own: []server{{"Ours, the first", "kmr-game", 56789}}, announcement: "Hello"})
	if got := get(t, at+"/master/serverquery.php?rev=a&coderev=b"); got != "Ours  the first,kmr-game,56789,1,Unix\n" {
		t.Errorf("%q", got)
	}
	if got := get(t, at+"/master/announcements.php?lang=eng"); got != "Hello" {
		t.Errorf("%q", got)
	}
	if got := get(t, at+"/master/maps.php?map=x"); got != "" {
		t.Errorf("%q", got)
	}
	if got := get(t, at+"/master/serveradd.php?name=x&port=1"); !strings.HasPrefix(got, "404") {
		t.Errorf("a server can be announced: %q", got)
	}
}

func TestMasterServer(t *testing.T) {
	host, port := echo(t)
	var asked []string
	m := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked = append(asked, r.URL.String())
		if strings.HasPrefix(r.URL.Path, "/serverquery.php") {
			io.WriteString(w, "Inside,"+host+","+strconv.Itoa(port)+",1,Unix\r\nBroken,line\r\n")
		}
	}))
	defer m.Close()
	at := start(t, options{master: m.URL})
	// Not on a list that was asked for yet
	c, err := dial(t, at, host, port, nil)
	if err != nil {
		t.Fatal(err)
	}
	if code := closedWith(t, c); code != notAllowed {
		t.Errorf("before the list: %v", code)
	}
	for range 3 {
		if got := get(t, at+"/master/serverquery.php?rev=r1&coderev=r2&evil=1"); !strings.HasPrefix(got, "Inside,") {
			t.Errorf("%q", got)
		}
	}
	if len(asked) != 1 || asked[0] != "/serverquery.php?coderev=r2&rev=r1" {
		t.Errorf("asked %q", asked)
	}
	// On the list, but in the relay's own network
	if c, err = dial(t, at, host, port, nil); err != nil {
		t.Fatal(err)
	}
	if code := closedWith(t, c); code != connectFailed {
		t.Errorf("an address inside: %v", code)
	}
}

func TestOpenInternet(t *testing.T) {
	for a, want := range map[string]bool{
		"8.8.8.8": true, "2606:4700::1": true,
		"127.0.0.1": false, "10.1.2.3": false, "172.17.0.1": false, "192.168.1.1": false, "169.254.169.254": false, "100.64.0.1": false, "0.0.0.0": false,
		"255.255.255.255": false, "224.0.0.1": false, "::1": false, "::": false, "fe80::1": false, "fc00::1": false, "::ffff:192.168.1.1": false,
		"64:ff9b::c0a8:801": false, "2002:c0a8:801::1": false,
	} {
		if got := isOpenInternet(netip.MustParseAddr(a)); got != want {
			t.Errorf("%s: %v", a, got)
		}
	}
}

func TestParseServers(t *testing.T) {
	got, err := parseServers("Our server=kmr-game:56789, Second=[::1]:80,")
	if err != nil || len(got) != 2 || got[0] != (server{"Our server", "kmr-game", 56789}) || got[1].host != "::1" {
		t.Error(got, err)
	}
	for _, bad := range []string{"x", "x=y", "x=y:0", "x=y:70000", "x=:1"} {
		if _, err := parseServers(bad); err == nil {
			t.Error(bad)
		}
	}
}
