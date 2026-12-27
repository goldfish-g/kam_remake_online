package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	listFresh          = 5 * time.Second
	listKept           = 6 * time.Hour // a server stays reachable this long after it was last on the list, for who comes back into a game
	announcementsFresh = 5 * time.Minute
	largestAnswer      = 1 << 20
)

// masterRoutes answers what the game asks a master server. Without one, the list holds our own
// servers. There is no way to announce a server: "serveradd.php" is not here.
func (r *relay) masterRoutes(mux *http.ServeMux) {
	text := func(w http.ResponseWriter) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
	}
	mux.HandleFunc("GET /master/serverquery.php", func(w http.ResponseWriter, req *http.Request) {
		text(w)
		for _, s := range r.own {
			// The game reads five values between commas
			fmt.Fprintf(w, "%s,%s,%d,1,Unix\n", strings.ReplaceAll(s.name, ",", " "), s.host, s.port)
		}
		list, err := r.list.servers(req.Context(), revisionsOf(req))
		if err != nil {
			log.Printf("master server: %v", err)
		}
		io.WriteString(w, list)
	})
	mux.HandleFunc("GET /master/announcements.php", func(w http.ResponseWriter, req *http.Request) {
		text(w)
		if r.list.address == "" {
			io.WriteString(w, r.announcement)
			return
		}
		q := revisionsOf(req)
		q.Set("lang", req.URL.Query().Get("lang"))
		answer, err := r.list.ask(req.Context(), "announcements.php", q, announcementsFresh)
		if err != nil {
			log.Printf("master server: %v", err)
		}
		io.WriteString(w, answer)
	})
	mux.HandleFunc("GET /master/maps.php", func(w http.ResponseWriter, req *http.Request) {
		text(w)
		if r.list.address == "" {
			return
		}
		q := revisionsOf(req)
		for _, name := range []string{"map", "mapcrc", "playercount"} {
			q.Set(name, req.URL.Query().Get(name))
		}
		if _, err := r.list.ask(req.Context(), "maps.php", q, 0); err != nil {
			log.Printf("master server: %v", err)
		}
	})
}

func revisionsOf(req *http.Request) url.Values {
	q := url.Values{}
	for _, name := range []string{"rev", "coderev"} {
		q.Set(name, req.URL.Query().Get(name))
	}
	return q
}

// masterList asks a master server and remembers its answers.
type masterList struct {
	address string
	client  *http.Client
	mu      sync.Mutex
	answers map[string]answer
	allowed map[string]time.Time // host:port, and until when
}

type answer struct {
	text string
	at   time.Time
}

func newMasterList(address string) *masterList {
	return &masterList{address: address, client: &http.Client{Timeout: 10 * time.Second}, answers: map[string]answer{}, allowed: map[string]time.Time{}}
}

func (m *masterList) ask(ctx context.Context, page string, q url.Values, fresh time.Duration) (string, error) {
	at := m.address + "/" + page + "?" + q.Encode()
	m.mu.Lock()
	known, ok := m.answers[at]
	m.mu.Unlock()
	if ok && time.Since(known.at) < fresh {
		return known.text, nil
	}
	req, err := http.NewRequestWithContext(ctx, "GET", at, nil)
	if err != nil {
		return "", err
	}
	res, err := m.client.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, largestAnswer))
	if err != nil {
		return "", err
	}
	if res.StatusCode != http.StatusOK {
		return "", fmt.Errorf("%s: %s", page, res.Status)
	}
	if fresh > 0 {
		m.mu.Lock()
		if len(m.answers) > 1000 { // anybody can ask with revisions and languages of their own
			clear(m.answers)
		}
		m.answers[at] = answer{string(body), time.Now()}
		m.mu.Unlock()
	}
	return string(body), nil
}

// servers returns the list as the game reads it. What is on it may be reached from then on.
func (m *masterList) servers(ctx context.Context, q url.Values) (string, error) {
	if m.address == "" {
		return "", nil
	}
	list, err := m.ask(ctx, "serverquery.php", q, listFresh)
	if err != nil {
		return "", err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	now := time.Now()
	for k, until := range m.allowed {
		if now.After(until) {
			delete(m.allowed, k)
		}
	}
	for _, line := range strings.Split(list, "\n") {
		part := strings.Split(strings.TrimSpace(line), ",")
		if len(part) != 5 {
			continue
		}
		if port, err := strconv.Atoi(part[2]); err == nil && port > 0 && port < 65536 {
			m.allowed[key(part[1], part[2])] = now.Add(listKept)
		}
	}
	return list, nil
}

func (m *masterList) has(_ context.Context, k string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	until, ok := m.allowed[k]
	return ok && time.Now().Before(until)
}

var errInside = errors.New("not an address of the open internet")

// onlyOpenInternet looks at the address that is really connected to, after the name was looked up.
func onlyOpenInternet(_, address string, _ syscall.RawConn) error {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return err
	}
	ip, err := netip.ParseAddr(host)
	if err != nil {
		return err
	}
	if !isOpenInternet(ip) {
		return errInside
	}
	return nil
}

var inside = func() (all []netip.Prefix) {
	for _, p := range []string{
		"0.0.0.0/8", "100.64.0.0/10", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "240.0.0.0/4",
		"64:ff9b::/96", "64:ff9b:1::/48", "100::/64", "2001::/23", "2001:db8::/32", "2002::/16", "fec0::/10",
	} {
		all = append(all, netip.MustParsePrefix(p))
	}
	return
}()

func isOpenInternet(ip netip.Addr) bool {
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.IsPrivate() {
		return false
	}
	for _, p := range inside {
		if p.Contains(ip) {
			return false
		}
	}
	return true
}
