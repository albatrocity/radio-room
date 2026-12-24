//! Talks to a Shoutcast 2 server: the source login, track titles, and the public stats page.
//!
//! The source login is the older Shoutcast 1 one, on the port after the main one. It needs only the
//! password. Everything else is HTTP on the main port. The password is sent unencrypted in both, and
//! in the address of a title request, so no address or request here may be logged.

use crate::http;
use anyhow::{Context, Result};
use serde::Deserialize;
use std::io::{ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const TIMEOUT: Duration = Duration::from_secs(3);
/// What the encoder sends, in kbps.
pub const BITRATE: u32 = 256;
/// Small, so a server that stops reading is noticed before much audio is lost.
const SEND_BUFFER: libc::c_int = 64 * 1024;

pub struct Station {
    pub host: String,
    pub port: u16,
    password: String,
    /// What listeners' players show as the station.
    name: String,
    /// Looking up a name can hang while the network is down, so a known address is used first.
    known: Mutex<Option<SocketAddr>>,
}

#[derive(Debug, PartialEq)]
pub enum LoginError {
    Unreachable(String),
    /// The server's own words.
    Refused(String),
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Stats {
    pub on_air: bool,
    pub listeners: u32,
    pub title: String,
}

impl Station {
    pub fn new(host: &str, port: u16, password: &str, name: &str) -> Result<Self, String> {
        let host = host.trim();
        if host.is_empty() || host.contains(|c: char| c.is_whitespace() || c == '/') {
            return Err("the station address is not valid".into());
        }
        if port == 0 || port == u16::MAX {
            return Err("the station port is not valid".into());
        }
        // A line break would end the login early.
        if password.is_empty() || password.contains(char::is_control) {
            return Err("the station password is missing or not valid".into());
        }
        Ok(Self {
            host: host.into(),
            port,
            password: password.into(),
            name: name
                .chars()
                .map(|c| if c.is_control() { ' ' } else { c })
                .collect(),
            known: Mutex::new(None),
        })
    }

    /// Forget the address, so the next call looks the name up again.
    pub fn look_up_again(&self) {
        *self.known.lock().unwrap() = None;
    }

    fn address(&self) -> Result<SocketAddr> {
        if let Some(known) = *self.known.lock().unwrap() {
            return Ok(known);
        }
        let found: Vec<_> = (self.host.as_str(), self.port).to_socket_addrs()?.collect();
        // Source servers rarely listen on IPv6, even when the name has such an address.
        let addr = found
            .iter()
            .find(|a| a.is_ipv4())
            .or(found.first())
            .context("no address")?;
        *self.known.lock().unwrap() = Some(*addr);
        Ok(*addr)
    }

    pub fn log_in(&self) -> Result<TcpStream, LoginError> {
        let mut stream = self.enter()?;
        self.describe(&mut stream)
            .map_err(|e| LoginError::Unreachable(e.to_string()))?;
        Ok(stream)
    }

    /// Whether the password is accepted. It hangs up before saying what it would send, so no show starts.
    pub fn check_login(&self) -> Result<(), LoginError> {
        self.enter().map(abandon)
    }

    fn enter(&self) -> Result<TcpStream, LoginError> {
        let unreachable = |e: &dyn std::fmt::Display| LoginError::Unreachable(e.to_string());
        let mut addr = self.address().map_err(|e| unreachable(&e))?;
        addr.set_port(self.port + 1);
        let mut stream = TcpStream::connect_timeout(&addr, TIMEOUT).map_err(|e| unreachable(&e))?;
        let reply = self.greet(&mut stream).map_err(|e| unreachable(&e))?;
        if !reply.starts_with("OK") {
            let words: String = reply.chars().filter(|c| !c.is_control()).take(80).collect();
            // A server that repeats what it was sent must not put the password in the log.
            return Err(LoginError::Refused(words.replace(&self.password, "…")));
        }
        Ok(stream)
    }

    /// Send the password and return the first line of the answer.
    fn greet(&self, stream: &mut TcpStream) -> std::io::Result<String> {
        let deadline = Instant::now() + TIMEOUT;
        stream.set_nodelay(true)?;
        set_option(stream, libc::SO_SNDBUF, &SEND_BUFFER)?;
        stream.set_write_timeout(Some(TIMEOUT))?;
        stream.write_all(format!("{}\r\n", self.password).as_bytes())?;
        let mut reply = Vec::new();
        let mut part = [0u8; 256];
        while !reply.contains(&b'\n') && reply.len() < 1024 {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err(ErrorKind::TimedOut.into());
            }
            stream.set_read_timeout(Some(left))?;
            match stream.read(&mut part)? {
                0 if reply.is_empty() => return Err(ErrorKind::UnexpectedEof.into()),
                0 => break,
                n => reply.extend_from_slice(&part[..n]),
            }
        }
        let text = String::from_utf8_lossy(&reply);
        Ok(text.lines().next().unwrap_or("").trim().to_string())
    }

    fn describe(&self, stream: &mut TcpStream) -> std::io::Result<()> {
        let head = format!(
            "icy-name:{}\r\nicy-pub:0\r\nicy-br:{BITRATE}\r\ncontent-type:audio/mpeg\r\n\r\n",
            self.name
        );
        stream.write_all(head.as_bytes())
    }

    /// Any error is described without the address it was sent to.
    pub fn send_title(&self, title: &str) -> Result<()> {
        let path = format!(
            "/admin.cgi?sid=1&mode=updinfo&pass={}&song={}",
            http::encode(&self.password),
            http::encode(title)
        );
        http::get(self.address()?, &self.host, &path, TIMEOUT).map(|_| ())
    }

    pub fn stats(&self) -> Result<Stats> {
        let page = http::get(self.address()?, &self.host, "/stats?sid=1&json=1", TIMEOUT)?;
        parse_stats(&page)
    }
}

fn parse_stats(page: &str) -> Result<Stats> {
    #[derive(Deserialize)]
    struct Page {
        streamstatus: u32,
        #[serde(default)]
        currentlisteners: u32,
        #[serde(default)]
        songtitle: String,
    }
    let page: Page = serde_json::from_str(page).context("this is not a Shoutcast 2 stats page")?;
    Ok(Stats {
        on_air: page.streamstatus != 0,
        listeners: page.currentlisteners,
        title: page.songtitle,
    })
}

/// Bytes the server has not confirmed yet. A write succeeds long after the network is gone, because
/// the Mac keeps what it could not send. This is how that shows.
pub fn unconfirmed(stream: &TcpStream) -> usize {
    use std::os::fd::AsRawFd;
    let mut bytes: libc::c_int = 0;
    let mut size = size_of::<libc::c_int>() as libc::socklen_t;
    // Safety: both pointers are valid for the size given.
    let result = unsafe {
        libc::getsockopt(
            stream.as_raw_fd(),
            libc::SOL_SOCKET,
            libc::SO_NWRITE,
            (&raw mut bytes).cast(),
            &mut size,
        )
    };
    if result == 0 {
        bytes.max(0) as usize
    } else {
        0
    }
}

/// Close at once and throw away what is unsent, so the server can accept the next login.
pub fn abandon(stream: TcpStream) {
    let now = libc::linger {
        l_onoff: 1,
        l_linger: 0,
    };
    let _ = set_option(&stream, libc::SO_LINGER, &now);
}

fn set_option<T>(stream: &TcpStream, name: libc::c_int, value: &T) -> std::io::Result<()> {
    use std::os::fd::AsRawFd;
    // Safety: `value` is valid for its own size.
    let result = unsafe {
        libc::setsockopt(
            stream.as_raw_fd(),
            libc::SOL_SOCKET,
            name,
            std::ptr::from_ref(value).cast(),
            size_of::<T>() as libc::socklen_t,
        )
    };
    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_stats_page() {
        let page =
            r#"{"currentlisteners":3,"songtitle":"A | B | C","streamstatus":1,"bitrate":"256"}"#;
        let stats = parse_stats(page).unwrap();
        assert_eq!((stats.on_air, stats.listeners), (true, 3));
        assert_eq!(stats.title, "A | B | C");
        assert!(parse_stats("<html>").is_err());
    }

    #[test]
    fn details_that_could_break_the_login_are_refused() {
        let make = |host, port, password| Station::new(host, port, password, "Show").is_ok();
        assert!(make("radio.test", 8000, "secret"));
        assert!(!make("", 8000, "secret"));
        assert!(!make("radio.test/stream", 8000, "secret"));
        assert!(!make("radio.test", 0, "secret"));
        assert!(!make("radio.test", 8000, ""));
        assert!(!make("radio.test", 8000, "a\r\nb"));
        let station = Station::new("radio.test", 8000, "secret", "A\r\nicy-pub:1").unwrap();
        assert_eq!(station.name, "A  icy-pub:1");
    }
}
