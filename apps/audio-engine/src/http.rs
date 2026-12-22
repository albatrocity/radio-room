//! One small HTTP request at a time, for Bridge and the station. Blocking.

use anyhow::{bail, Context, Result};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::{Duration, Instant};

const MOST: u64 = 1_000_000;

/// Returns the body of a 200 answer. An error never includes `path`, which can hold the station password.
pub fn get(addr: SocketAddr, host: &str, path: &str, timeout: Duration) -> Result<String> {
    let deadline = Instant::now() + timeout;
    let mut stream = TcpStream::connect_timeout(&addr, timeout)?;
    stream.set_write_timeout(Some(timeout))?;
    // HTTP/1.0, so the reply is never sent in chunks. Shoutcast answers only what looks like a browser.
    let request =
        format!("GET {path} HTTP/1.0\r\nHost: {host}\r\nUser-Agent: Mozilla/5.0\r\nConnection: close\r\n\r\n");
    stream.write_all(request.as_bytes())?;
    let mut reply = Vec::new();
    let mut part = [0u8; 4096];
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() || reply.len() as u64 > MOST {
            bail!("the answer took too long");
        }
        stream.set_read_timeout(Some(left))?;
        match stream.read(&mut part)? {
            0 => break,
            n => reply.extend_from_slice(&part[..n]),
        }
    }
    body(&String::from_utf8_lossy(&reply)).map(str::to_string)
}

pub fn body(reply: &str) -> Result<&str> {
    let (head, body) = reply.split_once("\r\n\r\n").context("no reply")?;
    if head.split_whitespace().nth(1) != Some("200") {
        bail!("{}", head.lines().next().unwrap_or("no reply"));
    }
    Ok(body)
}

pub fn encode(text: &str) -> String {
    let mut out = String::new();
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.~".contains(&byte) {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_200_has_a_body() {
        assert_eq!(body("HTTP/1.0 200 OK\r\nA: b\r\n\r\nhi").unwrap(), "hi");
        assert!(body("HTTP/1.0 401 No\r\n\r\nhi").is_err());
        assert!(body("nonsense").is_err());
    }

    #[test]
    fn titles_survive_the_address() {
        assert_eq!(
            encode("Beyoncé & Jay|#1"),
            "Beyonc%C3%A9%20%26%20Jay%7C%231"
        );
    }
}
