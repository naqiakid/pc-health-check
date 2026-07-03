//! A tiny local forward proxy used purely for domain-level ad/tracker blocking.
//!
//! Tauri's cross-platform `on_web_resource_request` hook only fires for the app's
//! own bundled assets, not for the arbitrary external sites a browser tab loads, so
//! there's no supported way to intercept a tab's real network requests directly.
//! Instead each tab webview is pointed at this local proxy via `WebviewBuilder::proxy_url`.
//!
//! For HTTPS, we never decrypt anything: a CONNECT request's `host:port` is visible
//! in plaintext before any TLS handshake, so we can allow/deny by hostname and then
//! just splice bytes between the client and the upstream server. For plain HTTP we
//! do a best-effort single-request relay (most traffic today is HTTPS anyway).
//!
//! The proxy binds to 127.0.0.1 only -- it's reachable from other local processes,
//! same as any localhost dev server, but never from the network.

use std::io::{self, BufRead, BufReader, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use crate::blocklist::is_blocked_host;

const FORBIDDEN: &[u8] = b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
const BAD_GATEWAY: &[u8] = b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";

/// Starts the proxy on an OS-assigned loopback port and returns that port.
pub fn spawn(enabled: Arc<AtomicBool>) -> io::Result<u16> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let port = listener.local_addr()?.port();

    thread::spawn(move || {
        for incoming in listener.incoming() {
            let Ok(stream) = incoming else { continue };
            let enabled = enabled.clone();
            thread::spawn(move || {
                let _ = handle_connection(stream, &enabled);
            });
        }
    });

    Ok(port)
}

fn handle_connection(client: TcpStream, enabled: &AtomicBool) -> io::Result<()> {
    client.set_nodelay(true).ok();
    client.set_read_timeout(Some(Duration::from_secs(30))).ok();

    let mut reader = BufReader::new(client.try_clone()?);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line)? == 0 {
        return Ok(());
    }
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let target = parts.next().unwrap_or("").to_string();

    let mut headers = Vec::new();
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 {
            break;
        }
        if line == "\r\n" || line == "\n" || line.is_empty() {
            break;
        }
        headers.push(line);
    }

    let leftover = reader.buffer().to_vec();
    let client = reader.into_inner();

    if method.eq_ignore_ascii_case("CONNECT") {
        handle_connect(client, &target, &leftover, enabled)
    } else if !method.is_empty() {
        handle_plain(client, &method, &target, &headers, &leftover, enabled)
    } else {
        Ok(())
    }
}

fn handle_connect(
    mut client: TcpStream,
    target: &str,
    leftover: &[u8],
    enabled: &AtomicBool,
) -> io::Result<()> {
    let host = target.rsplit_once(':').map(|(h, _)| h).unwrap_or(target);

    if enabled.load(Ordering::Relaxed) && is_blocked_host(host) {
        let _ = client.write_all(FORBIDDEN);
        return Ok(());
    }

    let mut upstream = match TcpStream::connect(target) {
        Ok(s) => s,
        Err(_) => {
            let _ = client.write_all(BAD_GATEWAY);
            return Ok(());
        }
    };
    upstream.set_nodelay(true).ok();

    client.write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")?;
    if !leftover.is_empty() {
        upstream.write_all(leftover)?;
    }

    relay(client, upstream)
}

fn handle_plain(
    mut client: TcpStream,
    method: &str,
    target: &str,
    headers: &[String],
    leftover: &[u8],
    enabled: &AtomicBool,
) -> io::Result<()> {
    let host_header = headers.iter().find_map(|h| {
        let (k, v) = h.split_once(':')?;
        k.trim()
            .eq_ignore_ascii_case("host")
            .then(|| v.trim().to_string())
    });

    let (host, port, path) = if let Some(rest) = target.strip_prefix("http://") {
        let (hostport, path) = rest
            .split_once('/')
            .map(|(h, p)| (h, format!("/{p}")))
            .unwrap_or((rest, "/".to_string()));
        let (h, p) = hostport
            .split_once(':')
            .map(|(h, p)| (h.to_string(), p.parse().unwrap_or(80)))
            .unwrap_or((hostport.to_string(), 80));
        (h, p, path)
    } else {
        let raw_host = host_header.unwrap_or_default();
        let (h, p) = raw_host
            .split_once(':')
            .map(|(h, p)| (h.to_string(), p.parse().unwrap_or(80)))
            .unwrap_or((raw_host, 80));
        (h, p, target.to_string())
    };

    if host.is_empty() {
        let _ = client.write_all(BAD_GATEWAY);
        return Ok(());
    }

    if enabled.load(Ordering::Relaxed) && is_blocked_host(&host) {
        let _ = client.write_all(FORBIDDEN);
        return Ok(());
    }

    let mut upstream = match TcpStream::connect((host.as_str(), port)) {
        Ok(s) => s,
        Err(_) => {
            let _ = client.write_all(BAD_GATEWAY);
            return Ok(());
        }
    };
    upstream.set_nodelay(true).ok();

    upstream.write_all(format!("{method} {path} HTTP/1.1\r\n").as_bytes())?;
    for header in headers {
        if header.to_ascii_lowercase().starts_with("proxy-connection") {
            continue;
        }
        upstream.write_all(header.as_bytes())?;
    }
    upstream.write_all(b"\r\n")?;
    if !leftover.is_empty() {
        upstream.write_all(leftover)?;
    }

    relay(client, upstream)
}

/// Bidirectionally copies bytes between the two streams until either side closes.
fn relay(client: TcpStream, upstream: TcpStream) -> io::Result<()> {
    let mut client_to_upstream = (client.try_clone()?, upstream.try_clone()?);
    let handle = thread::spawn(move || {
        let (mut r, mut w) = (&mut client_to_upstream.0, &mut client_to_upstream.1);
        let _ = io::copy(&mut r, &mut w);
        let _ = w.shutdown(Shutdown::Both);
    });

    let mut upstream_reader = upstream;
    let mut client_writer = client;
    let _ = io::copy(&mut upstream_reader, &mut client_writer);
    let _ = client_writer.shutdown(Shutdown::Both);
    let _ = handle.join();
    Ok(())
}
