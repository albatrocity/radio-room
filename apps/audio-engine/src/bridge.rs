//! Asks Bridge which player processes it started.

use crate::host::TapTargets;
use anyhow::{bail, Context, Result};
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(2);

/// Blocking. The engine makes one small local request, so it does not carry an HTTP client.
pub fn player_processes(base: &str) -> Result<TapTargets> {
    let host = base
        .trim_end_matches('/')
        .strip_prefix("http://")
        .context("the Bridge URL must start with http://")?;
    let addr = host.to_socket_addrs()?.next().context("no address")?;
    let mut stream = TcpStream::connect_timeout(&addr, TIMEOUT)?;
    stream.set_read_timeout(Some(TIMEOUT))?;
    stream.set_write_timeout(Some(TIMEOUT))?;
    // HTTP/1.0, so the reply is never sent in chunks.
    write!(stream, "GET /api/status HTTP/1.0\r\nHost: {host}\r\n\r\n")?;
    let mut reply = String::new();
    stream.read_to_string(&mut reply)?;
    parse_reply(&reply)
}

fn parse_reply(reply: &str) -> Result<TapTargets> {
    let (head, body) = reply.split_once("\r\n\r\n").context("no reply")?;
    if head.split_whitespace().nth(1) != Some("200") {
        bail!("{}", head.lines().next().unwrap_or("no reply"));
    }
    let status: serde_json::Value = serde_json::from_str(body)?;
    // An error here keeps the current tap. Treating it as "no players" would silence the music.
    let players = status
        .get("playerProcesses")
        .and_then(|v| v.as_object())
        .context("this Bridge does not report its players")?;
    let mut roots: Vec<i32> = ["chrome", "mpv", "tidal"]
        .iter()
        .filter_map(|name| players.get(*name)?.as_i64())
        .filter_map(|pid| i32::try_from(pid).ok())
        .filter(|pid| *pid > 1)
        .collect();
    roots.sort_unstable();
    let tidal = status
        .get("drivers")
        .and_then(|v| v.as_array())
        .is_some_and(|all| all.iter().any(|d| d.as_str() == Some("tidal")));
    Ok(TapTargets { roots, tidal })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_players_bridge_started() {
        let reply = "HTTP/1.1 200 OK\r\nX: y\r\n\r\n{\"drivers\":[\"spotify\",\"tidal\"],\"playerProcesses\":{\"chrome\":90,\"mpv\":12,\"tidal\":null}}";
        let targets = parse_reply(reply).unwrap();
        assert_eq!(targets.roots, vec![12, 90]);
        assert!(targets.tidal);
    }

    #[test]
    fn a_bad_reply_is_an_error_not_an_empty_list() {
        for reply in [
            "",
            "HTTP/1.1 500 Oops\r\n\r\n{\"playerProcesses\":{}}",
            "HTTP/1.1 200 OK\r\n\r\n{\"dri",
            "HTTP/1.1 200 OK\r\n\r\n{\"ok\":true}",
        ] {
            assert!(parse_reply(reply).is_err(), "{reply:?}");
        }
    }
}
