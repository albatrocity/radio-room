//! Asks Bridge which player processes it started, and what is playing.

use crate::host::TapTargets;
use crate::http;
use anyhow::{Context, Result};
use std::net::ToSocketAddrs;
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Debug, PartialEq)]
pub struct Report {
    pub players: TapTargets,
    /// As listeners see it. None between tracks.
    pub title: Option<String>,
}

pub fn ask(base: &str) -> Result<Report> {
    let host = base
        .trim_end_matches('/')
        .strip_prefix("http://")
        .context("the Bridge URL must start with http://")?;
    let addr = host.to_socket_addrs()?.next().context("no address")?;
    parse(&http::get(addr, host, "/api/status", TIMEOUT)?)
}

fn parse(body: &str) -> Result<Report> {
    let status: serde_json::Value = serde_json::from_str(body)?;
    // An error here keeps the current tap. Treating it as "no players" would silence the music.
    let players = status
        .get("playerProcesses")
        .and_then(|v| v.as_object())
        .context("this Bridge does not report its players")?;
    let mut roots: Vec<i32> = ["chrome", "mpv", "spotify", "tidal"]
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
    Ok(Report {
        players: TapTargets { roots, tidal },
        title: status.get("nowPlaying").and_then(stream_title),
    })
}

/// The server and web app split the station's title at each "|" (`makeNowPlayingFromStationMeta.ts`).
fn stream_title(track: &serde_json::Value) -> Option<String> {
    let part = |name| {
        let text = track.get(name).and_then(|v| v.as_str()).unwrap_or("");
        text.replace('|', "/").trim().to_string()
    };
    let title = part("title");
    (!title.is_empty()).then(|| format!("{title} | {} | {}", part("artist"), part("album")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_players_bridge_started() {
        let body = r#"{"drivers":["spotify","tidal"],"playerProcesses":{"chrome":90,"mpv":12,"spotify":55,"tidal":null}}"#;
        let report = parse(body).unwrap();
        assert_eq!(report.players.roots, vec![12, 55, 90]);
        assert!(report.players.tidal);
        assert_eq!(report.title, None);
    }

    #[test]
    fn a_track_becomes_the_title_the_server_expects() {
        let title = |track: &str| {
            let body = format!(r#"{{"playerProcesses":{{}},"nowPlaying":{track}}}"#);
            parse(&body).unwrap().title
        };
        assert_eq!(
            title(r#"{"title":"This | That","artist":"Björk","album":""}"#).unwrap(),
            "This / That | Björk | "
        );
        assert_eq!(title(r#"{"title":" ","artist":"Björk"}"#), None);
        assert_eq!(title("null"), None);
    }

    #[test]
    fn a_bad_reply_is_an_error_not_an_empty_list() {
        for body in ["", "{\"dri", "{\"ok\":true}"] {
            assert!(parse(body).is_err(), "{body:?}");
        }
    }
}
