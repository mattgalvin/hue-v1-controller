// Command hue-v1-controller serves a local web page for managing an original
// (v1) Philips Hue bridge.
package main

import (
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"time"

	"github.com/mattgalvin/hue-v1-controller/internal/env"
	"github.com/mattgalvin/hue-v1-controller/internal/hue"
	"github.com/mattgalvin/hue-v1-controller/internal/server"
)

func main() {
	log.SetFlags(0)
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	if err := env.Load(".env"); err != nil {
		return err
	}
	defaultPort := os.Getenv("PORT")
	if defaultPort == "" {
		defaultPort = "8080"
	}
	port := flag.String("port", defaultPort, "port for the local web page")
	flag.Parse()

	ip, key := os.Getenv("HUE_BRIDGE_IP"), os.Getenv("HUE_API_KEY")
	if ip == "" || key == "" {
		return fmt.Errorf("HUE_BRIDGE_IP and HUE_API_KEY must be set: copy .env.example to .env and fill it in, then run from that folder")
	}

	ln, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", *port))
	if err != nil {
		return err
	}
	log.Printf("Hue controller for bridge %s: open http://localhost:%s (Ctrl+C to stop)", ip, *port)
	srv := &http.Server{Handler: server.New(hue.New(ip, key)), ReadHeaderTimeout: 5 * time.Second}
	return srv.Serve(ln)
}
