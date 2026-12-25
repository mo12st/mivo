//! Mivo desktop core (Rust).
//!
//! Real catalog data from public Cinemeta catalogs (no key):
//!   https://v3-cinemeta.strem.io/catalog/movie/top.json
//!   https://v3-cinemeta.strem.io/catalog/series/top.json
//!   https://v3-cinemeta.strem.io/catalog/movie/top/genre=Action.json
//!   https://v3-cinemeta.strem.io/catalog/series/top/genre=Drama.json
//!   https://v3-cinemeta.strem.io/meta/{movie|series}/{imdb_id}.json
//! No source/provider name is ever sent to the frontend surface.

mod downloads;
mod frame_export;
mod loopback;
mod subs_pick;
// The native player: the default player, still switchable off in Settings.
// Windows-only: it embeds libmpv into a child window.
mod mpv_window;
#[cfg(all(target_os = "windows", feature = "devtools-port"))]
mod overlay_proof;
// NOTE: no `mod settings` (v0.6.9). The Rust settings commands were
// deregistered entirely: settings_get killed v0.6.5 at 16.7s and
// settings_set is the prime suspect for v0.6.6 dying in Settings
// after ~3min. Settings are localStorage-only in the frontend;
// settings.rs stays in the tree uncompiled for reference.

use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

const BASE: &str = "https://v3-cinemeta.strem.io";

#[derive(Debug, Clone, Serialize)]
pub struct Item {
    pub id: String,
    pub title: String,
    pub year: Option<String>,
    pub media_type: String,
    pub kind: String,
    pub rating: Option<String>,
    pub overview: Option<String>,
    pub poster_url: Option<String>,
    pub backdrop_url: Option<String>,
    pub genres: Vec<String>,
    /// Explicit adult classification (IMDb genre "Adult", AniList
    /// isAdult, Jikan Rx/explicit genres). The frontend content
    /// filter is the policy; Rust only preserves the signal so its
    /// fallback catalog/search cannot bypass that filter.
    pub adult: bool,
    #[serde(rename = "isAdult")]
    pub is_adult: bool,
    pub age_rating: Option<String>,
    pub tags: Vec<String>,
    pub cast: Vec<String>,
    pub runtime: Option<String>,
    pub trailer_youtube_id: Option<String>,
    pub logo_url: Option<String>,
    pub directors: Vec<String>,
    pub writers: Vec<String>,
    pub country: Option<String>,
    pub language: Option<String>,
    pub awards: Option<String>,
    pub status: Option<String>,
    pub released: Option<String>,
    pub episodes: Vec<Episode>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Episode {
    pub id: String,
    pub season: i64,
    pub episode: i64,
    pub name: String,
    pub overview: Option<String>,
    pub thumbnail_url: Option<String>,
    pub released: Option<String>,
    pub rating: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Rail {
    pub title: String,
    pub items: Vec<Item>,
}

#[derive(Debug, Clone, Serialize)]
pub struct HomeData {
    pub hero: Option<Item>,
    pub rails: Vec<Rail>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub platform: String,
    pub gpu_preference: bool,
    pub gpu_effective: String,
    pub gpu_fallback: bool,
}

static HOME_CACHE: Mutex<Option<HomeData>> = Mutex::new(None);
static DETAILS_CACHE: Mutex<Option<HashMap<String, Item>>> = Mutex::new(None);
static CAST_PHOTO_CACHE: Mutex<Option<HashMap<String, Option<String>>>> = Mutex::new(None);
static PAGE_CACHE: Mutex<Option<HashMap<String, Vec<Item>>>> = Mutex::new(None);

/// Redirect policy for every outbound fetch: at most 10 hops and
/// every hop must stay on a public http(s) host. Provider/embed
/// pages are untrusted input — a redirect to localhost or a LAN
/// address (SSRF into the user's own network) is refused, as are
/// credential-bearing authorities. Public https->http downgrades
/// still follow (several Arabic sources do this legitimately);
/// the update downloader keeps its own stricter allowlist.
pub(crate) fn safe_redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 10 {
            attempt.error("too many redirects")
        } else if is_public_http_url(attempt.url().as_str()) {
            attempt.follow()
        } else {
            attempt.error("redirect to non-public host refused")
        }
    })
}

fn client() -> Result<reqwest::Client, String> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(c) = CLIENT.get() { return Ok(c.clone()); }
    let built = reqwest::Client::builder()
        .redirect(safe_redirect_policy())
        .timeout(Duration::from_secs(5))
        .connect_timeout(Duration::from_secs(3))
        .user_agent("MivoDesktop/0.2")
        .build()
        .map_err(|e| e.to_string())?;
    Ok(CLIENT.get_or_init(|| built).clone())
}

fn s(v: &Value, key: &str) -> Option<String> {
    match v.get(key) {
        Some(Value::String(x)) if !x.trim().is_empty() => Some(x.clone()),
        Some(Value::Number(n)) => Some(n.to_string()),
        _ => None,
    }
}

fn str_list(v: &Value, key: &str) -> Vec<String> {
    v.get(key)
        .and_then(|x| x.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|t| t.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

/// First YouTube trailer id: meta.trailers[].source, fallback trailerStreams[].ytId.
fn trailer_id(v: &Value) -> Option<String> {
    if let Some(a) = v.get("trailers").and_then(|x| x.as_array()) {
        for t in a {
            if let Some(id) = s(t, "source") {
                return Some(id);
            }
        }
    }
    if let Some(a) = v.get("trailerStreams").and_then(|x| x.as_array()) {
        for t in a {
            if let Some(id) = s(t, "ytId") {
                return Some(id);
            }
        }
    }
    None
}

/// Field that may be a string, a list of strings, or null (director/writer).
fn str_or_list(v: &Value, key: &str) -> Vec<String> {
    match v.get(key) {
        Some(Value::String(x)) if !x.trim().is_empty() => vec![x.clone()],
        Some(Value::Array(a)) => a
            .iter()
            .filter_map(|x| x.as_str().map(|t| t.to_string()))
            .collect(),
        _ => Vec::new(),
    }
}

fn adult_label(label: &str) -> bool {
    let norm = label.trim().to_lowercase()
        .replace(['_', '+', '-', '/'], " ");
    let norm = norm.split_whitespace().collect::<Vec<_>>().join(" ");
    matches!(norm.as_str(),
        "adult" | "adults only" | "porn" | "porno" | "pornographic"
        | "pornography" | "hentai" | "erotica" | "erotic" | "nsfw"
        | "xxx" | "x rated" | "nc 17" | "rx hentai" | "r18" | "r 18")
}

fn adult_age_rating(label: &str) -> bool {
    let norm = label.trim().to_lowercase()
        .replace(['_', '+', '-', '/'], " ");
    let norm = norm.split_whitespace().collect::<Vec<_>>().join(" ");
    matches!(norm.as_str(),
        "nc 17" | "x" | "xxx" | "rx hentai" | "r18" | "r 18"
        | "adults only")
}

fn named_list(v: &Value, key: &str) -> Vec<String> {
    v.get(key)
        .and_then(|x| x.as_array())
        .map(|a| a.iter().filter_map(|x| {
            x.as_str().map(|t| t.to_string())
                .or_else(|| s(x, "name"))
        }).collect())
        .unwrap_or_default()
}

fn num(v: &Value, key: &str) -> i64 {
    v.get(key).and_then(|x| x.as_i64()).unwrap_or(0)
}

fn episodes_of(v: &Value) -> Vec<Episode> {
    let mut eps: Vec<Episode> = v
        .get("videos")
        .and_then(|x| x.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|e| {
                    let season = num(e, "season");
                    let episode = {
                        let n = num(e, "episode");
                        if n == 0 { num(e, "number") } else { n }
                    };
                    Some(Episode {
                        id: s(e, "id").unwrap_or_default(),
                        season,
                        episode,
                        name: s(e, "name").unwrap_or_else(|| format!("Episode {episode}")),
                        overview: s(e, "overview").or_else(|| s(e, "description")),
                        thumbnail_url: s(e, "thumbnail"),
                        released: s(e, "released").or_else(|| s(e, "firstAired")),
                        rating: s(e, "rating"),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    eps.sort_by_key(|e| (e.season, e.episode));
    eps
}

fn item_of(v: &Value) -> Option<Item> {
    let id = s(v, "imdb_id").or_else(|| s(v, "id"))?;
    let title = s(v, "name")?;
    let media_type = s(v, "type").unwrap_or_else(|| "movie".to_string());
    let kind = if media_type == "series" {
        "Series".to_string()
    } else {
        "Movie".to_string()
    };
    let genres = {
        let g = str_list(v, "genre");
        if g.is_empty() { str_list(v, "genres") } else { g }
    };
    let mut tags = named_list(v, "tags");
    tags.extend(named_list(v, "keywords"));
    let age_rating = s(v, "certification")
        .or_else(|| s(v, "ageRating"))
        .or_else(|| s(v, "contentRating"))
        .or_else(|| s(v, "age_rating"));
    let adult = v.get("adult").and_then(|x| x.as_bool()).unwrap_or(false)
        || v.get("isAdult").and_then(|x| x.as_bool()).unwrap_or(false)
        || v.pointer("/behaviorHints/adult")
            .and_then(|x| x.as_bool()).unwrap_or(false)
        || genres.iter().any(|g| adult_label(g))
        || tags.iter().any(|g| adult_label(g))
        || age_rating.as_deref().map(adult_age_rating).unwrap_or(false);
    Some(Item {
        id,
        title,
        year: s(v, "year"),
        media_type,
        kind,
        rating: s(v, "imdbRating"),
        overview: s(v, "description"),
        poster_url: s(v, "poster"),
        backdrop_url: s(v, "background"),
        genres,
        adult,
        is_adult: adult,
        age_rating,
        tags,
        cast: str_list(v, "cast"),
        runtime: s(v, "runtime"),
        trailer_youtube_id: trailer_id(v),
        logo_url: s(v, "logo"),
        directors: str_or_list(v, "director"),
        writers: str_or_list(v, "writer"),
        country: s(v, "country"),
        language: s(v, "language"),
        awards: s(v, "awards"),
        status: s(v, "status"),
        released: s(v, "released"),
        episodes: episodes_of(v),
    })
}


/// SSRF guard for URLs that did NOT come directly from the user
/// (plugin-list URLs inside a repository file, stream URLs handed
/// back by providers): only http(s) to a public host. Literal
/// private/loopback/link-local IPs and localhost names are refused.
/// User-entered source/repository URLs stay allowed (a local Stremio
/// addon on 127.0.0.1 is a legitimate explicit choice).
/// Public-range test shared by literal IPs and IPv4-mapped IPv6
/// (v1.8.18 hardening): CGNAT, benchmarking, documentation and
/// reserved ranges are not public destinations either.
fn ip_is_public(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => {
            let o = v4.octets();
            !(v4.is_private() || v4.is_loopback()
                || v4.is_link_local() || v4.is_unspecified()
                || v4.is_multicast() || v4.is_broadcast()
                || o[0] == 0
                || (o[0] == 100 && (64..=127).contains(&o[1])) // CGNAT
                || (o[0] == 192 && o[1] == 0)                  // 192.0.0/24 + TEST-NET-1
                || (o[0] == 198 && (o[1] == 18 || o[1] == 19)) // benchmarking
                || (o[0] == 198 && o[1] == 51)                 // TEST-NET-2
                || (o[0] == 203 && o[1] == 0)                  // TEST-NET-3
                || o[0] >= 240)                                // reserved
        }
        std::net::IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return ip_is_public(std::net::IpAddr::V4(mapped));
            }
            !(v6.is_loopback() || v6.is_unspecified()
                || v6.is_multicast()
                || (v6.segments()[0] & 0xfe00) == 0xfc00
                || (v6.segments()[0] & 0xffc0) == 0xfe80
                || (v6.segments()[0] == 0x2001
                    && v6.segments()[1] == 0x0db8)) // documentation
        }
    }
}

fn is_public_http_url(url: &str) -> bool {
    let lower = url.trim().to_lowercase();
    if !lower.starts_with("https://") && !lower.starts_with("http://") {
        return false;
    }
    let authority = lower.split("://").nth(1).unwrap_or("")
        .split('/').next().unwrap_or("");
    // Credentials in the authority are never legitimate here.
    if authority.contains('@') { return false; }
    let host = authority.rsplit(':').next_back().unwrap_or(authority);
    let host = if authority.starts_with('[') {
        authority.split(']').next().unwrap_or("").trim_start_matches('[')
    } else if authority.matches(':').count() == 1 {
        authority.split(':').next().unwrap_or(authority)
    } else { host };
    if host.is_empty() || host == "localhost" || host.ends_with(".localhost")
        || host.ends_with(".local") || host.ends_with(".internal") {
        return false;
    }
    if let Ok(ip) = host.parse::<std::net::IpAddr>() {
        return ip_is_public(ip);
    }
    // Numeric host forms that are not a dotted quad (decimal
    // 2130706433, hex 0x7f000001, octal/short 127.1) are how
    // SSRF filters get bypassed: resolvers accept them as IPs
    // even though IpAddr::parse does not. No legitimate provider
    // hostname is all-numeric, so refuse them outright.
    if host.chars().all(|c| c.is_ascii_digit() || c == '.')
        || host.starts_with("0x") {
        return false;
    }
    true
}

async fn fetch_json(url: &str) -> Result<Value, String> {
    match tokio::time::timeout(Duration::from_secs(5), fetch_json_inner(url)).await {
        Ok(r) => r,
        Err(_) => Err("Request timed out".to_string()),
    }
}
async fn fetch_json_inner(url: &str) -> Result<Value, String> {
    let resp = client()?
        .get(url)
        .send()
        .await
        .map_err(|_| "Could not connect to the internet".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Server responded with {}", resp.status().as_u16()));
    }
    // Bounded body: a hostile/broken endpoint must not stream an
    // unbounded JSON payload into RAM (plugin lists are ~MBs).
    const MAX_JSON_BYTES: usize = 16 * 1024 * 1024;
    if resp.content_length().map(|n| n as usize > MAX_JSON_BYTES).unwrap_or(false) {
        return Err("Response too large".to_string());
    }
    let mut resp = resp;
    let mut body: Vec<u8> = Vec::new();
    while let Some(chunk) = resp.chunk().await
        .map_err(|_| "Could not connect to the internet".to_string())? {
        if body.len() + chunk.len() > MAX_JSON_BYTES {
            return Err("Response too large".to_string());
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice::<Value>(&body)
        .map_err(|_| "Received invalid data".to_string())
}

async fn fetch_rail(title: &str, url: &str) -> Option<Rail> {
    let data = fetch_json(url).await.ok()?;
    let items: Vec<Item> = data
        .get("metas")?
        .as_array()?
        .iter()
        .filter_map(item_of)
        .filter(|i| i.poster_url.is_some())
        .take(12)
        .collect();
    if items.is_empty() {
        None
    } else {
        Some(Rail {
            title: title.to_string(),
            items,
        })
    }
}

#[tauri::command]
async fn get_home() -> Result<HomeData, String> {
    log_line("net", "get_home start");
    if let Ok(cache) = HOME_CACHE.lock() {
        if let Some(home) = cache.as_ref() {
            return Ok(home.clone());
        }
    }
    // Core rails fetched in parallel; more rails lazy-load in the
    // frontend via get_catalog_page as the user scrolls.
    let specs: [(&str, String); 4] = [
        ("Trending Movies", format!("{BASE}/catalog/movie/top.json")),
        ("Trending Series", format!("{BASE}/catalog/series/top.json")),
        ("Anime", format!("{BASE}/catalog/series/top/genre=Animation.json")),
        ("Action Movies", format!("{BASE}/catalog/movie/top/genre=Action.json")),
    ];
    let mut handles = Vec::new();
    for (title, url) in specs.into_iter() {
        handles.push(tauri::async_runtime::spawn(async move {
            fetch_rail(title, &url).await
        }));
    }
    let mut rails: Vec<Rail> = Vec::new();
    for h in handles {
        if let Ok(Some(rail)) = h.await {
            rails.push(rail);
        }
    }
    if rails.is_empty() {
        return Err("Could not load content. Check your connection and try again.".to_string());
    }
    let hero = rails
        .iter()
        .flat_map(|r| r.items.iter())
        .find(|i| i.backdrop_url.is_some() && i.overview.is_some())
        .cloned();
    let home = HomeData { hero, rails };
    if let Ok(mut cache) = HOME_CACHE.lock() {
        *cache = Some(home.clone());
    }
    Ok(home)
}

/// One catalog page (50 items) for infinite scroll / lazy rails.
/// Cinemeta extras verified 2026-12-14:
///   catalog/movie/top/skip=50.json, genre=Action&skip=50,
///   search=batman, deep pagination to skip=1000+.
#[tauri::command]
async fn get_catalog_page(
    media_type: String,
    genre: Option<String>,
    skip: u32,
    search: Option<String>,
) -> Result<Vec<Item>, String> {
    let kind = if media_type == "series" { "series" } else { "movie" };
    let mut extras: Vec<String> = Vec::new();
    if let Some(q) = search.as_deref().map(str::trim).filter(|q| !q.is_empty()) {
        extras.push(format!("search={}", url_encode(q)));
    }
    if let Some(g) = genre.as_deref().map(str::trim).filter(|g| !g.is_empty()) {
        if !g.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == ' ') {
            return Err("Invalid genre".to_string());
        }
        extras.push(format!("genre={}", url_encode(g)));
    }
    if skip > 0 {
        extras.push(format!("skip={skip}"));
    }
    let url = if extras.is_empty() {
        format!("{BASE}/catalog/{kind}/top.json")
    } else {
        format!("{BASE}/catalog/{kind}/top/{}.json", extras.join("&"))
    };
    if let Ok(cache) = PAGE_CACHE.lock() {
        if let Some(items) = cache.as_ref().and_then(|m| m.get(&url)) {
            return Ok(items.clone());
        }
    }
    let data = fetch_json(&url).await?;
    let items: Vec<Item> = data
        .get("metas")
        .and_then(|m| m.as_array())
        .map(|a| {
            a.iter()
                .filter_map(item_of)
                .filter(|i| i.poster_url.is_some())
                .collect()
        })
        .unwrap_or_default();
    if let Ok(mut cache) = PAGE_CACHE.lock() {
        cache
            .get_or_insert_with(HashMap::new)
            .insert(url, items.clone());
    }
    Ok(items)
}

// ---------- smart search ----------
// Progressive shortening: a full romaji title often matches nothing in
// Cinemeta, while its first words do (verified 2026-12-14:
// "Class de 2-banme" -> tt37532971). AniList/Jikan are best-effort
// anime fallbacks only (both were unreachable from the dev network).

fn norm_tokens(t: &str) -> Vec<String> {
    t.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(|w| w.to_string())
        .collect()
}

fn query_variants(query: &str) -> Vec<String> {
    let words: Vec<&str> = query.split_whitespace().collect();
    let mut out: Vec<String> = Vec::new();
    let mut push = |v: String| {
        let v = v.trim().to_string();
        if v.len() >= 2 && !out.iter().any(|x| x.eq_ignore_ascii_case(&v)) {
            out.push(v);
        }
    };
    push(query.to_string());
    for n in [4usize, 3, 2] {
        if words.len() > n {
            push(words[..n].join(" "));
        }
    }
    // Punctuation-free variant ("2-banme" -> "2 banme" handled by tokens,
    // but Cinemeta search is literal, so try the cleaned form too).
    let cleaned = norm_tokens(query).join(" ");
    if cleaned != query.to_lowercase() {
        push(cleaned.clone());
        let cw: Vec<&str> = cleaned.split_whitespace().collect();
        for n in [4usize, 3, 2] {
            if cw.len() > n {
                push(cw[..n].join(" "));
            }
        }
    }
    out
}

fn fuzzy_score(query_tokens: &[String], title: &str) -> i64 {
    if query_tokens.is_empty() {
        return 0;
    }
    let tt = norm_tokens(title);
    if tt.is_empty() {
        return 0;
    }
    let mut score: i64 = 0;
    for q in query_tokens {
        if tt.iter().any(|w| w == q) {
            score += 10;
        } else if q.len() >= 4 && tt.iter().any(|w| w.starts_with(q.as_str()) || q.starts_with(w.as_str())) {
            score += 6;
        } else if q.len() >= 5 && tt.iter().any(|w| levenshtein_le1(q, w)) {
            score += 4;
        }
    }
    // Bonus when the title starts with the query's first tokens in order.
    let lead = query_tokens.iter().zip(tt.iter()).take_while(|(a, b)| a == b).count();
    score += (lead as i64) * 3;
    if tt.join(" ") == query_tokens.join(" ") {
        score += 50;
    }
    score
}

fn levenshtein_le1(a: &str, b: &str) -> bool {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    if a.len().abs_diff(b.len()) > 1 {
        return false;
    }
    let mut i = 0;
    let mut j = 0;
    let mut edits = 0;
    while i < a.len() && j < b.len() {
        if a[i] == b[j] {
            i += 1;
            j += 1;
        } else {
            edits += 1;
            if edits > 1 {
                return false;
            }
            if a.len() > b.len() {
                i += 1;
            } else if b.len() > a.len() {
                j += 1;
            } else {
                i += 1;
                j += 1;
            }
        }
    }
    edits + (a.len() - i) + (b.len() - j) <= 1
}

fn blank_item(id: String, title: String, media_type: &str) -> Item {
    Item {
        id,
        title,
        year: None,
        media_type: media_type.to_string(),
        kind: if media_type == "series" { "Series".into() } else { "Movie".into() },
        rating: None,
        overview: None,
        poster_url: None,
        backdrop_url: None,
        genres: vec!["Animation".to_string()],
        adult: false,
        is_adult: false,
        age_rating: None,
        tags: Vec::new(),
        cast: Vec::new(),
        runtime: None,
        trailer_youtube_id: None,
        logo_url: None,
        directors: Vec::new(),
        writers: Vec::new(),
        country: None,
        language: None,
        awards: None,
        status: None,
        released: None,
        episodes: Vec::new(),
    }
}

async fn anilist_search(query: &str) -> Vec<Item> {
    let gql = "query ($s: String) { Page(perPage: 12) { media(search: $s, type: ANIME, sort: SEARCH_MATCH) { id idMal isAdult title { romaji english native } coverImage { extraLarge large } bannerImage seasonYear averageScore episodes format description(asHtml: false) genres tags { name } status duration } } }";
    let body = serde_json::json!({ "query": gql, "variables": { "s": query } });
    let resp = match client() {
        Ok(c) => c.post("https://graphql.anilist.co").json(&body).send().await,
        Err(_) => return Vec::new(),
    };
    let Ok(resp) = resp else { return Vec::new() };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(data) = resp.json::<Value>().await else { return Vec::new() };
    let Some(arr) = data.pointer("/data/Page/media").and_then(|x| x.as_array()) else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(|m| {
            let id = m.get("id")?.as_i64()?;
            let title = m
                .pointer("/title/english")
                .and_then(|x| x.as_str())
                .or_else(|| m.pointer("/title/romaji").and_then(|x| x.as_str()))?
                .to_string();
            let is_movie = s(m, "format").as_deref() == Some("MOVIE");
            let mut item = blank_item(format!("anilist:{id}"), title, if is_movie { "movie" } else { "series" });
            item.year = m.get("seasonYear").and_then(|x| x.as_i64()).map(|y| y.to_string());
            item.rating = m.get("averageScore").and_then(|x| x.as_f64()).map(|v| format!("{:.1}", v / 10.0));
            item.overview = s(m, "description").map(|d| {
                d.replace("<br>", " ").replace("<i>", "").replace("</i>", "")
            });
            item.poster_url = m.pointer("/coverImage/extraLarge").and_then(|x| x.as_str()).map(|x| x.to_string())
                .or_else(|| m.pointer("/coverImage/large").and_then(|x| x.as_str()).map(|x| x.to_string()));
            item.backdrop_url = s(m, "bannerImage");
            let g = str_list(m, "genres");
            if !g.is_empty() {
                item.genres = {
                    let mut v = vec!["Animation".to_string()];
                    v.extend(g.into_iter().filter(|x| x != "Animation"));
                    v
                };
            }
            item.tags = named_list(m, "tags");
            item.adult = m.get("isAdult")
                .and_then(|x| x.as_bool()).unwrap_or(false)
                || item.genres.iter().any(|g| adult_label(g))
                || item.tags.iter().any(|g| adult_label(g));
            item.is_adult = item.adult;
            item.status = s(m, "status");
            if let Some(eps) = m.get("episodes").and_then(|x| x.as_i64()) {
                if eps > 1 && !is_movie {
                    item.episodes = (1..=eps)
                        .map(|e| Episode {
                            id: format!("anilist:{id}:1:{e}"),
                            season: 1,
                            episode: e,
                            name: format!("Episode {e}"),
                            overview: None,
                            thumbnail_url: None,
                            released: None,
                            rating: None,
                        })
                        .collect();
                }
            }
            Some(item)
        })
        .collect()
}

async fn jikan_search(query: &str) -> Vec<Item> {
    let url = format!(
        "https://api.jikan.moe/v4/anime?q={}&limit=12&order_by=score&sort=desc",
        url_encode(query)
    );
    let Ok(data) = fetch_json(&url).await else { return Vec::new() };
    let Some(arr) = data.get("data").and_then(|x| x.as_array()) else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(|m| {
            let id = m.get("mal_id")?.as_i64()?;
            let title = s(m, "title_english").or_else(|| s(m, "title"))?;
            let is_movie = s(m, "type").as_deref() == Some("Movie");
            let mut item = blank_item(format!("mal:{id}"), title, if is_movie { "movie" } else { "series" });
            item.year = m.get("year").and_then(|x| x.as_i64()).map(|y| y.to_string())
                .or_else(|| m.pointer("/aired/prop/from/year").and_then(|x| x.as_i64()).map(|y| y.to_string()));
            item.rating = m.get("score").and_then(|x| x.as_f64()).map(|v| format!("{v:.1}"));
            item.overview = s(m, "synopsis");
            item.poster_url = m.pointer("/images/jpg/large_image_url").and_then(|x| x.as_str()).map(|x| x.to_string())
                .or_else(|| m.pointer("/images/jpg/image_url").and_then(|x| x.as_str()).map(|x| x.to_string()));
            item.age_rating = s(m, "rating");
            let explicit = named_list(m, "explicit_genres");
            let mut genres = vec!["Animation".to_string()];
            for g in named_list(m, "genres")
                .into_iter()
                .chain(named_list(m, "themes"))
                .chain(named_list(m, "demographics"))
                .chain(explicit.iter().cloned()) {
                if !genres.iter().any(|x| x.eq_ignore_ascii_case(&g)) {
                    genres.push(g);
                }
            }
            item.genres = genres;
            item.tags = explicit;
            item.adult = !item.tags.is_empty()
                || item.genres.iter().any(|g| adult_label(g))
                || item.age_rating.as_deref()
                    .map(adult_age_rating).unwrap_or(false);
            item.is_adult = item.adult;
            item.status = s(m, "status");
            if let Some(eps) = m.get("episodes").and_then(|x| x.as_i64()) {
                if eps > 1 && !is_movie {
                    item.episodes = (1..=eps)
                        .map(|e| Episode {
                            id: format!("mal:{id}:1:{e}"),
                            season: 1,
                            episode: e,
                            name: format!("Episode {e}"),
                            overview: None,
                            thumbnail_url: None,
                            released: None,
                            rating: None,
                        })
                        .collect();
                }
            }
            Some(item)
        })
        .collect()
}

/// Smart title search: progressive query shortening against Cinemeta
/// (movie + series), token/fuzzy re-ranking, AniList then Jikan anime
/// fallback when the catalog has no strong match. Results are merged
/// and deduped; catalog (IMDb) items rank above anime-database items
/// with equal score because they can actually play via embed servers.
#[tauri::command]
async fn search_titles(query: String) -> Result<Vec<Item>, String> {
    let query = query.trim().to_string();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let qtokens = norm_tokens(&query);
    let variants = query_variants(&query);
    let mut handles = Vec::new();
    for (vi, v) in variants.iter().enumerate() {
        for kind in ["movie", "series"] {
            let url = format!("{BASE}/catalog/{kind}/top/search={}.json", url_encode(v));
            handles.push(tauri::async_runtime::spawn(async move {
                let items = fetch_json(&url)
                    .await
                    .ok()
                    .and_then(|d| {
                        d.get("metas").and_then(|m| m.as_array()).map(|a| {
                            a.iter().filter_map(item_of).filter(|i| i.poster_url.is_some()).collect::<Vec<_>>()
                        })
                    })
                    .unwrap_or_default();
                (vi, items)
            }));
        }
    }
    // (score, variant index, item); keep best score per id.
    let mut best: HashMap<String, (i64, usize, Item)> = HashMap::new();
    for h in handles {
        if let Ok((vi, items)) = h.await {
            for item in items {
                let score = fuzzy_score(&qtokens, &item.title);
                // Shorter-variant-only hits still count, slightly less.
                let score = score - (vi as i64) * 2;
                let entry = best.entry(item.id.clone()).or_insert((i64::MIN, vi, item.clone()));
                if score > entry.0 {
                    *entry = (score, vi, item);
                }
            }
        }
    }
    let mut ranked: Vec<(i64, Item)> = best.into_values().map(|(sc, _, it)| (sc, it)).collect();
    let strong = ranked.iter().any(|(sc, _)| *sc >= 20);
    if !strong || ranked.len() < 3 {
        let mut anime = anilist_search(&query).await;
        if anime.is_empty() {
            // Jikan with the full title, then a shortened variant.
            anime = jikan_search(&query).await;
            if anime.is_empty() {
                if let Some(short) = variants.get(1) {
                    anime = jikan_search(short).await;
                }
            }
        }
        for item in anime {
            if ranked.iter().any(|(_, i)| i.id == item.id) {
                continue;
            }
            // Anime DB titles match the romaji query literally, so they
            // score high; keep them just below an equal catalog hit.
            let score = fuzzy_score(&qtokens, &item.title) - 1;
            ranked.push((score, item));
        }
    }
    ranked.sort_by(|a, b| {
        b.0.cmp(&a.0).then_with(|| {
            b.1.rating
                .as_deref()
                .unwrap_or("0")
                .parse::<f64>()
                .unwrap_or(0.0)
                .partial_cmp(&a.1.rating.as_deref().unwrap_or("0").parse::<f64>().unwrap_or(0.0))
                .unwrap_or(std::cmp::Ordering::Equal)
        })
    });
    Ok(ranked.into_iter().map(|(_, i)| i).take(60).collect())
}

#[tauri::command]
async fn get_details(id: String, media_type: String) -> Result<Item, String> {
    let kind = if media_type == "series" { "series" } else { "movie" };
    let key = format!("{kind}/{id}");
    if let Ok(cache) = DETAILS_CACHE.lock() {
        if let Some(item) = cache.as_ref().and_then(|m| m.get(&key)) {
            return Ok(item.clone());
        }
    }
    let url = format!("{BASE}/meta/{kind}/{id}.json");
    let data = fetch_json(&url).await?;
    let meta = data.get("meta").ok_or("Title not found")?;
    let item = item_of(meta).ok_or_else(|| "Title not found".to_string())?;
    if let Ok(mut cache) = DETAILS_CACHE.lock() {
        cache
            .get_or_insert_with(HashMap::new)
            .insert(key, item.clone());
    }
    Ok(item)
}

/// Fetch a user-added source manifest (Stremio addon protocol).
/// Returns the parsed manifest JSON; the frontend validates name/resources.
#[tauri::command]
async fn get_manifest(url: String) -> Result<Value, String> {
    let url = url.trim().to_string();
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Source URL must start with http:// or https://".to_string());
    }
    fetch_json(&url).await
}

/// Fetch streams for a title/episode from a user-added source.
/// id is an IMDb id, or imdb:season:episode for an episode.
#[tauri::command]
async fn get_streams(base_url: String, media_type: String, id: String) -> Result<Value, String> {
    let mut base = base_url.trim().trim_end_matches('/').to_string();
    if let Some(stripped) = base.strip_suffix("/manifest.json") {
        base = stripped.to_string();
    }
    if !base.starts_with("https://") && !base.starts_with("http://") {
        return Err("Source URL must start with http:// or https://".to_string());
    }
    let kind = if media_type == "series" { "series" } else { "movie" };
    // id is tt… or tt…:season:episode; encode anything else so it
    // cannot traverse into another path on the addon host.
    let safe_id: String = id.chars().map(|c| {
        if c.is_ascii_alphanumeric() || c == ':' || c == '-' || c == '_' { c } else { '_' }
    }).collect();
    let url = format!("{base}/stream/{kind}/{safe_id}.json");
    fetch_json(&url).await
}


// ---------- native providers (Rust) ----------
// Provider engine: curated native re-implementations of CloudStream
// sources (search + links over plain HTTP) plus a generic best-effort
// engine for repository extensions whose icon reveals their domain.
// CloudStream model, strictly: a provider returns embed pages, the
// extractor registry (load_extractor) resolves each to direct
// streams, and ONLY those reach the frontend. No server player is
// ever rendered — there is no embed fallback anywhere.

#[derive(Debug, Clone, Serialize)]
pub struct ProviderResult {
    pub provider: String,
    pub title: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ProviderStream {
    pub provider: String,
    pub name: String,
    pub quality: Option<String>,
    pub url: String,
    pub kind: String, // "embed" | "direct"
    /// Page the stream was extracted from; CDNs often 403 without it
    /// as Referer, so the frontend plays these through the local
    /// mivo-stream proxy which replays it.
    pub referer: Option<String>,
    /// Canonical per-stream request context (v1.8.10): allowlisted
    /// non-sensitive headers only (Origin/User-Agent/
    /// Accept-Language/X-Requested-With). Cookie/Authorization
    /// never enter this contract, the proxy URL or any log.
    #[serde(default)]
    pub headers: std::collections::BTreeMap<String, String>,
    /// Opaque per-provider session id (v1.8.16). Cookie values
    /// stay in the Rust jar; only this random id crosses to JS.
    #[serde(default, skip_serializing_if = "Option::is_none",
        rename = "sessionId")]
    pub session_id: Option<String>,
    /// Audio variant the extractor actually resolved (v1.8.37):
    /// HiAnime sub/dub embeds name it in the embed URL, but the
    /// direct CDN stream does not, so without this tag a dub
    /// candidate read as "original" and never reached the panel.
    #[serde(default, skip_serializing_if = "Option::is_none",
        rename = "audioLang")]
    pub audio_lang: Option<String>,
}

/// Dub kind named by an embed URL path (…/stream/mal/9253/5/dub).
/// HiAnime's dub servers are the English dub; a bare /dub on an
/// unknown host still proves a dub exists, tagged "dub" so the
/// frontend can resolve it against the provider language.
/// v1.8.128 grace by cleanliness, mirroring the JS commit policy
/// (orchestrator huntShouldStop): clean commits fast, unknown gets
/// a short grace for a clean arrival, dirty-only waits longest.
/// Rust used a flat 150-300ms, so a dirty stream landing first
/// closed the extractor race before a clean sibling arrived.
fn stream_cleanliness_hint(s: &ProviderStream) -> &'static str {
    let text = format!("{} {} {} {}", s.provider, s.name, s.url,
        s.referer.clone().unwrap_or_default()).to_ascii_lowercase();
    for w in ["hardsub", "hard-sub", "burned", "watermark",
              "latanime", "animeultima"] {
        if text.contains(w) { return "dirty"; }
    }
    let host = |u: &str| u.to_ascii_lowercase()
        .split("://").nth(1).unwrap_or("")
        .split(['/', '?', '#', ':']).next().unwrap_or("").to_string();
    for u in [Some(s.url.as_str()), s.referer.as_deref()] {
        if let Some(u) = u {
            let h = host(u);
            if h == "vidrift.net" || h.ends_with(".vidrift.net")
                || h.contains("miruro") {
                return "clean";
            }
        }
    }
    "unknown"
}
fn grace_ms_for(best: &str, dub_pending: bool) -> u64 {
    // Smaller than the JS windows on purpose: graces stack
    // (embed chain inside extractor race inside JS hunt), so the
    // combined dirty-only wait stays near the JS 2.5s budget
    // instead of doubling it.
    match best {
        "clean" => if dub_pending { 700 } else { 200 },
        "dirty" => 1500,
        _ => 500,
    }
}
fn best_cleanliness(streams: &[ProviderStream]) -> &'static str {
    let mut best = "dirty";
    for s in streams {
        match stream_cleanliness_hint(s) {
            "clean" => return "clean",
            "unknown" => best = "unknown",
            _ => {}
        }
    }
    if streams.is_empty() { "unknown" } else { best }
}

fn dub_kind_of_embed(url: &str) -> Option<String> {
    let lower = url.to_ascii_lowercase();
    let path = lower.split("://").nth(1).unwrap_or(&lower);
    let segs: Vec<&str> = path.split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|t| !t.is_empty()).collect();
    if !segs.contains(&"dub") && !segs.contains(&"dubbed") {
        return None;
    }
    if lower.contains("zokoanime") || lower.contains("megaplay")
        || lower.contains("hianime") {
        Some("en".to_string())
    } else {
        Some("dub".to_string())
    }
}

/// Same allowlist as orchestrator.js sanitizeStreamHeaders,
/// enforced again in Rust so no caller can smuggle credentials
/// or header injection through the local proxy.
pub(crate) fn sanitize_stream_headers(
    raw: &std::collections::BTreeMap<String, String>,
) -> std::collections::BTreeMap<String, String> {
    let mut out = std::collections::BTreeMap::new();
    for (k, v) in raw {
        let name = match k.to_ascii_lowercase().as_str() {
            "origin" => "Origin",
            "user-agent" => "User-Agent",
            "accept-language" => "Accept-Language",
            "x-requested-with" => "X-Requested-With",
            _ => continue,
        };
        let value: String = v.chars()
            .filter(|c| *c != '\r' && *c != '\n' && *c != '\0')
            .take(512).collect();
        let value = value.trim().to_string();
        if value.is_empty() { continue; }
        if name == "Origin" {
            if !is_public_http_url(&value) { continue; }
            let origin = value.split('/').take(3)
                .collect::<Vec<_>>().join("/");
            out.insert(name.to_string(), origin);
        } else {
            out.insert(name.to_string(), value);
        }
    }
    out
}
fn parse_proxy_headers(raw: &str) -> std::collections::BTreeMap<String, String> {
    if raw.is_empty() { return Default::default(); }
    let parsed: std::collections::BTreeMap<String, String> =
        serde_json::from_str(raw).unwrap_or_default();
    sanitize_stream_headers(&parsed)
}


// ---------- per-provider session cookies (v1.8.16) ----------
// CloudStream's NiceHttp keeps a cookie jar; Mivo's shared reqwest
// clients had none, so a provider/embed/CDN that set a session
// cookie during search/extraction returned 401/403 (or an HTML
// gate) for the playlist/segments even though extraction had
// "succeeded". The jar lives ONLY in Rust memory, keyed by
// provider identity: cookie values never enter JS candidates,
// proxy URLs, candidate cache, downloads index or logs. JS and
// the local proxy carry only an opaque random session id; Rust
// replays a cookie only when its Domain/Path/Secure/expiry rules
// match the exact request URL, and captures Set-Cookie on every
// hop (redirects are followed manually for provider/proxy
// fetches, because reqwest's automatic following drops the
// intermediate Set-Cookie headers). Sessions are process-local
// by design: a restart re-hunts and re-mints them instead of
// persisting credentials to disk.
#[derive(Clone)]
struct StoredCookie {
    name: String,
    value: String,
    domain: String,
    host_only: bool,
    path: String,
    secure: bool,
    expires_at: i64,
}
#[derive(Clone)]
struct SecretHeader {
    scheme: String,
    host: String,
    name: String,
    value: String,
}
#[derive(Clone)]
struct ProviderSession {
    id: String,
    provider: String,
    cookies: Vec<StoredCookie>,
    secret_headers: Vec<SecretHeader>,
    updated: std::time::Instant,
}
static PROVIDER_SESSIONS: Mutex<Option<HashMap<String, ProviderSession>>> =
    Mutex::new(None);
const SESSION_IDLE_TTL: Duration = Duration::from_secs(24 * 3600);
const SESSION_COOKIE_TTL: i64 = 12 * 3600;
const SESSION_COOKIE_MAX_TTL: i64 = 30 * 24 * 3600;

fn session_provider_key(provider: &str) -> String {
    let key: String = provider.trim().to_ascii_lowercase().chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
            c
        } else { '-' })
        .take(80).collect();
    let key = key.trim_matches('-').to_string();
    if key.is_empty() { "server".to_string() } else { key }
}
fn session_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64).unwrap_or(0)
}
fn prune_sessions(map: &mut HashMap<String, ProviderSession>) {
    let now = session_now();
    map.retain(|_, s| s.updated.elapsed() < SESSION_IDLE_TTL);
    for s in map.values_mut() {
        s.cookies.retain(|c| c.expires_at > now);
    }
    // Bounded memory on old hardware: oldest sessions go first.
    while map.len() > 128 {
        let oldest = map.iter()
            .min_by_key(|(_, s)| s.updated)
            .map(|(k, _)| k.clone());
        match oldest {
            Some(k) => { map.remove(&k); }
            None => break,
        }
    }
}
fn ensure_provider_session(provider: &str) -> String {
    let key = session_provider_key(provider);
    let mut guard = PROVIDER_SESSIONS.lock()
        .unwrap_or_else(|e| e.into_inner());
    let map = guard.get_or_insert_with(HashMap::new);
    prune_sessions(map);
    if let Some(s) = map.get_mut(&key) {
        s.updated = std::time::Instant::now();
        return s.id.clone();
    }
    let id = format!("{:032x}", rand::random::<u128>());
    map.insert(key.clone(), ProviderSession {
        id: id.clone(), provider: key, cookies: Vec::new(),
        secret_headers: Vec::new(), updated: std::time::Instant::now(),
    });
    id
}
fn session_id_for_provider(provider: &str) -> Option<String> {
    Some(ensure_provider_session(provider))
}
fn provider_for_session_id(session_id: &str) -> Option<String> {
    if session_id.len() != 32
        || !session_id.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let mut guard = PROVIDER_SESSIONS.lock()
        .unwrap_or_else(|e| e.into_inner());
    let map = guard.as_mut()?;
    prune_sessions(map);
    map.values().find(|s| s.id == session_id)
        .map(|s| s.provider.clone())
}
/// (scheme, host, path) for a public http(s) URL; host keeps www.
fn http_url_parts(url: &str) -> Option<(String, String, String)> {
    if !is_public_http_url(url) { return None; }
    let (scheme, rest) = url.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "http" && scheme != "https" { return None; }
    let (authority, path) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, "/"),
    };
    if authority.contains('@') { return None; }
    let host = if authority.starts_with('[') {
        authority.split(']').next()?.trim_start_matches('[')
    } else {
        authority.split(':').next()?
    }.trim_end_matches('.').to_ascii_lowercase();
    if host.is_empty() { return None; }
    let path = path.split(['?', '#']).next().unwrap_or("/");
    Some((scheme, host,
        if path.is_empty() { "/".to_string() } else { path.to_string() }))
}
fn cookie_domain_matches(host: &str, domain: &str, host_only: bool) -> bool {
    if host_only { return host == domain; }
    host == domain || host.ends_with(&format!(".{domain}"))
}
fn cookie_path_matches(request_path: &str, cookie_path: &str) -> bool {
    if request_path == cookie_path { return true; }
    if !request_path.starts_with(cookie_path) { return false; }
    cookie_path.ends_with('/')
        || request_path.as_bytes().get(cookie_path.len()) == Some(&b'/')
}
fn valid_cookie_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 128 && name.chars().all(|c|
        c.is_ascii_alphanumeric()
        || "!#$%&'*+-.^_`|~".contains(c))
}
fn valid_cookie_value(value: &str) -> bool {
    value.len() <= 4096
        && !value.chars().any(|c| c.is_control() || c == ';')
}
/// IMF-fixdate ("Wed, 21 Oct 2015 07:28:00 GMT") -> unix seconds.
fn parse_http_date(value: &str) -> Option<i64> {
    let parts: Vec<&str> = value.split_whitespace().collect();
    if parts.len() < 5 { return None; }
    let day: i64 = parts[1].parse().ok()?;
    let month = match parts[2] {
        "Jan" => 1, "Feb" => 2, "Mar" => 3, "Apr" => 4,
        "May" => 5, "Jun" => 6, "Jul" => 7, "Aug" => 8,
        "Sep" => 9, "Oct" => 10, "Nov" => 11, "Dec" => 12,
        _ => return None,
    };
    let year: i64 = parts[3].parse().ok()?;
    let mut hms = parts[4].split(':');
    let hour: i64 = hms.next()?.parse().ok()?;
    let min: i64 = hms.next()?.parse().ok()?;
    let sec: i64 = hms.next()?.parse().ok()?;
    if !(1..=31).contains(&day) || !(1970..=2100).contains(&year)
        || hour > 23 || min > 59 || sec > 60 {
        return None;
    }
    // Days from civil date (Howard Hinnant's algorithm).
    let y = if month <= 2 { year - 1 } else { year };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some(days * 86400 + hour * 3600 + min * 60 + sec)
}
fn parse_set_cookie(header: &str, request_url: &str)
    -> Option<(StoredCookie, bool)>
{
    let (scheme, host, req_path) = http_url_parts(request_url)?;
    let mut parts = header.split(';');
    let (name, value) = parts.next()?.trim().split_once('=')?;
    let name = name.trim().to_string();
    let value = value.trim().trim_matches('"').to_string();
    if !valid_cookie_name(&name) || !valid_cookie_value(&value) {
        return None;
    }
    let mut domain = host.clone();
    let mut host_only = true;
    let mut path: Option<String> = None;
    let mut secure = false;
    let mut max_age: Option<i64> = None;
    let mut expires: Option<i64> = None;
    for attr in parts {
        let attr = attr.trim();
        let (k, v) = match attr.split_once('=') {
            Some((k, v)) => (k.trim().to_ascii_lowercase(),
                v.trim().trim_matches('"').to_string()),
            None => (attr.to_ascii_lowercase(), String::new()),
        };
        match k.as_str() {
            "domain" => {
                let d = v.trim_start_matches('.')
                    .trim_end_matches('.').to_ascii_lowercase();
                // A site may widen to a parent domain, never to a
                // public suffix or an unrelated host.
                const PUBLIC_SUFFIXES: &[&str] = &[
                    "com", "net", "org", "io", "co", "me", "tv", "cc",
                    "co.uk", "org.uk", "com.eg", "com.sa", "com.au",
                    "co.jp", "com.br", "github.io",
                ];
                if d.contains('.') && !PUBLIC_SUFFIXES.contains(&d.as_str())
                    && cookie_domain_matches(&host, &d, false)
                    && d.chars().all(|c| c.is_ascii_alphanumeric()
                        || c == '.' || c == '-') {
                    domain = d;
                    host_only = false;
                } else {
                    return None;
                }
            }
            "path" => {
                if v.starts_with('/') && v.len() <= 512
                    && !v.chars().any(|c| c.is_control()) {
                    path = Some(v);
                }
            }
            "secure" => secure = true,
            "max-age" => max_age = v.parse::<i64>().ok(),
            "expires" => expires = parse_http_date(&v),
            _ => {}
        }
    }
    if name.starts_with("__Secure-") && (!secure || scheme != "https") {
        return None;
    }
    if name.starts_with("__Host-")
        && (!secure || scheme != "https" || !host_only
            || path.as_deref() != Some("/")) {
        return None;
    }
    let path = path.unwrap_or_else(|| {
        // RFC 6265 default-path: the request directory.
        match req_path.rfind('/') {
            Some(0) | None => "/".to_string(),
            Some(i) => req_path[..i].to_string(),
        }
    });
    let now = session_now();
    let delete = max_age.map(|m| m <= 0).unwrap_or(false)
        || expires.map(|e| e <= now).unwrap_or(false);
    let expires_at = if let Some(m) = max_age {
        now.saturating_add(m.min(SESSION_COOKIE_MAX_TTL))
    } else if let Some(e) = expires {
        e.min(now + SESSION_COOKIE_MAX_TTL)
    } else {
        now + SESSION_COOKIE_TTL
    };
    Some((StoredCookie { name, value, domain, host_only, path,
        secure, expires_at }, delete))
}
fn store_cookie(session: &mut ProviderSession, cookie: StoredCookie,
                delete: bool) -> bool {
    let before = session.cookies.len();
    session.cookies.retain(|c| !(c.name == cookie.name
        && c.domain == cookie.domain && c.path == cookie.path));
    if delete {
        return session.cookies.len() != before;
    }
    session.cookies.push(cookie);
    if session.cookies.len() > 200 {
        let excess = session.cookies.len() - 200;
        session.cookies.drain(..excess);
    }
    session.updated = std::time::Instant::now();
    true
}
/// Capture every Set-Cookie on a response into the provider jar.
/// Returns true when a cookie was stored/removed (a 401/403 that
/// just minted a session cookie is worth exactly one retry).
fn capture_set_cookies(provider: &str, final_url: &str,
                       headers: &reqwest::header::HeaderMap) -> bool {
    let values: Vec<String> = headers
        .get_all(reqwest::header::SET_COOKIE).iter()
        .filter_map(|v| v.to_str().ok().map(|s| s.to_string()))
        .collect();
    if values.is_empty() { return false; }
    let key = session_provider_key(provider);
    ensure_provider_session(provider);
    let mut guard = PROVIDER_SESSIONS.lock()
        .unwrap_or_else(|e| e.into_inner());
    let Some(map) = guard.as_mut() else { return false };
    prune_sessions(map);
    let Some(session) = map.get_mut(&key) else { return false };
    let mut changed = false;
    for value in &values {
        if let Some((cookie, delete)) = parse_set_cookie(value, final_url) {
            changed |= store_cookie(session, cookie, delete);
        }
    }
    changed
}
fn cookie_header_for(provider: &str, url: &str) -> Option<String> {
    let (scheme, host, path) = http_url_parts(url)?;
    let key = session_provider_key(provider);
    let mut guard = PROVIDER_SESSIONS.lock()
        .unwrap_or_else(|e| e.into_inner());
    let map = guard.as_mut()?;
    prune_sessions(map);
    let session = map.get(&key)?;
    let now = session_now();
    let mut pairs: Vec<String> = Vec::new();
    let mut total = 0usize;
    // Longest path first, as browsers order the Cookie header.
    let mut cookies: Vec<&StoredCookie> = session.cookies.iter()
        .filter(|c| c.expires_at > now
            && (!c.secure || scheme == "https")
            && cookie_domain_matches(&host, &c.domain, c.host_only)
            && cookie_path_matches(&path, &c.path))
        .collect();
    cookies.sort_by_key(|c| std::cmp::Reverse(c.path.len()));
    for c in cookies {
        let pair = format!("{}={}", c.name, c.value);
        if total + pair.len() > 8192 { break; }
        total += pair.len() + 2;
        pairs.push(pair);
    }
    if pairs.is_empty() { None } else { Some(pairs.join("; ")) }
}
fn secret_headers_for(provider: &str, url: &str)
    -> Vec<(String, String)>
{
    let Some((scheme, host, _)) = http_url_parts(url) else {
        return Vec::new();
    };
    let key = session_provider_key(provider);
    let guard = PROVIDER_SESSIONS.lock()
        .unwrap_or_else(|e| e.into_inner());
    let Some(map) = guard.as_ref() else { return Vec::new() };
    let Some(session) = map.get(&key) else { return Vec::new() };
    session.secret_headers.iter()
        .filter(|h| h.scheme == scheme && h.host == host)
        .map(|h| (h.name.clone(), h.value.clone())).collect()
}
/// Replay the provider jar on one outbound request. Only cookies
/// whose scope matches this URL and secret headers declared for
/// this exact scheme+host are attached -- nothing crosses sites.
fn apply_session_to_request(mut req: reqwest::RequestBuilder,
                            provider: &str, url: &str)
    -> reqwest::RequestBuilder
{
    if let Some(cookie) = cookie_header_for(provider, url) {
        req = req.header(reqwest::header::COOKIE, cookie);
    }
    for (name, value) in secret_headers_for(provider, url) {
        req = req.header(name.as_str(), value.as_str());
    }
    req
}
pub(crate) fn apply_session_id_to_request(req: reqwest::RequestBuilder,
                               session_id: Option<&str>, url: &str)
    -> reqwest::RequestBuilder
{
    match session_id.and_then(provider_for_session_id) {
        Some(provider) => apply_session_to_request(req, &provider, url),
        None => req,
    }
}
/// Explicit session context declared by an add-on
/// (behaviorHints.proxyHeaders.request Cookie/Authorization).
/// It is registered straight into the Rust jar, scoped to the
/// stream's exact host; JS keeps only the opaque session id and
/// the candidate/cache/log never see the values. An empty
/// registration still mints a jar so playlist/segment Set-Cookie
/// responses are captured and replayed behind playback.
fn register_explicit_session(provider: &str, url: &str,
                             cookie: Option<&str>,
                             authorization: Option<&str>)
    -> Option<String>
{
    let (scheme, host, _) = http_url_parts(url)?;
    let id = ensure_provider_session(provider);
    let key = session_provider_key(provider);
    let mut guard = PROVIDER_SESSIONS.lock()
        .unwrap_or_else(|e| e.into_inner());
    let session = guard.as_mut()?.get_mut(&key)?;
    if let Some(raw) = cookie.map(str::trim).filter(|v| !v.is_empty()) {
        for pair in raw.split(';').take(64) {
            let Some((name, value)) = pair.trim().split_once('=') else {
                continue;
            };
            let name = name.trim().to_string();
            let value = value.trim().trim_matches('"').to_string();
            if valid_cookie_name(&name) && valid_cookie_value(&value) {
                store_cookie(session, StoredCookie {
                    name, value, domain: host.clone(), host_only: true,
                    path: "/".to_string(), secure: scheme == "https",
                    expires_at: session_now() + SESSION_COOKIE_TTL,
                }, false);
            }
        }
    }
    if let Some(value) = authorization.map(str::trim)
        .filter(|v| !v.is_empty() && v.len() <= 4096
            && !v.chars().any(|c| c.is_control())) {
        session.secret_headers.retain(|h| !(h.scheme == scheme
            && h.host == host && h.name == "Authorization"));
        session.secret_headers.push(SecretHeader {
            scheme, host, name: "Authorization".to_string(),
            value: value.to_string(),
        });
        if session.secret_headers.len() > 16 {
            let excess = session.secret_headers.len() - 16;
            session.secret_headers.drain(..excess);
        }
    }
    session.updated = std::time::Instant::now();
    Some(id)
}
#[tauri::command]
fn register_stream_session(provider: String, url: String,
                           cookie: Option<String>,
                           authorization: Option<String>)
    -> Option<String>
{
    register_explicit_session(&provider, &url,
        cookie.as_deref(), authorization.as_deref())
}
pub(crate) fn capture_set_cookies_for_session_id(
    session_id: Option<&str>, final_url: &str,
    headers: &reqwest::header::HeaderMap) -> bool
{
    match session_id.and_then(provider_for_session_id) {
        Some(provider) => capture_set_cookies(&provider, final_url, headers),
        None => false,
    }
}
pub(crate) fn valid_session_id(session_id: &str) -> bool {
    provider_for_session_id(session_id).is_some()
}


fn url_encode(q: &str) -> String {
    let mut out = String::new();
    for b in q.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}


fn html_unescape(t: &str) -> String {
    t.replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#039;", "'")
        .replace("\\u003a", ":").replace("\\u003A", ":")
        .replace("\\u0026", "&").replace("\\x2f", "/").replace("\\x2F", "/")
        .replace("\\x3a", ":").replace("\\x3A", ":")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
}

/// Percent-decode a URL path segment for display/matching.
fn pct_decode(t: &str) -> String {
    let bytes = t.as_bytes();
    let mut out: Vec<u8> = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(n) = u8::from_str_radix(&t[i + 1..i + 3], 16) {
                out.push(n);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

// ---------- generic native provider engine ----------
// CloudStream .cs3 plugins are Android dex and cannot run in Tauri.
// Instead, each source is re-implemented natively: a curated spec
// (base URL + search templates + watch suffixes) drives one generic
// engine that searches the site, parses result anchors, opens the
// title page and extracts embed iframes / direct streams. Extensions
// without a curated spec still get a best-effort attempt when their
// repository icon reveals the site domain (favicon service parameter
// or site-hosted icon) — those are labelled honestly in the UI and
// only curated, verified providers are marked Ready.

/// How a curated provider adapter actually talks to its site —
/// the desktop equivalent of a CloudStream MainAPI subclass shape.
/// Generic = search templates + anchor parsing + watch suffixes;
/// Api = the site's own episode/server JSON API carries the
/// servers (HiAnime).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum ProviderKind { Generic, Api }

#[derive(Clone, Copy)]
struct ProviderSpec {
    kind: ProviderKind,
    internal: &'static str,
    name: &'static str,
    language: &'static str,
    base: &'static str,
    /// Mirror base URLs tried after `base` (sites move domains often).
    mirrors: &'static [&'static str],
    /// Search URL templates; "{q}" is replaced with the encoded query.
    search: &'static [&'static str],
    /// Suffixes appended to a title page to reach its watch page.
    watch: &'static [&'static str],
    verified: bool,
}

const PROVIDERS: &[ProviderSpec] = &[
    // v1.8.103: NO Arabic sources at all (his order «قولتك مفيش
    // مصادر عربيه»). Foreign clean sources only; honest failure
    // beats a burned-subtitle Arabic stream.
    // v1.8.53: mycima.io answers 200 but every link on it points at
    // mycima.fly, so the shell was being searched instead of the site.
    // The live host leads now and the shell stays behind as a mirror.
    ProviderSpec { kind: ProviderKind::Api, internal: "HiAnime", name: "HiAnime", language: "en",
        base: "https://hianime.fm", mirrors: &[], search: &["/search?keyword={q}", "/search?q={q}"], watch: &[""], verified: true },
    ProviderSpec { kind: ProviderKind::Generic, internal: "AnimeGG", name: "AnimeGG", language: "en",
        base: "https://www.animegg.org", mirrors: &[], search: &["/search?q={q}"], watch: &[""], verified: true },
    // v1.8.53: /?s={q} answers with the site's generic listing (89
    // anchors, none for the searched title); /?keyword={q} returns the
    // real rows, so the keyword shape goes first and the old one stays
    // as the fallback.
    ProviderSpec { kind: ProviderKind::Generic, internal: "GogoAnime", name: "GogoAnime", language: "en",
        base: "https://gogoanime.by", mirrors: &[], search: &["/?keyword={q}", "/?s={q}"], watch: &["/watch/", ""], verified: true },
    ProviderSpec { kind: ProviderKind::Generic, internal: "Reanime", name: "Reanime", language: "en",
        base: "https://reanime.cz", mirrors: &[], search: &["/search?q={q}"], watch: &[""], verified: true },
    // v1.8.39 add-source pass: current domains from maintained
    // provider definitions (2026-12-17); unverified until a live
    // search/playback on the user's PC proves each one.
    // v1.8.95 foreign clean sources, probed 2026-12-19 from the
    // check environment: SFlix /search/{q} returns title pages
    // whose embeds include a direct-HLS page; AniWatch
    // /search?keyword={q} returns anime title pages. Unverified
    // until his PC proves playback.
    ProviderSpec { kind: ProviderKind::Generic, internal: "SFlix", name: "SFlix", language: "en",
        base: "https://sflix2.me", mirrors: &[], search: &["/search/{q}", "/?s={q}"], watch: &["", "/watch/"], verified: false },
    ProviderSpec { kind: ProviderKind::Generic, internal: "AniWatch", name: "AniWatch", language: "en",
        base: "https://aniwatch.cx", mirrors: &[], search: &["/search?q={q}"], watch: &["", "/watch/"], verified: false },
    // v1.8.96 foreign clean sources round 2, probed 2026-12-19:
    // Miruro watch SSR carries direct HLS; Anikoto ajax chain
    // proven to embed; HydraHD ajax server list proven.
    ProviderSpec { kind: ProviderKind::Generic, internal: "Miruro", name: "Miruro", language: "en",
        base: "https://miruro.to", mirrors: &["https://miruro.tv"], search: &["/search?q={q}"], watch: &[""], verified: false },
    ProviderSpec { kind: ProviderKind::Generic, internal: "Anikoto", name: "Anikoto", language: "en",
        base: "https://anikoto.cz", mirrors: &[], search: &["/search?keyword={q}"], watch: &[""], verified: false },
    ProviderSpec { kind: ProviderKind::Generic, internal: "HydraHD", name: "HydraHD", language: "en",
        base: "https://hydrahd.app", mirrors: &["https://hydrahd.com"], search: &["/index.php?menu=search&query={q}"], watch: &[""], verified: false },
    ProviderSpec { kind: ProviderKind::Generic, internal: "SuperStream", name: "SuperStream", language: "en",
        base: "https://www.showbox.media", mirrors: &[], search: &["/search?q={q}", "/?s={q}"], watch: &["/watch/", ""], verified: false },
];

const GENERIC_SEARCH: &[&str] = &["/?s={q}", "/search?q={q}", "/search/{q}"];
const GENERIC_WATCH: &[&str] = &["/watch/", "/watch", ""];

fn provider_client() -> Result<reqwest::Client, String> {
    // ONE shared client for every provider/extractor fetch: building
    // a fresh client per request meant a new TLS handshake for every
    // page of every server hunt — slow on old hardware and a common
    // cause of hunt timeouts. The shared pool reuses connections.
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c.clone());
    }
    let client = reqwest::Client::builder()
        .redirect(safe_redirect_policy())
        .timeout(Duration::from_secs(6))
        // Was from_secs(2500) — a 2500-SECOND connect timeout
        // (only the 6s total timeout saved it). Milliseconds.
        .connect_timeout(Duration::from_millis(2500))
        .pool_max_idle_per_host(32)
        .pool_idle_timeout(Duration::from_secs(90))
        .tcp_keepalive(Duration::from_secs(30))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36")
        .build()
        .map_err(|e| e.to_string())?;
    let _ = CLIENT.set(client.clone());
    Ok(client)
}

fn provider_client_manual() -> Result<reqwest::Client, String> {
    // Redirects are followed manually in fetch_page_ctx so every
    // hop's Set-Cookie lands in the provider jar; reqwest's
    // automatic following would drop the intermediate headers.
    static CLIENT: std::sync::OnceLock<reqwest::Client> =
        std::sync::OnceLock::new();
    if let Some(c) = CLIENT.get() { return Ok(c.clone()); }
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(6))
        .connect_timeout(Duration::from_millis(2500))
        .pool_max_idle_per_host(32)
        .pool_idle_timeout(Duration::from_secs(90))
        .tcp_keepalive(Duration::from_secs(30))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36")
        .build()
        .map_err(|e| e.to_string())?;
    let _ = CLIENT.set(client.clone());
    Ok(client)
}


// ---------- a challenge page, rendered once (v1.8.159) ----------
// A Cloudflare managed challenge is a JavaScript gate. No header set
// passes it (measured 2026-12-22: 403 "Just a moment..." with a full
// Chrome UA and Sec-Fetch-* on). Windows ships WebView2 with the app,
// so the page can be rendered the way the user's own browser renders
// it. The window is hidden, incognito (WebView2's non-persistent data
// store, so no cookie from these hosts outlives the call) and
// destroyed when the fetch ends. Nothing is typed into it: if a host
// answers the challenge and then asks for an account, this returns
// what it got and the extractor finds no stream. No sign-in, no
// paywall, no stored credential.
/// One render slot for the whole app: a Cloudflare challenge is rendered
/// by one hidden window at a time, and a caller that finds the slot busy
/// waits for it instead of failing on the spot. The wait is bounded, so a
/// queue can never turn into a hang.
const BROWSER_SLOT_WAIT_MS: u64 = 12_000;
/// How long a challenge gets to clear. Chosen against his one-second
/// start target, not against the queue: a host that needs fourteen
/// seconds to render was never going to meet a one second start, so the
/// budget belongs short and the fall-through belongs fast (a source that
/// answers with no media is already classified and dropped in one page
/// fetch). The queue's job is to make a challenged host rare, not to be
/// bought with a longer budget.
const BROWSER_RENDER_BUDGET_MS: u64 = 8_000;
static BROWSER_FETCH_BUSY: Mutex<Option<bool>> = Mutex::new(None);

/// What a caller does about the render slot. Pure, so the rule can be
/// tested without a window or a runtime.
#[derive(Debug, PartialEq)]
enum SlotDecision { Acquired, Wait, GiveUp }

fn slot_decision(busy: bool, waited_ms: u64) -> SlotDecision {
    if !busy {
        SlotDecision::Acquired
    } else if waited_ms >= BROWSER_SLOT_WAIT_MS {
        SlotDecision::GiveUp
    } else {
        SlotDecision::Wait
    }
}

/// Holds the render slot for as long as it lives and gives it back on
/// drop, so an early return or a panic on the way out cannot leave the
/// slot stuck busy for the rest of the app run.
struct BrowserSlot;

impl Drop for BrowserSlot {
    fn drop(&mut self) {
        *BROWSER_FETCH_BUSY.lock().unwrap() = Some(false);
    }
}

/// Wait for the single render slot, up to BROWSER_SLOT_WAIT_MS.
async fn acquire_browser_slot() -> Option<BrowserSlot> {
    let start = std::time::Instant::now();
    loop {
        {
            let mut busy = BROWSER_FETCH_BUSY.lock().unwrap();
            let waited = start.elapsed().as_millis() as u64;
            match slot_decision(busy.unwrap_or(false), waited) {
                SlotDecision::Acquired => {
                    *busy = Some(true);
                    return Some(BrowserSlot);
                }
                SlotDecision::GiveUp => return None,
                SlotDecision::Wait => { /* drop the lock before sleeping */ }
            }
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
}
/// One webview attempt per host, but not for the rest of the app run:
/// a host that spent its shot at 21:04 and failed must be able to try
/// again at 21:20 without him restarting the app. Without this, every
/// film after the first failed instantly on a host whose single attempt
/// had already been used.
const BROWSER_FETCH_HOST_TTL: std::time::Duration =
    std::time::Duration::from_secs(600);
static BROWSER_FETCH_HOSTS: Mutex<Option<
    std::collections::HashMap<String, std::time::Instant>>> = Mutex::new(None);
static BROWSER_FETCH_SEQ: Mutex<Option<u64>> = Mutex::new(None);

/// Prune hosts whose attempt has aged out, then decide whether this
/// host may use the webview now (and record the attempt if it may).
/// Pure so the rule is testable without opening a window.
fn host_attempt_allowed(
    map: &mut std::collections::HashMap<String, std::time::Instant>,
    host: &str,
    now: std::time::Instant,
) -> bool {
    map.retain(|_, t| now.saturating_duration_since(*t) < BROWSER_FETCH_HOST_TTL);
    if map.contains_key(host) {
        return false;
    }
    map.insert(host.to_string(), now);
    true
}

/// The interstitial, not a dead host. Kept narrow on purpose: a real
/// page that merely mentions Cloudflare must not be re-fetched.
fn challenge_page(body: &str) -> bool {
    let l = body.to_ascii_lowercase();
    (l.contains("just a moment") && l.contains("cloudflare"))
        || l.contains("cf-chl")
        || l.contains("__cf_chl_opt")
        || l.contains("challenge-platform")
        || (l.contains("attention required") && l.contains("cloudflare"))
        || l.contains("enable javascript and cookies to continue")
}

/// eval_with_callback hands back a JSON-encoded value; the DOM is a
/// JSON string in the normal case and a bare string otherwise.
fn eval_string_value(raw: &str) -> String {
    let t = raw.trim();
    if t.starts_with('"') {
        if let Ok(v) = serde_json::from_str::<String>(t) {
            return v;
        }
    }
    t.to_string()
}

const JS_READ_DOM: &str =
    "(function(){try{return document.documentElement?document.documentElement.outerHTML:''}catch(e){return ''}})()";

fn host_key_of(url: &str) -> String {
    url.split("://").nth(1).unwrap_or(url)
        .split('/').next().unwrap_or("")
        .to_ascii_lowercase()
}

/// One hidden webview, one attempt per host per ten minutes. Returns
/// the rendered DOM once the challenge has cleared.
async fn browser_fetch_html(url: &str, timeout_ms: u64) -> Result<String, String> {
    let app = APP_HANDLE.get().cloned()
        .ok_or_else(|| "browser fetch unavailable".to_string())?;
    if !is_public_http_url(url) {
        return Err("Refused non-public URL".to_string());
    }
    // The host gate comes first: a host that already spent its attempt
    // must not take the render slot away from a host that still has one.
    let host = host_key_of(url);
    {
        let mut hosts = BROWSER_FETCH_HOSTS.lock().unwrap();
        let map = hosts.get_or_insert_with(std::collections::HashMap::new);
        if !host_attempt_allowed(map, &host, std::time::Instant::now()) {
            return Err("browser fetch already tried".to_string());
        }
    }
    // One render at a time, and a caller waits for the slot instead of
    // losing its attempt to whoever happened to be rendering.
    let _slot = match acquire_browser_slot().await {
        Some(slot) => slot,
        None => {
            log_line("browser-slot", &format!("gaveup host={} waited_ms={}",
                    host, BROWSER_SLOT_WAIT_MS));
            return Err("browser slot busy".to_string());
        }
    };
    let out = browser_fetch_inner(&app, url, timeout_ms).await;
    match &out {
        Ok(html) => log_line("browser-fetch", &format!(
            "ok host={} bytes={}", host_key_of(url), html.len())),
        Err(e) => log_line("browser-fetch", &format!(
            "fail host={} reason={}", host_key_of(url), e)),
    }
    out
}

async fn browser_fetch_inner(app: &tauri::AppHandle, url: &str,
                             timeout_ms: u64) -> Result<String, String> {
    use tauri::Manager;
    let seq = {
        let mut s = BROWSER_FETCH_SEQ.lock().unwrap();
        let v = s.unwrap_or(0) + 1;
        *s = Some(v);
        v
    };
    let label = format!("cfetch{seq}");
    let parsed = url.parse()
        .map_err(|e| format!("bad url: {e}"))?;
    // Window creation belongs to the main thread; the result comes back
    // through this slot so the async caller never blocks the loop.
    let built: std::sync::Arc<Mutex<Option<Result<(), String>>>> =
        std::sync::Arc::new(Mutex::new(None));
    let built_tx = built.clone();
    let app_main = app.clone();
    let label_main = label.clone();
    app.run_on_main_thread(move || {
        let r = tauri::WebviewWindowBuilder::new(&app_main, &label_main,
                tauri::WebviewUrl::External(parsed))
            .title("mivo")
            .visible(false)
            .skip_taskbar(true)
            .decorations(false)
            .incognito(true)
            .build()
            .map(|_| ())
            .map_err(|e| e.to_string());
        *built_tx.lock().unwrap() = Some(r);
    }).map_err(|e| e.to_string())?;
    let create_deadline = tokio::time::Instant::now()
        + Duration::from_millis(5000);
    loop {
        let ready = { built.lock().unwrap().clone() };
        if let Some(r) = ready {
            r?;
            break;
        }
        if tokio::time::Instant::now() >= create_deadline {
            return Err("browser window did not open".to_string());
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let dom: std::sync::Arc<Mutex<Option<String>>> =
        std::sync::Arc::new(Mutex::new(None));
    let deadline = tokio::time::Instant::now() + Duration::from_millis(timeout_ms);
    let mut out: Result<String, String> =
        Err("browser fetch timed out".to_string());
    let mut saw_challenge = false;
    loop {
        if tokio::time::Instant::now() >= deadline {
            break;
        }
        tokio::time::sleep(Duration::from_millis(800)).await;
        let Some(win) = app.get_webview_window(&label) else { break };
        let dom_tx = dom.clone();
        { *dom.lock().unwrap() = None; }
        if win.eval_with_callback(JS_READ_DOM, move |v| {
            if let Ok(mut slot) = dom_tx.lock() {
                *slot = Some(v);
            }
        }).is_err() {
            break;
        }
        let probe_deadline = tokio::time::Instant::now()
            + Duration::from_millis(1500);
        loop {
            let got = { dom.lock().unwrap().take() };
            if let Some(raw) = got {
                let html = eval_string_value(&raw);
                if html.len() > 512 {
                    if challenge_page(&html) {
                        saw_challenge = true;
                    } else {
                        out = Ok(html);
                    }
                }
                break;
            }
            if tokio::time::Instant::now() >= probe_deadline {
                break;
            }
            tokio::time::sleep(Duration::from_millis(60)).await;
        }
        if out.is_ok() {
            break;
        }
    }
    let app_close = app.clone();
    let label_close = label.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(w) = app_close.get_webview_window(&label_close) {
            let _ = w.destroy();
        }
    });
    if out.is_err() && saw_challenge {
        return Err("challenge not passed".to_string());
    }
    out
}

async fn fetch_page(url: &str) -> Result<String, String> {
    fetch_page_ref(url, None).await
}

/// The whole error chain, one line: wrapper, then every source down to
/// the OS error. `{:#}` does not do this for reqwest - its Display does
/// not honour the alternate flag - so the chain has to be walked by
/// hand or DNS, connect, TLS and reset stay indistinguishable, which is
/// exactly the question his 22 Dec log could not answer.
fn error_chain(err: &dyn std::error::Error) -> String {
    let mut out = err.to_string();
    let mut source = err.source();
    while let Some(s) = source {
        let next = s.to_string();
        if !next.is_empty() && !out.contains(&next) {
            out.push_str(" <- ");
            out.push_str(&next);
        }
        source = s.source();
    }
    out
}

/// Dropped-connection failures are worth one retry; timeouts,
/// DNS and TLS failures will not change 250ms later.
fn fetch_error_retryable(err: &str) -> bool {
    let e = err.to_ascii_lowercase();
    ["closed", "reset", "eof", "broken pipe", "connection aborted"]
        .iter().any(|m| e.contains(m))
        && !e.contains("timed out") && !e.contains("timeout")
}

async fn fetch_page_ref(url: &str, referer: Option<&str>) -> Result<String, String> {
    fetch_page_ctx(url, referer, None).await
}

enum FetchPageError {
    Http(u16),
    /// 401/403 that just minted a session cookie we had not sent:
    /// exactly one retry with the jar attached can heal it.
    CookieGate,
    Transport(String),
}

async fn fetch_page_once(url: &str, referer: Option<&str>,
                         provider: Option<&str>)
    -> Result<String, FetchPageError>
{
    let mut current = url.to_string();
    for _hop in 0..=10 {
        let mut req = provider_client_manual()
            .map_err(FetchPageError::Transport)?
            .get(&current)
            .header("Accept-Language", "ar,en;q=0.8")
            .header("Accept", "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8")
            .header("sec-ch-ua", "\"Chromium\";v=\"124\", \"Google Chrome\";v=\"124\", \"Not-A.Brand\";v=\"99\"")
            .header("sec-ch-ua-mobile", "?0")
            .header("sec-ch-ua-platform", "\"Windows\"");
        if let Some(r) = referer {
            req = req.header("Referer", r);
        }
        let sent_cookie = provider
            .map(|p| cookie_header_for(p, &current).is_some())
            .unwrap_or(false);
        if let Some(p) = provider {
            req = apply_session_to_request(req, p, &current);
        }
        // reqwest's Display does not expand the source chain, so
        // error_chain walks source() by hand. Without it every failure reads
        // "error sending request for url (host)" and DNS, connect, TLS and reset
        // are indistinguishable - which is exactly the question his 22 Dec
        // log could not answer.
        let resp = req.send().await
            .map_err(|e| FetchPageError::Transport(error_chain(&e)))?;
        let status = resp.status().as_u16();
        let final_url = resp.url().to_string();
        let captured = provider
            .map(|p| capture_set_cookies(p, &final_url, resp.headers()))
            .unwrap_or(false);
        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            if let Some(location) = resp.headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| absolutize(&final_url, v))
                .filter(|v| is_public_http_url(v)) {
                current = location;
                continue;
            }
            return Err(FetchPageError::Http(status));
        }
        if !resp.status().is_success() {
            if provider.is_some() && matches!(status, 401 | 403)
                && captured && !sent_cookie {
                return Err(FetchPageError::CookieGate);
            }
            return Err(FetchPageError::Http(status));
        }
        // Bounded body (v1.8.18 hardening): provider/embed HTML
        // is untrusted; an endless or gigantic page must not be
        // streamed whole into RAM on a low-end machine.
        const MAX_PAGE_BYTES: usize = 8 * 1024 * 1024;
        if resp.content_length()
            .map(|n| n as usize > MAX_PAGE_BYTES).unwrap_or(false) {
            return Err(FetchPageError::Transport(
                "page too large".to_string()));
        }
        let charset = resp.headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.to_ascii_lowercase()
                .split("charset=").nth(1)
                .map(|s| s.trim().trim_matches('"').to_string()));
        // Kept for the one diagnostic line below: a page that answers
        // 200 with a consent or challenge body is indistinguishable from
        // a page whose markup changed unless the mime, the encoding and
        // the size are recorded. Host only, never the URL.
        let page_type = resp.headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("-")
            .split(';').next().unwrap_or("-").to_string();
        let page_encoding = resp.headers()
            .get(reqwest::header::CONTENT_ENCODING)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("-").to_string();
        let mut resp = resp;
        let mut body: Vec<u8> = Vec::new();
        while let Some(chunk) = resp.chunk().await
            .map_err(|e| FetchPageError::Transport(
                format!("{} encoding={page_encoding}", error_chain(&e))))? {
            if body.len() + chunk.len() > MAX_PAGE_BYTES {
                return Err(FetchPageError::Transport(
                    "page too large".to_string()));
            }
            body.extend_from_slice(&chunk);
        }
        // One line per page fetched, host only: status, mime, encoding
        // and real size. This is what tells "markup changed" apart from
        // "the server answered with a block page" on the next run.
        {
            let host = final_url.split("://").nth(1).unwrap_or(&final_url)
                .split('/').next().unwrap_or("-");
            log_line("fetch", &format!(
                "page host={host} status={status} mime={page_type} encoding={page_encoding} bytes={bytes}",
                bytes = body.len()));
        }
        return Ok(match charset.as_deref() {
            Some(c) if c.contains("1256") =>
                encoding_rs::WINDOWS_1256.decode(&body).0.into_owned(),
            Some(c) if c.contains("1252") || c.contains("iso-8859") =>
                encoding_rs::WINDOWS_1252.decode(&body).0.into_owned(),
            _ => String::from_utf8_lossy(&body).into_owned(),
        });
    }
    Err(FetchPageError::Transport("too many redirects".to_string()))
}

async fn fetch_page_ctx(url: &str, referer: Option<&str>,
                        provider: Option<&str>) -> Result<String, String> {
    if !is_public_http_url(url) {
        return Err("Refused non-public URL".to_string());
    }
    // Embed hosts frequently drop the first connection ("remote end
    // closed"); a GET is idempotent, so one retry rescues servers
    // that would otherwise be dropped from the hunt entirely.
    // Timeouts are NOT retried (v1.7.9): a dead host already burned
    // the full client timeout, and the JS side has abandoned the
    // invoke — retrying only held pool connections behind the hunt.
    let mut last_err = String::new();
    let mut transport_retried = false;
    let mut cookie_retried = false;
    loop {
        match fetch_page_once(url, referer, provider).await {
            Ok(body) => {
                // v1.8.159: a 200 that is the challenge page is not the
                // page. Render it once in the hidden webview.
                if challenge_page(&body) {
                    if let Ok(html) = browser_fetch_html(url, BROWSER_RENDER_BUDGET_MS).await {
                        return Ok(html);
                    }
                }
                return Ok(body);
            }
            Err(FetchPageError::CookieGate) if !cookie_retried => {
                cookie_retried = true;
            }
            Err(FetchPageError::CookieGate) => {
                // The cookie was captured and sent and the host still
                // answered 401/403. That is exactly the case the
                // webview exists for, so try it before declaring a
                // wall: skipping it here benched cookie-gated hosts
                // that a real browser passes.
                if let Ok(html) = browser_fetch_html(url, BROWSER_RENDER_BUDGET_MS).await {
                    return Ok(html);
                }
                return Err("HTTP 403".to_string());
            }
            Err(FetchPageError::Http(status)) => {
                // 403/503/429 from a page fetch is as likely a gate as a
                // dead host; one hidden webview decides which.
                if matches!(status, 403 | 429 | 503) {
                    if let Ok(html) = browser_fetch_html(url, BROWSER_RENDER_BUDGET_MS).await {
                        return Ok(html);
                    }
                }
                return Err(format!("HTTP {status}"));
            }
            Err(FetchPageError::Transport(e)) => {
                last_err = e;
                if transport_retried || !fetch_error_retryable(&last_err) {
                    break;
                }
                transport_retried = true;
                tokio::time::sleep(Duration::from_millis(250)).await;
            }
        }
    }
    Err(last_err)
}

// Download dialog size probe: real bytes for files (Range total),
// and for HLS the variant list (height + bandwidth) plus duration,
// so the dialog can show quality + honest size before downloading.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SizeProbe {
    bytes: Option<u64>,
    duration: Option<f64>,
    variants: Vec<SizeVariant>,
    // v1.8.27: definitive probe classification. A JSON/HTML error
    // page used to return empty evidence, preparation called it
    // "inconclusive" and Play burned an attempt on it (his Dec 16
    // log: Aniworld 206 application/json, MyCima text/html).
    // category="ok" only with real media evidence; None = the
    // probe genuinely learned nothing (inconclusive).
    category: Option<String>,
    status: Option<u16>,
    mime: Option<String>,
    // Diagnostics for probe-verdict: what the first bytes actually were,
    // and for HLS whether a first-segment range came back as media. A
    // manifest alone is not a verdict.
    first_bytes: Option<String>,
    segment_ok: Option<bool>,
}
impl SizeProbe {
    fn classified(category: &str, status: Option<u16>,
        mime: Option<String>) -> Self {
        SizeProbe { bytes: None, duration: None, variants: Vec::new(),
            category: Some(category.to_string()), status, mime,
            first_bytes: None, segment_ok: None }
    }
}
#[derive(serde::Serialize)]
struct SizeVariant {
    height: Option<u64>,
    bandwidth: Option<u64>,
}

fn first_bytes_category(head: &[u8]) -> &'static str {
    if head.is_empty() { return "empty"; }
    if (head.len() >= 12 && &head[4..8] == b"ftyp")
        || head.starts_with(&[0x1A, 0x45, 0xDF, 0xA3])
        || head.starts_with(b"OggS") || head.first() == Some(&0x47)
        || head.starts_with(b"ID3") {
        return "media";
    }
    if head.starts_with(b"#EXTM3U") { return "manifest"; }
    match classify_proxy_body(head) {
        Some("html-response") => "html",
        Some("invalid-response") => "json-or-empty",
        Some("unsupported-manifest") => "unsupported-manifest",
        Some(_) => "non-media",
        // Encrypted/opaque segment bytes have no magic to name; they are
        // still bytes, and the status/mime beside them carry the rest.
        None => "bytes",
    }
}
fn first_segment_uri(playlist: &str) -> Option<String> {
    let mut after_extinf = false;
    let mut first_uri: Option<String> = None;
    for raw in playlist.lines() {
        let line = raw.trim();
        if line.is_empty() { continue; }
        if line.starts_with("#EXTINF") { after_extinf = true; continue; }
        if line.starts_with('#') { continue; }
        if after_extinf { return Some(line.to_string()); }
        if first_uri.is_none() { first_uri = Some(line.to_string()); }
    }
    first_uri
}
struct ProbeAnswer {
    status: u16,
    mime: Option<String>,
    body: Vec<u8>,
    final_url: String,
}
async fn probe_get(client: &reqwest::Client, url: &str,
    referer: Option<&str>, session_id: Option<&str>,
    headers: &std::collections::BTreeMap<String, String>,
    range: Option<&str>, max_bytes: usize, budget_ms: u64)
    -> Result<ProbeAnswer, String> {
    if !is_public_http_url(url) {
        return Err("non-public probe url".to_string());
    }
    if budget_ms == 0 {
        return Err("probe budget exhausted".to_string());
    }
    // Same browser-shaped egress as the proxy: a probe that reads as a
    // script can be refused by a CDN that would have played fine, and
    // then the verdict condemns a working candidate.
    let mut req = client.get(url)
        .header("Accept", "*/*")
        .header("Sec-Fetch-Dest", "video")
        .header("Sec-Fetch-Mode", "no-cors")
        .header("Sec-Fetch-Site", "cross-site");
    if let Some(r) = range { req = req.header("Range", r); }
    let declared = sanitize_stream_headers(headers);
    if !declared.contains_key("Accept-Language") {
        req = req.header("Accept-Language",
            "ar-EG,ar;q=0.9,en-US;q=0.8,en;q=0.7");
    }
    for (name, value) in &declared {
        req = req.header(name.as_str(), value.as_str());
    }
    req = apply_session_id_to_request(req, session_id, url);
    if let Some(r) = referer {
        if !declared.contains_key("Referer") {
            req = req.header("Referer", r);
        }
        // Declared Origin wins: reqwest appends, so deriving one
        // here too would send two and the CDN reads the wrong one.
        if !declared.contains_key("Origin") {
            let origin = r.split('/').take(3).collect::<Vec<_>>().join("/");
            if origin.starts_with("http") {
                req = req.header("Origin", origin);
            }
        }
    }
    let mut resp = tokio::time::timeout(
        Duration::from_millis(budget_ms.min(4500)), req.send())
        .await.map_err(|_| "probe headers timed out".to_string())?
        .map_err(|e| error_chain(&e))?;
    capture_set_cookies_for_session_id(session_id,
        resp.url().as_str(), resp.headers());
    let status = resp.status().as_u16();
    let mime = resp.headers().get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.split(';').next().unwrap_or("").trim().to_lowercase())
        .filter(|v| !v.is_empty());
    let final_url = resp.url().to_string();
    let mut body: Vec<u8> = Vec::new();
    while body.len() < max_bytes {
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                let keep = (max_bytes - body.len()).min(chunk.len());
                body.extend_from_slice(&chunk[..keep]);
            }
            _ => break,
        }
    }
    Ok(ProbeAnswer { status, mime, body, final_url })
}
fn probe_http_category(status: u16) -> &'static str {
    match status {
        401 | 403 => "missing-session",
        410 => "expired-url",
        _ => "http-error",
    }
}
#[tauri::command]
async fn probe_stream_size(url: String, referer: Option<String>,
    session_id: Option<String>,
    headers: Option<std::collections::BTreeMap<String, String>>)
    -> Result<SizeProbe, String> {
    let client = provider_client()?;
    let is_hls = url.to_lowercase().contains(".m3u8");
    let stream_headers = headers.clone().unwrap_or_default();
    if is_hls {
        // One overall budget for manifest + variant + segment: the JS
        // wrappers give up at 6s, so six sequential 4.5s hops would
        // abandon probes that keep holding connections behind playback.
        let probe_t0 = std::time::Instant::now();
        let budget_left = |t0: std::time::Instant| -> u64 {
            5000u64.saturating_sub(t0.elapsed().as_millis() as u64)
        };
        // Manifest + first segment, with the candidate's own headers and
        // session on every hop. A playlist that answers while its first
        // segment refuses is not prepared, however pretty the variants look.
        let manifest = match probe_get(&client, &url, referer.as_deref(),
            session_id.as_deref(), &stream_headers, None, 1024 * 1024,
            budget_left(probe_t0)).await {
            Ok(a) => a,
            Err(_) => return Ok(SizeProbe {
                bytes: None, duration: None, variants: Vec::new(),
                category: Some("segment-unavailable".to_string()),
                status: None, mime: None,
                first_bytes: Some("transport".to_string()),
                segment_ok: Some(false) }),
        };
        if !(200..300).contains(&manifest.status) {
            let mut out = SizeProbe::classified(
                probe_http_category(manifest.status),
                Some(manifest.status), manifest.mime.clone());
            out.first_bytes = Some(first_bytes_category(&manifest.body).to_string());
            out.segment_ok = Some(false);
            return Ok(out);
        }
        let body = String::from_utf8_lossy(&manifest.body).into_owned();
        if !body.trim_start_matches('\u{feff}').trim_start()
            .starts_with("#EXTM3U") {
            let cat = classify_proxy_body(body.as_bytes())
                .unwrap_or("unsupported-manifest");
            let mut out = SizeProbe::classified(cat,
                Some(manifest.status), manifest.mime.clone());
            out.first_bytes = Some(first_bytes_category(&manifest.body).to_string());
            out.segment_ok = Some(false);
            return Ok(out);
        }
        let mut variants = Vec::new();
        let mut variant_urls: Vec<(u64, String)> = Vec::new();
        let lines: Vec<&str> = body.lines().collect();
        for (i, line) in lines.iter().enumerate() {
            if line.starts_with("#EXT-X-STREAM-INF") {
                let bw = line.split("BANDWIDTH=").nth(1)
                    .and_then(|v| v.split(',').next()).and_then(|v| v.trim().parse::<u64>().ok());
                let height = line.split("RESOLUTION=").nth(1)
                    .and_then(|v| v.split(',').next())
                    .and_then(|v| v.split('x').nth(1)).and_then(|v| v.trim().parse::<u64>().ok());
                variants.push(SizeVariant { height, bandwidth: bw });
                if let Some(next) = lines.get(i + 1) {
                    if let Some(abs) = absolutize(&manifest.final_url, next.trim()) {
                        variant_urls.push((bw.unwrap_or(0), abs));
                    }
                }
            }
        }
        let sum_extinf = |media: &str| -> f64 {
            media.lines().filter_map(|line| line.strip_prefix("#EXTINF:"))
                .filter_map(|rest| rest.split(',').next().unwrap_or("")
                    .trim().parse::<f64>().ok()).sum()
        };
        // Media playlist: this one, or the highest variant that answers
        // with a segment. Duration still comes from EXTINF sums, trying
        // variants highest->lowest (v1.8.95 wrong-work gate).
        let mut duration = 0f64;
        let mut media_body = body.clone();
        let mut media_url = manifest.final_url.clone();
        if !variant_urls.is_empty() {
            variant_urls.sort_by(|a, b| b.0.cmp(&a.0));
            let mut found = false;
            for (_, u) in variant_urls.iter().take(4) {
                if let Ok(media) = probe_get(&client, u, referer.as_deref(),
                    session_id.as_deref(), &stream_headers, None,
                    1024 * 1024, budget_left(probe_t0)).await {
                    if !(200..300).contains(&media.status) { continue; }
                    let text = String::from_utf8_lossy(&media.body).into_owned();
                    if !text.trim_start().starts_with("#EXTM3U") { continue; }
                    duration = sum_extinf(&text);
                    media_body = text;
                    media_url = media.final_url.clone();
                    found = true;
                    if duration > 0.0 { break; }
                }
            }
            if !found {
                return Ok(SizeProbe {
                    bytes: None, duration: None, variants,
                    category: Some("segment-unavailable".to_string()),
                    status: Some(manifest.status), mime: manifest.mime.clone(),
                    first_bytes: Some("manifest".to_string()),
                    segment_ok: Some(false) });
            }
        } else {
            duration = sum_extinf(&body);
        }
        let segment = first_segment_uri(&media_body)
            .and_then(|uri| absolutize(&media_url, &uri));
        let Some(segment_url) = segment else {
            return Ok(SizeProbe {
                bytes: None,
                duration: if duration > 0.0 { Some(duration) } else { None },
                variants,
                category: Some("unsupported-manifest".to_string()),
                status: Some(manifest.status), mime: manifest.mime.clone(),
                first_bytes: Some("manifest".to_string()),
                segment_ok: Some(false) });
        };
        // The verdict: a bounded range of the first segment itself.
        match probe_get(&client, &segment_url, referer.as_deref(),
            session_id.as_deref(), &stream_headers,
            Some("bytes=0-2047"), 2048, budget_left(probe_t0)).await {
            Ok(seg) => {
                let first = first_bytes_category(&seg.body);
                let bad = classify_proxy_body(&seg.body);
                let segment_ok = (200..300).contains(&seg.status)
                    && !seg.body.is_empty() && bad.is_none();
                let category = if segment_ok { "ok".to_string() }
                    else if !(200..300).contains(&seg.status) {
                        probe_http_category(seg.status).to_string()
                    } else if let Some(cat) = bad {
                        cat.to_string()
                    } else { "segment-unavailable".to_string() };
                return Ok(SizeProbe {
                    bytes: None,
                    duration: if duration > 0.0 { Some(duration) } else { None },
                    variants,
                    category: Some(category),
                    status: Some(seg.status), mime: seg.mime.clone(),
                    first_bytes: Some(first.to_string()),
                    segment_ok: Some(segment_ok) });
            }
            Err(_) => {
                return Ok(SizeProbe {
                    bytes: None,
                    duration: if duration > 0.0 { Some(duration) } else { None },
                    variants,
                    category: Some("segment-unavailable".to_string()),
                    status: Some(manifest.status), mime: manifest.mime.clone(),
                    first_bytes: Some("transport".to_string()),
                    segment_ok: Some(false) });
            }
        }
    }
    let mut req = client.get(&url).header("Range", "bytes=0-2047");
    let declared = sanitize_stream_headers(&headers.unwrap_or_default());
    for (name, value) in &declared {
        req = req.header(name.as_str(), value.as_str());
    }
    req = apply_session_id_to_request(req, session_id.as_deref(), &url);
    if let Some(r) = &referer {
        if !declared.contains_key("Referer") {
            req = req.header("Referer", r);
        }
        if !declared.contains_key("Origin") {
            let origin = r.split('/').take(3).collect::<Vec<_>>().join("/");
            if origin.starts_with("http") {
                req = req.header("Origin", origin);
            }
        }
    }
    let resp = req.send().await.map_err(|e| e.to_string())?;
    capture_set_cookies_for_session_id(session_id.as_deref(),
        resp.url().as_str(), resp.headers());
    let status = resp.status().as_u16();
    let ctype = resp.headers().get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok()).unwrap_or("").to_lowercase();
    let mime = ctype.split(';').next().unwrap_or("").trim().to_string();
    let mime_opt = if mime.is_empty() { None } else { Some(mime) };
    if !resp.status().is_success() && status != 206 {
        let cat = match status {
            401 | 403 => "missing-session",
            410 => "expired-url",
            _ => "http-error",
        };
        return Ok(SizeProbe::classified(cat, Some(status), mime_opt));
    }
    if ctype.contains("text/html") {
        let mut out = SizeProbe::classified("html-response",
            Some(status), mime_opt);
        out.first_bytes = Some("html".to_string());
        return Ok(out);
    }
    if ctype.contains("application/json") || ctype.contains("+json") {
        let mut out = SizeProbe::classified("invalid-response",
            Some(status), mime_opt);
        out.first_bytes = Some("json-or-empty".to_string());
        return Ok(out);
    }
    let mut bytes = None;
    if let Some(cr) = resp.headers().get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok()) {
        bytes = cr.rsplit('/').next().and_then(|v| v.trim().parse::<u64>().ok());
    }
    if bytes.is_none() && resp.status().as_u16() == 200 {
        bytes = resp.content_length();
    }
    if bytes.map(|b| b < 256 * 1024).unwrap_or(false) {
        bytes = None; // stub/error page, not a video
    }
    // Body evidence beats a lying video/* Content-Type: read the
    // bounded head we asked for and classify it. Real media magic
    // (ftyp/EBML/Ogg/#EXTM3U) validates even when total size is
    // unknown; JSON/HTML dressed as video is invalid, not
    // inconclusive. A short/empty head learns nothing.
    let mut resp = resp;
    let mut head: Vec<u8> = Vec::new();
    while head.len() < 2048 {
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                let keep = (2048 - head.len()).min(chunk.len());
                head.extend_from_slice(&chunk[..keep]);
            }
            _ => break,
        }
    }
    if let Some(cat) = classify_proxy_body(&head) {
        if !(cat == "invalid-response" && head.is_empty()) {
            // Name the body: 206 octet-stream invalid-response alone
            // cannot separate soft refusal from a bogus URL.
            let mut out = SizeProbe::classified(cat, Some(status), mime_opt);
            out.first_bytes = Some(first_bytes_category(&head).to_string());
            return Ok(out);
        }
    }
    // Chunked direct streams have no Content-Length to measure; the
    // first bytes are the evidence (ftyp/EBML/Ogg/TS sync/manifest).
    let media_magic = first_bytes_category(&head) == "media"
        || head.starts_with(b"#EXTM3U");
    Ok(SizeProbe { bytes, duration: None, variants: Vec::new(),
        category: if media_magic || bytes.is_some() {
            Some("ok".to_string()) } else { None },
        status: Some(status), mime: mime_opt,
        first_bytes: Some(first_bytes_category(&head).to_string()),
        segment_ok: None })
}

pub(crate) fn host_of(url: &str) -> String {
    let rest = url.split("://").nth(1).unwrap_or(url);
    let authority = rest.split('/').next().unwrap_or("")
        .split('?').next().unwrap_or("").split('#').next().unwrap_or("");
    // Strip userinfo and port: anime3rb.com:443 (or user@anime3rb.com)
    // is still the excluded host.
    let hostport = authority.rsplit('@').next().unwrap_or(authority);
    let host = if let Some(rest) = hostport.strip_prefix('[') {
        rest.split(']').next().unwrap_or(rest)
    } else {
        hostport.split(':').next().unwrap_or(hostport)
    };
    host.trim_start_matches("www.").to_lowercase()
}

/// His 2026-12-18 order: Anime3rb/Anim3rb is never a playback or
/// download candidate again, however it arrives (repository plugin,
/// addon, cache replay, or a vid3rb embed from another provider).
pub(crate) fn excluded_source_name(name: &str) -> bool {
    let compact: String = name.to_lowercase().chars()
        .filter(|c| c.is_alphanumeric()).collect();
    let compact = compact.strip_suffix("provider")
        .or_else(|| compact.strip_suffix("plugin")).unwrap_or(&compact);
    // v1.8.103, his order: no Arabic sources at all, not last
    // resort. Foreign clean sources only; honest failure beats a
    // burned-subtitle Arabic stream.
    matches!(compact, "anim3rb" | "anime3rb" | "vid3rb" | "topcinema"
        | "topcima" | "egibest" | "egybest" | "aradrama" | "lodynet"
        | "conanaraby" | "aflaam" | "stardima" | "anime4up" | "faselhd"
        | "faselhdx" | "wecima" | "mycima" | "shahid4u" | "cimalight"
        | "cinemana" | "akwam" | "egydead" | "tuktukcima"
        | "tuktukcinema" | "cimaclub" | "cimacub" | "witanime"
        | "animerco" | "animewitcher" | "arabseed" | "arabnime"
        | "cimabest" | "cima4u" | "cimanow")
        || compact.contains("عربانمي") || compact.contains("انميعرب")
}
pub(crate) fn excluded_source_url(url: &str) -> bool {
    let host = host_of(url.trim());
    // Arabic source families rotate TLDs/mirrors; match any label.
    const FAMILIES: &[&str] = &["anime3rb", "vid3rb", "topcinema",
        "egybest", "egibest", "aradrama", "lodynet", "conanaraby",
        "aflaam", "stardima", "anime4up", "faselhd", "wecima",
        "mycima", "shahid4u", "cimalight", "cinemana", "akwam",
        "egydead", "tuktukcinema", "tuktukcima", "cimaclub",
        "cimacub", "witanime", "animerco", "animewitcher", "arabseed"];
    host.split('.').any(|label| FAMILIES.contains(&label))
}
pub(crate) fn excluded_stream(st: &ProviderStream) -> bool {
    excluded_source_name(&st.provider) || excluded_source_name(&st.name)
        || excluded_source_url(&st.url)
        || st.referer.as_deref().map(excluded_source_url).unwrap_or(false)
}

pub(crate) fn absolutize(base: &str, href: &str) -> Option<String> {
    let href = html_unescape(href.trim());
    if href.is_empty() || href.starts_with('#') || href.starts_with("javascript:")
        || href.starts_with("mailto:") || href.starts_with("magnet:") {
        return None;
    }
    if href.starts_with("http://") || href.starts_with("https://") {
        return Some(href);
    }
    // Origin from the base URL itself — host_of() strips "www." and
    // ports, which silently rewrote www.* sites to a different host.
    let scheme = if base.starts_with("http://") { "http" } else { "https" };
    let authority = base.split("://").nth(1).unwrap_or(base)
        .split('/').next().unwrap_or("");
    if authority.is_empty() {
        return None;
    }
    if let Some(rest) = href.strip_prefix("//") {
        return Some(format!("{scheme}://{rest}"));
    }
    if href.starts_with('/') {
        return Some(format!("{scheme}://{authority}{href}"));
    }
    // Relative to the base page's directory, with ./ and ../ folded.
    let base_path = base.split("://").nth(1).unwrap_or("")
        .splitn(2, '/').nth(1).unwrap_or("");
    let base_path = base_path.split(['?', '#']).next().unwrap_or("");
    let dir = if base_path.ends_with('/') {
        base_path.to_string()
    } else {
        base_path.rsplit_once('/').map(|(d, _)| format!("{d}/"))
            .unwrap_or_default()
    };
    let mut parts: Vec<&str> = dir.split('/').filter(|p| !p.is_empty()).collect();
    let (rel, suffix) = match href.find(['?', '#']) {
        Some(i) => (&href[..i], &href[i..]),
        None => (href.as_str(), ""),
    };
    for seg in rel.split('/') {
        match seg {
            "" | "." => {}
            ".." => { parts.pop(); }
            s => parts.push(s),
        }
    }
    Some(format!("{scheme}://{authority}/{}{suffix}", parts.join("/")))
}

fn attr_of(tag: &str, name: &str) -> Option<String> {
    // Boundary-aware: searching "src" must not match the tail of
    // "data-src", and the scan runs on an ASCII-lowercased copy so
    // byte offsets always line up with the original tag.
    let lower = tag.to_ascii_lowercase();
    // HiAnime/Anikoto APIs return HTML inside escaped JSON
    // (data-number=\"1\"), so the escaped-quote shape is the same
    // attribute, not a different one. Without it extraction found
    // zero episodes/servers for every title (Overgeared 1.8.139).
    for quote in ['"', '\''] {
        for (needle, closer) in [
            (format!("{name}={quote}"), quote.to_string()),
            (format!("{name}=\\{quote}"), format!("\\{quote}")),
        ] {
            let mut pos = 0usize;
            while let Some(rel) = lower[pos..].find(&needle) {
                let i = pos + rel;
                let boundary = i == 0
                    || matches!(lower.as_bytes()[i - 1],
                        b' ' | b'\t' | b'\n' | b'\r' | b'<' | b'\\');
                if boundary {
                    let after = &tag[i + needle.len()..];
                    if let Some(j) = after.find(&closer) {
                        return Some(html_unescape(&after[..j])
                            .replace("\\/", "/"));
                    }
                    return None;
                }
                pos = i + needle.len();
            }
        }
    }
    None
}

fn strip_tags(html: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for c in html.chars() {
        match c {
            '<' => in_tag = true,
            '>' => { in_tag = false; out.push(' '); }
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    html_unescape(&out).split_whitespace().collect::<Vec<_>>().join(" ")
}

/// (href, visible text or title/alt) for every anchor, document order.
fn anchors(html: &str) -> Vec<(String, String)> {
    let lower = html.to_ascii_lowercase();
    let mut out = Vec::new();
    let mut pos = 0usize;
    while let Some(rel) = lower[pos..].find("<a ") {
        let start = pos + rel;
        let Some(gt_rel) = html[start..].find('>') else { break };
        let tag = &html[start..start + gt_rel];
        let body_start = start + gt_rel + 1;
        let body_end = lower[body_start..].find("</a>")
            .map(|i| body_start + i).unwrap_or(body_start);
        if let Some(href) = attr_of(tag, "href") {
            let mut text = strip_tags(&html[body_start..body_end]);
            if text.is_empty() {
                text = attr_of(tag, "title").unwrap_or_default();
            }
            if text.is_empty() {
                // Poster-only cards: img alt inside the anchor.
                let inner = &html[body_start..body_end];
                if let Some(i) = inner.to_lowercase().find("<img") {
                    if let Some(j) = inner[i..].find('>') {
                        text = attr_of(&inner[i..i + j], "alt").unwrap_or_default();
                    }
                }
            }
            out.push((href, text));
        }
        pos = body_end + 4;
        if pos >= html.len() { break; }
    }
    out
}

const NAV_WORDS: &[&str] = &[
    "login", "register", "sign", "home", "category", "categories", "genre",
    "genres", "tag", "tags", "page", "about", "contact", "privacy", "terms",
    "dmca", "faq", "search", "watch", "download", "trailer", "actor",
    "director", "country", "year", "quality", "movies", "series", "anime",
    "cartoon", "tv", "live", "news", "blog", "profile", "settings",
];

/// The host the page itself says it lives on: `<link rel=canonical>` or
/// `og:url`. Sites move to a subdomain or another TLD and redirect
/// there; the result links then live on the new host while the provider
/// spec still names the old one, and the same-site check below dropped
/// every result. Measured 2026-12-18: cimacub.com/?s=Up+2009 redirects
/// to w.cimacub.com and the page's own canonical says so — parsing
/// against the spec base returned 0 results, parsing against the page's
/// canonical returned 12 including the exact film row.
fn canonical_host(html: &str) -> Option<String> {
    let head: String = html.chars().take(60_000).collect();
    for marker in ["rel=\"canonical\"", "rel='canonical'", "property=\"og:url\"", "property='og:url'"] {
        let lower = head.to_ascii_lowercase();
        let Some(at) = lower.find(&marker.to_ascii_lowercase()) else { continue };
        // The tag that carries the marker: back up to its '<'.
        let tag_start = head[..at].rfind('<')?;
        let tag_end = head[at..].find('>').map(|i| at + i)?;
        let tag = &head[tag_start..tag_end];
        let Some(href) = attr_of(tag, "href").or_else(|| attr_of(tag, "content")) else { continue };
        let host = host_of(href.trim());
        if !host.is_empty() && host.contains('.') {
            return Some(host);
        }
    }
    None
}

fn parse_results(html: &str, base: &str, internal: &str, query: &str) -> Vec<ProviderResult> {
    // v1.8.54: the page's own canonical host wins over the spec base when
    // they differ, so a site that moved to a subdomain or another TLD
    // still yields its results. See canonical_host.
    let canonical = canonical_host(html);
    let base_owned = match &canonical {
        Some(h) if !h.eq_ignore_ascii_case(&host_of(base)) => format!("https://{h}"),
        _ => base.to_string(),
    };
    let base = base_owned.as_str();
    let base_host = host_of(base);
    let qtokens = norm_tokens(query);
    let mut seen = std::collections::HashSet::new();
    let mut scored: Vec<(i64, ProviderResult)> = Vec::new();
    for (href, text) in anchors(html) {
        let Some(url) = absolutize(base, &href) else { continue };
        // Sites redirect to mirror TLDs (mycima.io -> mycima.fly):
        // result links live on the mirror host, so an exact-host
        // check threw away every result. Same registrable label
        // under another TLD is the same site.
        let url_host = host_of(&url);
        if url_host != base_host
            && url_host.split('.').next() != base_host.split('.').next() {
            continue;
        }
        let path = url.split("://").nth(1).unwrap_or("")
            .splitn(2, '/').nth(1).unwrap_or("")
            .split('?').next().unwrap_or("").trim_matches('/');
        if path.is_empty() || path.len() < 4 { continue; }
        let first = path.split('/').next().unwrap_or("").to_lowercase();
        if ["category", "categories", "tag", "tags", "genre", "genres", "search",
            "page", "feed", "author", "actor", "director", "country"]
            .contains(&first.as_str()) {
            continue;
        }
        if NAV_WORDS.contains(&first.as_str()) && !path.contains('/') { continue; }
        if url.contains("?s=") || url.contains("/search") || url.ends_with("/watch/")
            || url.ends_with("/watch") || url.contains("/page/") || url.contains("/feed") {
            continue;
        }
        let slug_title = pct_decode(path.rsplit('/').next().unwrap_or(path))
            .replace(['-', '_'], " ");
        let title = if text.chars().count() >= 3 { text } else { slug_title.clone() };
        if title.chars().count() < 3 { continue; }
        let clean_url = url.split('#').next().unwrap_or(&url).to_string();
        if !seen.insert(clean_url.clone()) { continue; }
        let score = fuzzy_score(&qtokens, &title).max(fuzzy_score(&qtokens, &slug_title));
        scored.push((score, ProviderResult {
            provider: internal.to_string(),
            title,
            url: clean_url,
        }));
    }
    // Keep query-relevant results when any exist; otherwise return the
    // first results as-is (site search already filtered server-side).
    if scored.iter().any(|(s, _)| *s > 0) {
        scored.retain(|(s, _)| *s > 0);
        scored.sort_by(|a, b| b.0.cmp(&a.0));
    }
    scored.into_iter().map(|(_, r)| r).take(12).collect()
}

async fn generic_search(
    internal: &str,
    base: &str,
    templates: &[&str],
    query: &str,
) -> Result<Vec<ProviderResult>, String> {
    // Race the search templates, staggered (v1.7.9): firing all
    // three at once tripled every provider search's requests —
    // with dozens of sources hunting, that flood strangled the
    // fastest source itself. Template 1 starts now, the rest at
    // +400/+900ms only if nothing answered yet; first template
    // with real results wins and dropping the rest cancels them.
    use futures::stream::{FuturesUnordered, StreamExt};
    let mut jobs = FuturesUnordered::new();
    for (tpl_idx, tpl) in templates.iter().enumerate() {
        let url = if tpl.starts_with("http") {
            tpl.replace("{q}", &url_encode(query))
        } else {
            format!("{}{}", base.trim_end_matches('/'), tpl.replace("{q}", &url_encode(query)))
        };
        let base = base.to_string();
        let internal = internal.to_string();
        let query = query.to_string();
        jobs.push(async move {
            if tpl_idx > 0 {
                tokio::time::sleep(Duration::from_millis(
                    400 + (tpl_idx as u64 - 1) * 500)).await;
            }
            // Restricted-domain embeds decide by the embedding
            // page's Referer: the WebView sends tauri.localhost,
            // so probe with the same referer or the restriction
            // page never shows up here.
            match fetch_page_ctx(&url, Some("http://tauri.localhost/"), Some(&internal)).await {
                Ok(html) => {
                    let results = parse_results(&html, &base, &internal, &query);
                    if results.is_empty() {
                        Err("No results on search page".to_string())
                    } else {
                        Ok(results)
                    }
                }
                Err(e) => Err(e),
            }
        });
    }
    let mut last_err = "No search page responded".to_string();
    while let Some(res) = jobs.next().await {
        match res {
            Ok(results) => return Ok(results),
            Err(e) => last_err = e,
        }
    }
    Err(last_err)
}

const AD_HOSTS: &[&str] = &[
    "youtube.com", "youtu.be", "facebook.com", "twitter.com", "x.com",
    "instagram.com", "t.me", "telegram", "doubleclick", "googlesyndication",
    "googleadservices", "popads", "propellerads", "adsterra", "exoclick",
    "juicyads", "trafficjunky", "hilltopads", "clickadu", "pushground",
    "adcash", "adskeeper", "mgid", "outbrain", "taboola", "revcontent",
    "popcash", "popmyads", "adsterra", "a-ads", "coinzilla", "bitmedia",
    "adform", "smartadserver", "criteo", "amazon-adsystem", "media.net",
    "infolinks", "viglink", "skimresources", "sharethrough", "teads",
    "spotx", "springserve", "connatix", "undertone", "33across",
    "bet365", "1xbet", "casino", "gambling", "betting",
];

/// True for ad-network hosts and obvious ad/preroll media URLs.
/// Path checks use delimited tokens so titles containing "ad"
/// (e.g. /adventure/) are never filtered.
fn is_ad_url(url: &str) -> bool {
    let host = host_of(url);
    if AD_HOSTS.iter().any(|a| host.contains(a)) {
        return true;
    }
    let lower = url.to_lowercase();
    let path = lower.split('?').next().unwrap_or("");
    ["/ads/", "/ad/", "/preroll", "/pre-roll", "/vast", "/vpaid",
     "/banner", "/popunder", "/popup", "/adserver", "/adclick"]
        .iter().any(|t| path.contains(t))
}

fn quality_of_url(url: &str) -> Option<String> {
    for q in ["2160", "1080", "720", "480", "360"] {
        if url.contains(q) {
            return Some(format!("{q}p"));
        }
    }
    None
}

// ---------- extractor registry: CloudStream architecture ----------
// How CloudStream organizes servers (library/.../utils/ExtractorApi.kt):
// a provider's loadLinks hands embed URLs to loadExtractor(url,
// referer, subtitleCallback, callback), which dispatches by host to
// a registered ExtractorApi (name + mainUrl + requiresReferer; exact
// host match first, then a fuzzy mirror-domain match), and the
// extractor emits ExtractorLink { source, name, url, referer,
// quality, headers, type: VIDEO|M3U8|DASH } — direct streams only,
// played by CloudStream's own ExoPlayer. An embed page is never
// displayed. This is that architecture in Rust:
//   EXTRACTORS      registry table (name, main hosts, referer)
//   load_extractor  dispatch: exact host -> fuzzy mirror -> generic
//   specialized     YouTube (trailers), Doodstream, Streamtape
//   generic         iframe/gate chains + JS-config mining through
//                   decoding layers (base64, atob(), eval-packed),
//                   data-api JSON, window.CFG/metaApi, apiToken API
// Direct streams carry their page as `referer`; the frontend plays
// them through the local mivo-stream proxy so CDN checks pass.
// Extraction failure = that server contributes nothing. Ever.

fn unescape_js(t: &str) -> String {
    t.replace("\\/", "/")
        .replace("\\u0026", "&")
        .replace("\\u002F", "/")
        .replace("\\u002f", "/")
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#039;", "'")
        .replace("\\u003a", ":").replace("\\u003A", ":")
        .replace("\\u0026", "&").replace("\\x2f", "/").replace("\\x2F", "/")
        .replace("\\x3a", ":").replace("\\x3A", ":")
}

/// Decode base64-ish blobs (standard + urlsafe, padded or not).
fn b64_decode(t: &str) -> Option<String> {
    use base64::Engine;
    let clean: String = t.chars().filter(|c| !c.is_whitespace()).collect();
    for engine in [
        &base64::engine::general_purpose::STANDARD,
        &base64::engine::general_purpose::URL_SAFE,
        &base64::engine::general_purpose::STANDARD_NO_PAD,
        &base64::engine::general_purpose::URL_SAFE_NO_PAD,
    ] {
        if let Ok(bytes) = engine.decode(&clean) {
            if let Ok(text) = String::from_utf8(bytes) {
                return Some(text);
            }
        }
    }
    None
}

/// Dean Edwards packer: eval(function(p,a,c,k,e,d){...}('payload',radix,count,'kw|kw'.split('|')))
fn unpack_packed(html: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut pos = 0usize;
    while let Some(rel) = html[pos..].find("eval(function(p,a,c,k,e") {
        let start = pos + rel;
        let seg = &html[start..];
        // payload is the first quoted string after "}("
        let Some(open) = seg.find("}('").or_else(|| seg.find("}(\"")) else { break };
        let quote = seg.as_bytes()[open + 2] as char;
        let payload_start = open + 3;
        let mut payload = String::new();
        let mut chars = seg[payload_start..].chars().peekable();
        let mut consumed = 0usize;
        while let Some(c) = chars.next() {
            consumed += c.len_utf8();
            if c == '\\' {
                if let Some(n) = chars.next() {
                    consumed += n.len_utf8();
                    payload.push(n);
                }
            } else if c == quote {
                break;
            } else {
                payload.push(c);
            }
        }
        let rest = &seg[payload_start + consumed..];
        // ,radix,count,'keywords'.split('|')
        let parts: Vec<&str> = rest.splitn(4, ',').collect();
        if parts.len() == 4 {
            if let (Ok(radix), Ok(_count)) = (
                parts[1].trim().parse::<u32>(),
                parts[2].trim().parse::<u32>(),
            ) {
                if let Some(kw_start) = parts[3].find(['\'', '"']) {
                    let q = parts[3].as_bytes()[kw_start] as char;
                    if let Some(kw_end) = parts[3][kw_start + 1..].find(q) {
                        let keywords: Vec<&str> =
                            parts[3][kw_start + 1..kw_start + 1 + kw_end].split('|').collect();
                        let decode_word = |w: &str| -> String {
                            let mut n: usize = 0;
                            for c in w.chars() {
                                let d = match c {
                                    '0'..='9' => c as usize - '0' as usize,
                                    'a'..='z' => c as usize - 'a' as usize + 10,
                                    'A'..='Z' => c as usize - 'A' as usize + 36,
                                    _ => return w.to_string(),
                                };
                                if d >= radix as usize {
                                    return w.to_string();
                                }
                                n = n * radix as usize + d;
                            }
                            keywords
                                .get(n)
                                .filter(|k| !k.is_empty())
                                .map(|k| k.to_string())
                                .unwrap_or_else(|| w.to_string())
                        };
                        let mut text = String::new();
                        let mut word = String::new();
                        for c in payload.chars() {
                            if c.is_ascii_alphanumeric() || c == '_' {
                                word.push(c);
                            } else {
                                if !word.is_empty() {
                                    text.push_str(&decode_word(&word));
                                    word.clear();
                                }
                                text.push(c);
                            }
                        }
                        if !word.is_empty() {
                            text.push_str(&decode_word(&word));
                        }
                        out.push(text);
                    }
                }
            }
        }
        pos = start + 10;
        if pos >= html.len() {
            break;
        }
    }
    out
}

/// Text layers worth scanning for stream URLs: the page itself, its
/// JS-unescaped form, decoded base64 blobs / atob() payloads, and
/// eval-packed scripts unpacked.
fn decode_layers(html: &str) -> Vec<String> {
    let mut layers = vec![html.to_string(), unescape_js(html)];
    for text in unpack_packed(html) {
        layers.push(unescape_js(&text));
    }
    // Long base64-ish tokens anywhere (player configs hide URLs there).
    let mut token = String::new();
    let mut tokens: Vec<String> = Vec::new();
    for c in html.chars() {
        if c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '=' | '-' | '_') {
            token.push(c);
        } else {
            if token.len() >= 40 {
                tokens.push(std::mem::take(&mut token));
            } else {
                token.clear();
            }
        }
    }
    if token.len() >= 40 {
        tokens.push(token);
    }
    for t in tokens.into_iter().take(80) {
        if let Some(decoded) = b64_decode(&t) {
            if decoded.contains("http") || decoded.contains(".m3u8") || decoded.contains(".mp4") {
                layers.push(unescape_js(&decoded));
                // Double-encoded blobs exist; one more round.
                if let Some(again) = b64_decode(decoded.trim()) {
                    if again.contains("http") {
                        layers.push(unescape_js(&again));
                    }
                }
            }
        }
    }
    layers
}

/// API/JSON endpoints are extraction inputs, never playable
/// streams (v1.8.108, his AniWatch/Anikage log: a candidate
/// reached the player and answered 206 application/json).
/// Player configs name such endpoints in file/src/stream keys
/// with a token= query, which the miner classified direct.
/// Routing them as embeds sends them through the extractor
/// chain, which fetches the JSON and mines the real stream.
fn looks_like_api_endpoint(url: &str) -> bool {
    let path = url.split(['?', '#']).next().unwrap_or(url)
        .to_ascii_lowercase();
    if path.contains(".m3u8") || path.contains(".mp4")
        || path.contains(".webm") {
        return false;
    }
    path.ends_with(".json") || path.contains("/api/")
        || path.contains("/ajax/") || path.ends_with("/api")
}

/// Referer values an embed/player page declares for its own stream
/// (player config: {"referer":"https://cdn.example/"} or a headers
/// object {"Referer":"..."}). The page's own JS/proxy sends that
/// exact value; attaching the embed page URL instead is what made
/// a working AniWatch stream answer 200 text/html for its .m3u8
/// (wrong-referer HTML manifest, 2026-12-21 handoff repro: page
/// declared https://play.anien.top/, extractor sent the anisrc
/// embed URL). Generic: keyed on the declared key, never a host.
fn declared_referers(html: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    // Second layer: JS-escaped config (\"referer\":\"https:\/\/
    // host\/\") with the quote escapes resolved too.
    let unescaped = unescape_js(html)
        .replace("\\\"", "\"").replace("\\'", "'");
    for layer in [html.to_string(), unescaped] {
        let lower = layer.to_ascii_lowercase();
        for key in ["referer", "referrer"] {
            let mut pos = 0usize;
            while let Some(rel) = lower[pos..].find(key) {
                let at = pos + rel;
                pos = at + key.len();
                // Key boundary: not the tail of a longer identifier
                // (document.referrer, xreferer). data-referer and
                // quoted/bare config keys still count.
                let before_ok = at == 0 || matches!(
                    layer.as_bytes()[at - 1],
                    b'"' | b'\'' | b'{' | b',' | b';' | b'-' | b' '
                    | b'\t' | b'\n' | b'\r' | b'(');
                if !before_ok {
                    continue;
                }
                let rest = layer[pos..].trim_start();
                let rest = rest.strip_prefix(['"', '\''])
                    .unwrap_or(rest).trim_start();
                let Some(rest) = rest.strip_prefix([':', '='])
                else { continue };
                let rest = rest.trim_start();
                let mut chars = rest.chars();
                let Some(quote) = chars.next() else { continue };
                if quote != '"' && quote != '\'' {
                    continue;
                }
                let Some(end) = rest[quote.len_utf8()..].find(quote)
                else { continue };
                let raw = &rest[quote.len_utf8()..quote.len_utf8() + end];
                let value = html_unescape(&unescape_js(raw))
                    .trim().to_string();
                if (value.starts_with("https://")
                    || value.starts_with("http://"))
                    && is_public_http_url(&value)
                    && !is_ad_url(&value)
                    && host_of(&value).contains('.')
                    && !out.contains(&value)
                {
                    out.push(value);
                    if out.len() >= 8 {
                        return out;
                    }
                }
            }
        }
    }
    out
}

/// Which declared referer belongs to one stream: a declaration on
/// the stream's own host always wins; a page declaring exactly one
/// referer means that one; several unrelated declarations are
/// ambiguous, so the caller falls back to the embed page URL
/// (previous behaviour) instead of guessing another server's.
fn pick_declared_referer(declared: &[String],
    stream_url: &str) -> Option<String> {
    let host = host_of(stream_url);
    if let Some(v) = declared.iter()
        .find(|v| host_of(v) == host) {
        return Some(v.clone());
    }
    if declared.len() == 1 {
        return Some(declared[0].clone());
    }
    None
}

fn extract_streams(html: &str, base: &str, internal: &str) -> Vec<ProviderStream> {
    let mut out: Vec<ProviderStream> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    // Declared referer beats the page URL (see declared_referers);
    // callers only fill the embed/page URL when this is None.
    let declared = declared_referers(html);
    let mut push = |out: &mut Vec<ProviderStream>, raw: &str, kind: &str, name: &str| {
        if let Some(url) = absolutize(base, raw) {
            if is_ad_url(&url) {
                return;
            }
            let kind = if kind == "direct" && looks_like_api_endpoint(&url) {
                "embed"
            } else { kind };
            if seen.insert(url.clone()) {
                let referer = if kind == "direct" {
                    pick_declared_referer(&declared, &url)
                } else { None };
                out.push(ProviderStream {
                    provider: internal.to_string(),
                    name: name.to_string(),
                    quality: quality_of_url(&url),
                    url,
                    kind: kind.to_string(),
                    referer,
                    headers: Default::default(),
                    session_id: session_id_for_provider(internal),
        audio_lang: None,
                });
            }
        }
    };
    let lower = html.to_ascii_lowercase();
    // iframes (embed players) + video/source tags (direct).
    for (tag_name, kind, name) in [("<iframe", "embed", "Watch"), ("<video", "direct", "Direct"), ("<source", "direct", "Direct")] {
        let mut pos = 0usize;
        while let Some(rel) = lower[pos..].find(tag_name) {
            let start = pos + rel;
            let Some(gt) = html[start..].find('>') else { break };
            let tag = &html[start..start + gt];
            for attr in ["src", "data-src", "data-lazy-src", "data-embed", "data-url", "data-file", "data-video", "data-stream", "data-hls", "content"] {
                if let Some(v) = attr_of(tag, attr) {
                    if v.starts_with("http") || v.starts_with("//") || v.starts_with('/') {
                        push(&mut out, &v, kind, name);
                    }
                }
            }
            pos = start + gt + 1;
            if pos >= html.len() {
                break;
            }
        }
    }
    // Server lists that never render an iframe until clicked: the
    // embed URL sits in a data-* attribute on an <li>/<button>/<div>
    // (MyCima/Wecima theme: <li data-watch="https://…/e/…">). This
    // was the main Arabic-source failure — the page plainly listed
    // five servers and the engine saw none of them.
    for attr in ["data-watch", "data-embed", "data-url", "data-src",
                 "data-file", "data-video", "data-stream", "data-hls",
                 "data-lazy-src", "data-link", "data-player"] {
        let mut pos = 0usize;
        while let Some(rel) = lower[pos..].find(attr) {
            let start = pos + rel;
            let mut seg_end = (start + 600).min(html.len());
            while seg_end > start && !html.is_char_boundary(seg_end) {
                seg_end -= 1;
            }
            if let Some(v) = attr_of(&html[start..seg_end], attr) {
                if v.starts_with("http") || v.starts_with("//") {
                    let kind = if v.contains(".m3u8") || v.contains(".mp4")
                        || v.contains(".webm") { "direct" } else { "embed" };
                    push(&mut out, &v, kind, "Watch");
                    // Wrapper URLs hide the real embed base64-encoded
                    // in a query value (?mycimafsd=aHR0cHM6Ly9…):
                    // decode it and queue the target directly.
                    if let Some(q) = v.split('?').nth(1) {
                        for pair in q.split('&') {
                            if let Some(val) = pair.split('=').nth(1) {
                                if val.len() >= 24 {
                                    if let Some(dec) = b64_decode(val) {
                                        if dec.starts_with("http") {
                                            push(&mut out, &dec, "embed", "Watch");
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            pos = start + attr.len();
            if pos >= html.len() {
                break;
            }
        }
    }
    // Click-to-load server buttons (2embed: onclick="go('https://
    // …/embed/movie/98')"): every listed server, not just the one
    // pre-rendered as an iframe. Embed-shaped URLs only, ads out.
    for layer in decode_layers(html) {
        let ll = layer.to_lowercase();
        let mut pos = 0usize;
        while let Some(rel) = ll[pos..].find("/embed") {
            let at = pos + rel;
            let mut start = at;
            while start > 0 {
                let c = layer.as_bytes()[start - 1] as char;
                if matches!(c, '"' | '\'' | '<' | '>' | ' ' | '(' | '=' | '`') { break; }
                start -= 1;
                if at - start > 300 { break; }
            }
            let mut stop = at;
            while stop < layer.len() {
                let c = layer.as_bytes()[stop] as char;
                if matches!(c, '"' | '\'' | '<' | '>' | ' ' | ')' | '`' | '\\') { break; }
                stop += 1;
            }
            while start > 0 && !layer.is_char_boundary(start) { start -= 1; }
            while stop < layer.len() && !layer.is_char_boundary(stop) { stop += 1; }
            let cand = &layer[start..stop];
            if cand.starts_with("http") && !cand.contains(".js") {
                push(&mut out, cand, "embed", "Watch");
            }
            pos = at + 6;
            if pos >= ll.len() { break; }
        }
    }
    // Direct .m3u8 / .mp4 URLs in every decoding layer (JS configs,
    // base64 blobs, packed scripts). Query strings are kept: signed
    // playlist URLs need them.
    for layer in decode_layers(html) {
        let ll = layer.to_lowercase();
        for ext in [".m3u8", ".mp4", ".webm"] {
            let mut pos = 0usize;
            while let Some(rel) = ll[pos..].find(ext) {
                let at = pos + rel;
                let end = at + ext.len();
                // Walk back to the opening quote / delimiter.
                let mut start = at;
                while start > 0 {
                    let c = layer.as_bytes()[start - 1] as char;
                    if matches!(c, '"' | '\'' | '<' | '>' | ' ' | '(' | '=' | '`' | '\n' | '\r' | '\t') {
                        break;
                    }
                    start -= 1;
                    if at - start > 800 {
                        break;
                    }
                }
                // Walk forward over the query string.
                let mut stop = end;
                while stop < layer.len() {
                    let c = layer.as_bytes()[stop] as char;
                    if matches!(c, '"' | '\'' | '<' | '>' | ' ' | ')' | '`' | '\\' | '\n' | '\r' | '\t') {
                        break;
                    }
                    stop += 1;
                }
                while start > 0 && !layer.is_char_boundary(start) {
                    start -= 1;
                }
                while stop < layer.len() && !layer.is_char_boundary(stop) {
                    stop += 1;
                }
                let candidate = layer[start..stop]
                    .trim_end_matches(['.', ',', ';'])
                    .to_string();
                if candidate.contains(ext)
                    && (candidate.starts_with("http") || candidate.starts_with("//") || candidate.starts_with('/'))
                {
                    push(&mut out, &candidate, "direct", "Direct");
                }
                pos = end;
                if pos >= ll.len() {
                    break;
                }
            }
        }
    }
    // Player configs (JWPlayer/Video.js/Clappr/Plyr): file/source/
    // src keys whose value is a stream or embed URL, even without a
    // file extension (signed token URLs).
    for layer in decode_layers(html) {
        for key in ["file", "source", "src", "stream", "hls", "videoUrl", "playbackUrl"] {
            let mut pos = 0usize;
            while let Some(rel) = layer[pos..].find(&format!("\"{key}\"")) {
                let at = pos + rel;
                let mut seg_end = (at + 500).min(layer.len());
                while seg_end > at && !layer.is_char_boundary(seg_end) { seg_end -= 1; }
                if let Some(v) = json_string_value(&layer[at..seg_end], key) {
                    if (v.starts_with("http") || v.starts_with("//"))
                        && (v.contains(".m3u8") || v.contains(".mp4") || v.contains(".webm")
                            || v.contains("/embed") || v.contains("token=") || v.contains("/stream"))
                    {
                        let kind = if v.contains("/embed") && !v.contains(".m3u8") { "embed" } else { "direct" };
                        push(&mut out, &v, kind, "Direct");
                    }
                }
                pos = at + key.len();
                if pos >= layer.len() { break; }
            }
        }
    }
    // Direct streams first, embeds after (ranking also handles this).
    out.sort_by_key(|s| if s.kind == "direct" { 0 } else { 1 });
    out.truncate(16);
    out
}

/// URLs a gate page points at without an iframe: data-api JSON
/// endpoints ({"src": "..."}), window.CFG playerUrl/metaApi pairs.
fn gate_targets(html: &str, base: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut push = |raw: &str| {
        if let Some(u) = absolutize(base, &unescape_js(raw)) {
            if !out.contains(&u) {
                out.push(u);
            }
        }
    };
    let lower = html.to_ascii_lowercase();
    for attr in ["data-api", "data-src", "data-url", "data-embed"] {
        let mut pos = 0usize;
        while let Some(rel) = lower[pos..].find(attr) {
            let start = pos + rel;
            let mut seg_end = (start + 400).min(html.len());
            while seg_end > start && !html.is_char_boundary(seg_end) {
                seg_end -= 1;
            }
            let seg = &html[start..seg_end];
            if let Some(v) = attr_of(seg, attr) {
                if v.contains(".php") || v.contains("/api") || v.starts_with("http") {
                    push(&v);
                }
            }
            pos = start + attr.len();
            if pos >= html.len() {
                break;
            }
        }
    }
    // window.CFG = {"metaApi":"...","playerUrl":"/embed/player/...?vs=..."}
    if let Some(i) = html.find("\"playerUrl\"") {
        let mut seg_end = (i + 600).min(html.len());
        while seg_end > i && !html.is_char_boundary(seg_end) {
            seg_end -= 1;
        }
        let seg = &html[i..seg_end];
        if let Some(v) = json_string_value(seg, "playerUrl") {
            push(&v);
        }
    }
    out
}

fn json_string_value(text: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\"");
    let i = text.find(&needle)?;
    let rest = &text[i + needle.len()..];
    let colon = rest.find(':')?;
    let rest = rest[colon + 1..].trim_start();
    let quote = rest.chars().next()?;
    if quote != '"' && quote != '\'' {
        return None;
    }
    let mut out = String::new();
    let mut chars = rest[1..].chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            if let Some(n) = chars.next() {
                out.push(n);
            }
        } else if c == quote {
            return Some(unescape_js(&out));
        } else {
            out.push(c);
        }
    }
    None
}

/// VidSrc-buzz-style player pages (reached via 2embed's server
/// buttons): the page carries `var Q = {... "ssr":{"servers":
/// [{"ref":"…","name":"Server …"}]}}` and its own JS races those
/// refs through `api.php?a=race&refs=…` (relative to <base href>)
/// which returns {"cands":[{"ref","url","type"}]} direct streams.
/// The generic miner saw none of that, so every such server was
/// dropped and the hunt ended at 0 found (his Gladiator 30.0s /
/// 48 sources screenshot). Content-keyed, like Dood/Streamtape.
fn buzz_refs(html: &str) -> Vec<String> {
    if !html.contains("a=race") || !html.contains("\"ssr\"") {
        return Vec::new();
    }
    let mut out: Vec<String> = Vec::new();
    let mut pos = 0usize;
    while out.len() < 6 {
        let Some(rel) = html[pos..].find("\"ref\":\"") else { break };
        let start = pos + rel + 7;
        let Some(end) = html[start..].find('"') else { break };
        let v = &html[start..start + end];
        if v.len() >= 20 && !out.iter().any(|x| x == v) {
            out.push(v.to_string());
        }
        pos = start + end;
    }
    out
}

fn buzz_race_url(html: &str, page: &str, refs: &[String]) -> Option<String> {
    if refs.is_empty() {
        return None;
    }
    // fetch('api.php?…') resolves against <base href="/pl/"> when
    // present, else against the page's own directory.
    let base = html.find("<base").and_then(|i| {
        let seg = &html[i..(i + 300).min(html.len())];
        attr_of(seg, "href")
    });
    let api = match base {
        Some(b) => absolutize(page, &format!("{}api.php", b))?,
        None => absolutize(page, "api.php")?,
    };
    Some(format!("{api}?a=race&refs={}", url_encode(&refs.join(","))))
}

async fn extract_buzz_race(
    html: &str,
    url: &str,
    internal: &str,
) -> Vec<ProviderStream> {
    let refs = buzz_refs(html);
    let Some(api) = buzz_race_url(html, url, &refs) else {
        return Vec::new();
    };
    let Ok(resp) = fetch_page_ctx(&api, Some(url), Some(internal)).await else {
        return Vec::new();
    };
    let declared = declared_referers(html);
    let mut out: Vec<ProviderStream> = Vec::new();
    for layer in decode_layers(&resp) {
        for mut st in extract_streams(&layer, url, internal)
            .into_iter()
            .filter(|x| x.kind == "direct")
        {
            if st.referer.is_none() {
                st.referer = Some(pick_declared_referer(&declared, &st.url)
                    .unwrap_or_else(|| url.to_string()));
            }
            if !out.iter().any(|x: &ProviderStream| x.url == st.url) {
                out.push(st);
            }
        }
    }
    out.truncate(8);
    out
}

/// Follow an embed page (and its iframe/gate chain) until direct
/// stream URLs appear. Returns direct streams only, each tagged with
/// the page it was extracted from as Referer.
/// A player page that says, in so many words, that it has no media.
/// The second embed on the SFlix film page is exactly this: alive,
/// fast, and empty ("MEDIA NOT FOUND"). Recognising it here means the
/// lane learns the answer in the time of one page fetch instead of
/// spending the whole render budget on extractors that cannot succeed.
/// Narrow on purpose: a body that carries any stream hint is never
/// "empty", however it talks.
fn empty_source_page(body: &str) -> Option<&'static str> {
    let l = body.to_ascii_lowercase();
    if l.contains(".m3u8") || l.contains(".mp4") || l.contains(".ts?")
        || l.contains("#ext-x-") || l.contains("<video")
        || l.contains("<iframe") || l.contains("jwplayer")
        || l.contains("hls.js") || l.contains("file:") || l.contains("source src")
    {
        return None;
    }
    for marker in [
        "media not found",
        "no media found",
        "media is not available",
        "video not found",
        "video is not available",
        "no sources available",
        "no source available",
        "content not found",
        "file not found",
    ] {
        if l.contains(marker) {
            return Some(marker);
        }
    }
    None
}

fn resolve_embed<'a>(
    url: &'a str,
    internal: &'a str,
    referer: Option<&'a str>,
    depth: usize,
    visited: &'a mut std::collections::HashSet<String>,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Vec<ProviderStream>> + Send + 'a>> {
    Box::pin(async move {
        let mut out: Vec<ProviderStream> = Vec::new();
        if depth > 6 || !visited.insert(url.to_string()) {
            return out;
        }
        let Ok(body) = fetch_page_ctx(url, referer, Some(internal)).await else {
            return out;
        };
        // Alive and empty is an answer, not a dead end: say so in one
        // line and fall through to the next candidate immediately.
        if let Some(marker) = empty_source_page(&body) {
            log_line("extract-empty", &format!(
                "host={} marker={}", host_of(url), marker));
            return out;
        }
        // Referer this page declares for its stream wins over the
        // embed page URL everywhere below (wrong-referer HTML
        // manifest, 2026-12-21).
        let declared = declared_referers(&body);
        // JSON gate response: {"src":"https://.../embed/..."} etc.
        let trimmed = body.trim_start();
        if trimmed.starts_with('{') {
            for key in ["src", "url", "file", "stream", "player"] {
                if let Some(v) = json_string_value(&body, key) {
                    if v.contains(".m3u8") || v.contains(".mp4") {
                        let stream_referer =
                            pick_declared_referer(&declared, &v)
                                .unwrap_or_else(|| url.to_string());
                        out.push(ProviderStream {
                            provider: internal.to_string(),
                            name: "Direct".to_string(),
                            quality: quality_of_url(&v),
                            url: v,
                            kind: "direct".to_string(),
                            referer: Some(stream_referer),
                            headers: Default::default(),
                            session_id: session_id_for_provider(internal),
        audio_lang: None,
                        });
                    } else if v.starts_with("http") {
                        let mut sub = resolve_embed(&v, internal, Some(url), depth + 1, visited).await;
                        out.append(&mut sub);
                    }
                }
            }
            if !out.is_empty() {
                return out;
            }
        }
        let streams = extract_streams(&body, url, internal);
        for s in &streams {
            if s.kind == "direct" {
                let mut s = s.clone();
                // A declared referer (extract_streams) is the one
                // the CDN checks; overwriting it with the embed
                // page URL returned an HTML page as the manifest.
                if s.referer.is_none() {
                    s.referer = Some(url.to_string());
                }
                out.push(s);
            }
        }
        if !out.is_empty() {
            return out;
        }
        // Mirror-proof specialized flows, keyed on page content:
        // Doodstream mirrors (d0o0d.com…) and Streamtape mirrors
        // are recognized by their markers, not their domain.
        if body.contains("/pass_md5/") {
            let found = extract_dood_html(&body, url, internal).await;
            if !found.is_empty() {
                return found;
            }
        }
        if body.contains("get_video?") {
            let found = extract_streamtape_html(&body, url, internal);
            if !found.is_empty() {
                return found;
            }
        }
        if body.contains("window.__P") {
            let found = zoko_streams(&body, url, internal);
            if !found.is_empty() {
                return found;
            }
        }
        if body.contains("a=race") && body.contains("\"ssr\"") {
            let found = extract_buzz_race(&body, url, internal).await;
            if !found.is_empty() {
                return found;
            }
        }
        // Ungated vidsrc-style player: window.CONFIG carries an
        // apiToken; the stream API then returns playlist URLs over
        // plain HTTP. (Gated pages mint the token via Turnstile in a
        // real browser — reqwest cannot; that server is dropped.)
        if let Some(token) = json_string_value(&body, "apiToken") {
            if !token.is_empty() {
                if let Some(base) = json_string_value(&body, "streamBase") {
                    let host = json_string_value(&body, "streamApiHost");
                    let api = match &host {
                        Some(h) if !h.is_empty() => {
                            let path = base.splitn(4, '/').nth(3).unwrap_or("");
                            format!("https://{h}/{path}")
                        }
                        _ => base.clone(),
                    };
                    let sep = if api.contains('?') { "&" } else { "?" };
                    // streamBase may already carry season/episode; the
                    // stream_urls flag + token complete the call.
                    let call = format!("{api}{sep}stream_urls&api_token={token}");
                    if let Ok(resp) = fetch_page_ctx(&call, Some(url), Some(internal)).await {
                        for layer in decode_layers(&resp) {
                            let streams = extract_streams(&layer, url, internal);
                            for mut st in streams.into_iter().filter(|x| x.kind == "direct") {
                                if st.referer.is_none() {
                                    st.referer = Some(
                                        pick_declared_referer(&declared, &st.url)
                                            .unwrap_or_else(|| url.to_string()));
                                }
                                if !out.iter().any(|x: &ProviderStream| x.url == st.url) {
                                    out.push(st);
                                }
                            }
                        }
                        if !out.is_empty() {
                            return out;
                        }
                    }
                }
            }
        }
        // window.CFG metaApi tells the stream host to append as ?sah=
        let mut sah: Option<String> = None;
        if let Some(meta) = json_string_value(&body, "metaApi") {
            if let Ok(meta_body) = fetch_page_ctx(&meta, Some(url), Some(internal)).await {
                // Title not in this server's catalogue: fail fast.
                if meta_body.contains("\"status_code\":404")
                    || meta_body.contains("\"status_code\":\"404\"")
                {
                    return out;
                }
                sah = json_string_value(&meta_body, "stream_urls_api_host");
            }
        }
        // Follow iframe embeds and gate targets one level deeper.
        let mut next: Vec<String> = streams
            .iter()
            .filter(|s| s.kind == "embed")
            .map(|s| s.url.clone())
            .collect();
        for t in gate_targets(&body, url) {
            if !next.contains(&t) {
                next.push(t);
            }
        }
        // Follow the chain in parallel: sequential depth-first
        // resolution meant one slow/dead iframe starved the rest.
        let mut jobs = Vec::new();
        for target in next.into_iter().take(6) {
            let target = match (&sah, target.contains("/embed/player/")) {
                (Some(host), true) => format!(
                    "{}{}sah={}",
                    target,
                    if target.contains('?') { "&" } else { "?" },
                    host
                ),
                _ => target,
            };
            if !visited.insert(target.clone()) {
                continue;
            }
            let referer = if target.contains("/embed/player/") {
                let scheme = if url.starts_with("http://") { "http" } else { "https" };
                format!("{scheme}://{}/", host_of(url))
            } else {
                url.to_string()
            };
            let internal_owned = internal.to_string();
            let mut branch_visited = visited.clone();
            // The target was inserted above only to dedupe siblings;
            // the branch must not inherit it or resolve_embed's own
            // visited check returns empty before fetching (chain dead).
            branch_visited.remove(&target);
            jobs.push(async move {
                resolve_embed(&target, &internal_owned, Some(&referer),
                    depth + 1, &mut branch_visited).await
            });
        }
        // Race the chain branches: join_all waited for the slowest
        // (often a dead iframe burning its full timeout) even when
        // a sibling branch had a direct stream in 300ms. First
        // direct stream wins, with a short grace to collect
        // near-simultaneous qualities from sibling branches.
        use futures::stream::{FuturesUnordered, StreamExt};
        let mut pending: FuturesUnordered<_> = jobs.into_iter().collect();
        let mut grace_until: Option<std::time::Instant> = None;
        while !pending.is_empty() {
            let wait = match grace_until {
                Some(t) => t.saturating_duration_since(std::time::Instant::now()),
                None => Duration::from_secs(6),
            };
            if wait.is_zero() {
                break;
            }
            match tokio::time::timeout(wait, pending.next()).await {
                Ok(Some(mut sub)) => {
                    if !sub.is_empty() && grace_until.is_none() {
                        let g = grace_ms_for(best_cleanliness(&sub), false);
                        grace_until = Some(
                            std::time::Instant::now() + Duration::from_millis(g));
                    }
                    out.append(&mut sub);
                    if out.len() >= 8 {
                        break;
                    }
                }
                _ => break,
            }
        }
        out
    })
}

/// MAL score/details for one anime id (v1.1.4). The WebView fetch
/// to Jikan alone kept failing (rate limit / network) and the card
/// showed "MAL score unavailable" even though the MAL id was known.
/// Server-side there are two independent sources, tried in order:
/// Jikan (retried once after a pause, it rate-limits hard), then the
/// MyAnimeList page itself, whose score/rank/members are in the
/// HTML. Returns the same shape the frontend builds from Jikan, or
/// None when neither source produced a real score — never a guess.
fn mal_num_after(html: &str, marker: &str) -> Option<f64> {
    let at = html.find(marker)? + marker.len();
    let rest = &html[at..];
    // Marker may end right at the number ("Ranked <strong>#1019")
    // or before the tag closes (itemprop="ratingValue" class=…>7.87).
    let start = if rest.starts_with(|c: char| c.is_ascii_digit()) {
        0
    } else {
        rest.find('>')? + 1
    };
    let text: String = rest[start..]
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '.' || *c == ',')
        .collect();
    text.replace(',', "").parse::<f64>().ok()
}
fn mal_int_after(html: &str, marker: &str) -> Option<i64> {
    mal_num_after(html, marker).map(|n| n as i64)
}
#[tauri::command]
async fn mal_details(mal_id: i64) -> Option<Value> {
    if mal_id <= 0 {
        return None;
    }
    let url = format!("https://myanimelist.net/anime/{mal_id}");
    // Source 1: Jikan, two attempts (429s are common when several
    // lookups race; a short pause usually clears them).
    for attempt in 0..2 {
        if attempt > 0 {
            tokio::time::sleep(Duration::from_millis(1200)).await;
        }
        let Ok(j) = fetch_json(&format!("https://api.jikan.moe/v4/anime/{mal_id}")).await
        else {
            continue;
        };
        let Some(a) = j.get("data") else { continue };
        let Some(score) = a.get("score").and_then(|v| v.as_f64()) else {
            continue;
        };
        let pick = |k: &str| a.get(k).cloned().unwrap_or(Value::Null);
        return Some(serde_json::json!({
            "malId": mal_id, "url": url, "score": score,
            "scoredBy": pick("scored_by"), "rank": pick("rank"),
            "popularity": pick("popularity"), "members": pick("members"),
            "type": pick("type"), "episodes": pick("episodes"),
            "status": pick("status"),
            "year": a.get("year").cloned()
                .filter(|v| !v.is_null())
                .or_else(|| a.pointer("/aired/prop/from/year").cloned())
                .unwrap_or(Value::Null),
            "season": pick("season"),
            "title": pick("title"), "titleEnglish": pick("title_english"),
        }));
    }
    // Source 2: the MAL page itself (score is schema.org markup).
    let html = fetch_page(&url).await.ok()?;
    let score = mal_num_after(&html, "itemprop=\"ratingValue\"")?;
    if !(0.0..=10.0).contains(&score) || score == 0.0 {
        return None;
    }
    Some(serde_json::json!({
        "malId": mal_id, "url": url, "score": score,
        "scoredBy": mal_int_after(&html, "itemprop=\"ratingCount\""),
        "rank": mal_int_after(&html, "Ranked <strong>#"),
        "popularity": mal_int_after(&html, "Popularity <strong>#"),
        "members": mal_int_after(&html, "Members <strong>"),
        "type": Value::Null, "episodes": Value::Null,
        "status": Value::Null, "year": Value::Null, "season": Value::Null,
        "title": Value::Null, "titleEnglish": Value::Null,
    }))
}

/// Season's own trailer (v1.1.0): a season is a derived work with
/// its own trailer. Searches YouTube for "<title> season N trailer"
/// server-side (the WebView cannot read youtube.com cross-origin)
/// and returns the best-matching video id, or None. The query is
/// built here from title+season only — no arbitrary URL fetching.
/// A result must actually mention the season — or, for a named
/// part released with its own identity (JoJo's "Stone Ocean"),
/// the part's own name — and "trailer"/"teaser" to be accepted,
/// so a random clip or the series trailer is never passed off as
/// the part's own.
#[tauri::command]
async fn find_season_trailer(
    title: String,
    season: i64,
    name: Option<String>,
) -> Option<String> {
    let title = title.trim();
    let part = name.as_deref().map(str::trim).filter(|n| !n.is_empty());
    if title.is_empty() || title.len() > 120 || !(0..=99).contains(&season)
        || part.map(|n| n.len() > 120).unwrap_or(false)
    {
        return None;
    }
    let query = match part {
        Some(n) => format!("{title} {n} official trailer"),
        None => format!("{title} season {season} official trailer"),
    };
    let url = format!(
        "https://www.youtube.com/results?search_query={}",
        url_encode(&query)
    );
    let html = fetch_page(&url).await.ok()?;
    // videoRenderer blocks: "videoId":"...","title":{"runs":[{"text":"..."}]}
    let mut best: Option<(i64, String)> = None;
    for chunk in html.split("\"videoId\":\"").skip(1).take(40) {
        let Some(id) = chunk.split('"').next() else { continue };
        if id.len() != 11
            || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            continue;
        }
        let Some(tpos) = chunk.find("\"title\":{\"runs\":[{\"text\":\"") else {
            continue;
        };
        let rest = &chunk[tpos + 26..];
        let Some(raw) = rest.split('"').next() else { continue };
        let name = html_unescape(&raw.replace("\\u0026", "&")).to_lowercase();
        // Title match by significant-token overlap: catalog titles
        // carry suffixes trailers drop ("Grand Blue Dreaming" vs
        // "Grand Blue Season 2 - Official Trailer").
        let tokens: Vec<String> = title.to_lowercase()
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| w.len() > 2).map(|w| w.to_string()).collect();
        let hits = tokens.iter().filter(|w| name.contains(w.as_str())).count();
        if tokens.is_empty() || hits < tokens.len().min(2) {
            continue;
        }
        let mut score = 0i64;
        // Named part: the trailer must carry the part's own name
        // (significant-token overlap), standing in for the season
        // mention an ordinary season trailer would have.
        if let Some(part_name) = part {
            let ptoks: Vec<String> = part_name.to_lowercase()
                .split(|c: char| !c.is_alphanumeric())
                .filter(|w| w.len() > 2).map(|w| w.to_string()).collect();
            let phits = ptoks.iter()
                .filter(|w| name.contains(w.as_str())).count();
            if !ptoks.is_empty() && phits >= ptoks.len().min(2) {
                score += 4;
            }
        }
        if name.contains(&format!("season {season}"))
            || name.contains(&format!("season{season}"))
            || name.contains(&format!("s{season} "))
            || name.contains(&format!("s{season}:"))
        {
            score += 4;
        }
        if name.contains("trailer") { score += 3; }
        // Anime parts often ship a "PV", not a "trailer" (Golden
        // Wind) — that wording alone kept their trailers unproven.
        if name.contains(" pv") || name.contains("pv ") || name.contains("promotional video") { score += 3; }
        if name.contains("teaser") { score += 2; }
        if name.contains("official") { score += 1; }
        if name.contains("reaction") || name.contains("review")
            || name.contains("explained") || name.contains("recap")
        {
            score -= 5;
        }
        if score >= 7 && best.as_ref().map(|(s, _)| score > *s).unwrap_or(true) {
            best = Some((score, id.to_string()));
        }
    }
    best.map(|(_, id)| id)
}


// ---------- extractor registry (loadExtractor dispatch) ----------

struct ExtractorSpec {
    name: &'static str,
    /// Main hosts, CloudStream ExtractorApi.mainUrl equivalents.
    hosts: &'static [&'static str],
    requires_referer: bool,
}

const EXTRACTORS: &[ExtractorSpec] = &[
    ExtractorSpec { name: "YouTube", hosts: &["youtube.com", "youtube-nocookie.com", "youtu.be"], requires_referer: false },
    ExtractorSpec { name: "Doodstream", hosts: &["doodstream.com", "dood.to", "dood.so", "dood.la", "dood.pm", "dood.sh", "dood.watch", "dood.wf", "dood.yt", "dood.cx", "d0000d.com", "d000d.com", "doods.pro"], requires_referer: true },
    ExtractorSpec { name: "Streamtape", hosts: &["streamtape.com", "streamtape.net", "streamtape.to", "strtape.cloud", "strtpe.link"], requires_referer: true },
    ExtractorSpec { name: "MixDrop", hosts: &["mixdrop.co", "mixdrop.to", "mixdrop.bz", "mixdrop.ch", "mixdrop.ag", "mixdrop.ps", "mdy48tn97.com"], requires_referer: true },
    ExtractorSpec { name: "Filemoon", hosts: &["filemoon.sx", "filemoon.in", "filemoon.to", "byse.sx"], requires_referer: true },
    ExtractorSpec { name: "Mp4Upload", hosts: &["mp4upload.com"], requires_referer: true },
    ExtractorSpec { name: "Vidsrc", hosts: &["vidsrc.to", "vidsrc.sh", "vidsrc.xyz", "vidsrc.cc", "vidsrc.net", "vidsrc.in", "2embed.cc", "multiembed.mov", "streamingnow.mov"], requires_referer: true },
    ExtractorSpec { name: "VidTube", hosts: &["down.vidtube.one", "vidtube.one"], requires_referer: true },
    // SFlix embed families (probed 2026-12-19: vidrift embed page
    // carries direct HLS in HTML; generic miner extracts it).
    ExtractorSpec { name: "Vidrift", hosts: &["vidrift.net", "embed.vidrift.net"], requires_referer: true },
    ExtractorSpec { name: "Cinezo", hosts: &["cinezo.live", "player.cinezo.live"], requires_referer: true },
    // Packed-script hosts (JWPlayer config in eval-packed JS): the
    // generic miner unpacks them; registration keeps referer rules
    // and mirror-label dispatch pointed at the right family.
    ExtractorSpec { name: "LuluStream", hosts: &["lulustream.com", "luluvdo.com", "luplaylu.com"], requires_referer: true },
    ExtractorSpec { name: "EarnVids", hosts: &["earnvids.xyz", "earnvids.com"], requires_referer: true },
    ExtractorSpec { name: "FastVip", hosts: &["fastvip.space"], requires_referer: true },
    ExtractorSpec { name: "OkStream", hosts: &["okstream.online"], requires_referer: true },
    ExtractorSpec { name: "FireStream", hosts: &["firestream.to", "firefreestream.space"], requires_referer: true },
    // SFlix/HydraHD embed aggregators (probed 2026-12-19: pages are
    // JS players; registration gives referer-correct generic mining
    // instead of the servers never being tried at all).
    ExtractorSpec { name: "VidFast", hosts: &["vidfast.vc", "vidfast.pro"], requires_referer: true },
    ExtractorSpec { name: "VidLink", hosts: &["vidlink.pro"], requires_referer: true },
    ExtractorSpec { name: "VidNest", hosts: &["vidnest.fun"], requires_referer: true },
    ExtractorSpec { name: "VidStorm", hosts: &["vidstorm.ru", "vidspark.to"], requires_referer: true },
    ExtractorSpec { name: "VixSrc", hosts: &["vixsrc.to"], requires_referer: true },
    ExtractorSpec { name: "PrimeSrc", hosts: &["primesrc.me"], requires_referer: true },
    ExtractorSpec { name: "OneSrc", hosts: &["1src.org"], requires_referer: true },
    ExtractorSpec { name: "YtHd", hosts: &["ythd.org"], requires_referer: true },
    ExtractorSpec { name: "XPass", hosts: &["play.xpass.top", "xpass.top"], requires_referer: true },
    ExtractorSpec { name: "VidBolt", hosts: &["vidbolt.pro", "vidup.to", "airflix1.com", "embedmaster.link"], requires_referer: true },
];

fn extractor_for(url: &str) -> Option<&'static ExtractorSpec> {
    let host = host_of(url);
    // Exact / subdomain match first (CloudStream: mainUrl prefix).
    for spec in EXTRACTORS {
        if spec.hosts.iter().any(|h| host == *h || host.ends_with(&format!(".{h}"))) {
            return Some(spec);
        }
    }
    // Mirror domains (doodstream mirrors move TLDs constantly):
    // same registrable label under another TLD, like CloudStream's
    // fuzzy partial-ratio pass.
    let label = host.split('.').next().unwrap_or("");
    if label.len() >= 5 {
        for spec in EXTRACTORS {
            if spec.hosts.iter().any(|h| h.split('.').next() == Some(label)) {
                return Some(spec);
            }
        }
    }
    // Mirror families that rotate the whole label, not just the TLD
    // (d0o0d.com for Doodstream, byseqekaho.com for Filemoon/Byse,
    // strtape/strtpe for Streamtape): prefix dispatch, like
    // CloudStream's fuzzy pass over registered extractors.
    let family: Option<&str> = if label.starts_with("dood") || label.starts_with("d0o0d")
        || label.starts_with("doods") {
        Some("Doodstream")
    } else if label.starts_with("byse") || label.starts_with("filemoon") {
        Some("Filemoon")
    } else if label.starts_with("streamtape") || label.starts_with("strtape")
        || label.starts_with("strtpe") {
        Some("Streamtape")
    } else if label.starts_with("mixdrop") || label.starts_with("mdy") {
        Some("MixDrop")
    } else if label.starts_with("lulu") {
        Some("LuluStream")
    } else if label.starts_with("earnvids") {
        Some("EarnVids")
    } else {
        None
    };
    family.and_then(|name| EXTRACTORS.iter().find(|spec| spec.name == name))
}

fn direct_stream(internal: &str, name: &str, url: String,
                 quality: Option<String>, referer: &str) -> ProviderStream {
    ProviderStream {
        provider: internal.to_string(),
        name: name.to_string(),
        quality: quality.or_else(|| quality_of_url(&url)),
        url,
        kind: "direct".to_string(),
        referer: Some(referer.to_string()),
        headers: sanitize_stream_headers(&std::collections::BTreeMap::from([
            ("Origin".to_string(),
             referer.split('/').take(3).collect::<Vec<_>>().join("/")),
        ])),
        session_id: session_id_for_provider(internal),
        audio_lang: None,
    }
}

/// YouTube extractor (trailers): innertube player API with mobile
/// clients, which return plain muxed format URLs (no cipher).
/// Only formats carrying both audio+video are emitted — a silent
/// adaptive video track is never passed off as the trailer.
async fn extract_youtube(url: &str, internal: &str) -> Vec<ProviderStream> {
    let id = url.split("v=").nth(1)
        .or_else(|| url.split("/embed/").nth(1))
        .or_else(|| url.split("youtu.be/").nth(1))
        .map(|t| t.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect::<String>())
        .unwrap_or_default();
    if id.len() != 11 {
        return Vec::new();
    }
    let clients: [(&str, &str, &str); 2] = [
        ("ANDROID", "19.09.37", "com.google.android.youtube/19.09.37 (Linux; U; Android 11) gzip"),
        ("IOS", "19.09.3", "com.google.ios.youtube/19.09.3 (iPhone14,3; U; CPU iOS 15_6 like Mac OS X)"),
    ];
    for (client_name, client_version, ua) in clients {
        let body = serde_json::json!({
            "context": { "client": {
                "clientName": client_name, "clientVersion": client_version,
                "hl": "en", "gl": "US" } },
            "videoId": id,
            "playbackContext": { "contentPlaybackContext": { "html5Preference": "HTML5_PREF_WANTS" } },
        });
        let Ok(client) = provider_client() else { continue };
        let Ok(resp) = client
            .post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
            .header("Content-Type", "application/json")
            .header("User-Agent", ua)
            .header("X-YouTube-Client-Name", if client_name == "ANDROID" { "3" } else { "5" })
            .header("X-YouTube-Client-Version", client_version)
            .json(&body)
            .send().await else { continue };
        let Ok(data) = resp.json::<Value>().await else { continue };
        let Some(streaming) = data.get("streamingData") else { continue };
        let mut out: Vec<ProviderStream> = Vec::new();
        if let Some(hls) = streaming.get("hlsManifestUrl").and_then(|v| v.as_str()) {
            out.push(direct_stream(internal, "YouTube", hls.to_string(),
                Some("720p".to_string()), url));
        }
        if let Some(formats) = streaming.get("formats").and_then(|v| v.as_array()) {
            for f in formats {
                let Some(u) = f.get("url").and_then(|v| v.as_str()) else { continue };
                let height = f.get("height").and_then(|v| v.as_i64()).unwrap_or(0);
                out.push(direct_stream(internal, "YouTube", u.to_string(),
                    if height > 0 { Some(format!("{height}p")) } else { None }, url));
            }
        }
        if !out.is_empty() {
            out.sort_by_key(|s| std::cmp::Reverse(
                s.quality.as_deref().and_then(|q| q.trim_end_matches('p').parse::<i64>().ok()).unwrap_or(0)));
            return out;
        }
    }
    Vec::new()
}

/// Doodstream extractor: /e/{id} page -> /pass_md5/{hash}/{token}
/// -> CDN base URL + token/expiry (CloudStream DoodExtractor flow).
async fn extract_dood(url: &str, internal: &str, referer: Option<&str>) -> Vec<ProviderStream> {
    let Ok(html) = fetch_page_ctx(url, referer, Some(internal)).await else { return Vec::new() };
    extract_dood_html(&html, url, internal).await
}

/// Dood flow from an already-fetched page: mirror domains change
/// constantly (d0o0d.com today), so the /pass_md5/ marker in the
/// page — not the host — is what identifies a Doodstream embed.
async fn extract_dood_html(html: &str, url: &str, internal: &str) -> Vec<ProviderStream> {
    let Some(at) = html.find("/pass_md5/") else { return Vec::new() };
    let rest = &html[at..];
    let path: String = rest.chars()
        .take_while(|c| !matches!(c, '"' | '\'' | '<' | '>' | ' ' | ')'))
        .collect();
    let token = path.rsplit('/').next().unwrap_or("").to_string();
    if token.is_empty() {
        return Vec::new();
    }
    let Some(pass_url) = absolutize(url, &path) else { return Vec::new() };
    let Ok(base) = fetch_page_ctx(&pass_url, Some(url), Some(internal)).await else { return Vec::new() };
    let base = base.trim();
    if !base.starts_with("http") {
        return Vec::new();
    }
    let expiry = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis()).unwrap_or(0);
    vec![direct_stream(internal, "Doodstream",
        format!("{base}1234567890?token={token}&expiry={expiry}"),
        None, url)]
}

/// Streamtape extractor: the get_video URL is assembled in page JS;
/// when a complete one is present in any decoding layer, take it.
async fn extract_streamtape(url: &str, internal: &str, referer: Option<&str>) -> Vec<ProviderStream> {
    let Ok(html) = fetch_page_ctx(url, referer, Some(internal)).await else { return Vec::new() };
    extract_streamtape_html(&html, url, internal)
}

fn extract_streamtape_html(html: &str, url: &str, internal: &str) -> Vec<ProviderStream> {
    for layer in decode_layers(html) {
        if let Some(at) = layer.find("get_video?") {
            let tail: String = layer[at..].chars()
                .take_while(|c| !matches!(c, '"' | '\'' | '<' | '>' | ' ' | ')'))
                .collect();
            if tail.contains("token=") {
                if let Some(u) = absolutize(url, &format!("/{tail}")) {
                    return vec![direct_stream(internal, "Streamtape", u, None, url)];
                }
            }
        }
    }
    Vec::new()
}

/// loadExtractor: dispatch an embed/server page to its registered
/// extractor (exact host, then mirror label), falling back to the
/// generic chain miner. Returns direct streams ONLY — an empty
/// result means this server does not play, never an embed fallback.
/// Media container named by the URL path itself (query stripped),
/// CloudStream ExtractorLink-style: such a URL is already direct.
fn direct_media_kind(url: &str) -> Option<&'static str> {
    let path = url.split(['?', '#']).next().unwrap_or(url)
        .to_ascii_lowercase();
    for ext in [".m3u8", ".mp4", ".webm", ".mkv", ".mov", ".ts"] {
        if path.ends_with(ext) {
            return Some(&ext[1..]);
        }
    }
    None
}

async fn load_extractor(url: &str, internal: &str,
                        referer: Option<&str>) -> Vec<ProviderStream> {
    if excluded_source_name(internal) || excluded_source_url(url)
        || referer.map(excluded_source_url).unwrap_or(false) {
        return Vec::new();
    }
    let dub_kind = dub_kind_of_embed(url);
    let tag = |mut found: Vec<ProviderStream>| {
        if let Some(kind) = &dub_kind {
            for st in &mut found {
                if st.audio_lang.is_none() {
                    st.audio_lang = Some(kind.clone());
                }
            }
        }
        found.into_iter().filter(|st| !excluded_stream(st)).collect()
    };
    if direct_media_kind(url).is_some() {
        return tag(vec![direct_stream(internal, "Direct", url.to_string(),
            None, referer.unwrap_or(url))]);
    }
    if let Some(spec) = extractor_for(url) {
        let found = match spec.name {
            "YouTube" => extract_youtube(url, internal).await,
            "Doodstream" => extract_dood(url, internal, referer).await,
            "Streamtape" => extract_streamtape(url, internal, referer).await,
            _ => Vec::new(),
        };
        if !found.is_empty() {
            return tag(found);
        }
        // Registered host but specialized flow found nothing: the
        // generic miner still gets its chance (packed scripts,
        // gate APIs) before the server is dropped.
        let _ = spec.requires_referer;
    }
    // Playfix: a registered extractor that requires a referer
    // (Vidrift) was fetched with none when extract_stream built
    // the embed itself; the embed page is its own referer.
    let own_referer;
    let referer = match referer {
        Some(r) => Some(r),
        None if extractor_for(url).map(|s| s.requires_referer).unwrap_or(false) => {
            own_referer = url.to_string();
            Some(own_referer.as_str())
        }
        None => None,
    };
    let mut visited = std::collections::HashSet::new();
    tag(resolve_embed(url, internal, referer, 0, &mut visited).await
        .into_iter().filter(|s| s.kind == "direct").collect())
}

#[tauri::command]
async fn extract_stream(url: String, provider: Option<String>)
    -> Result<Vec<ProviderStream>, String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("code=bad-url reason=bad-url Stream page URL must start with http:// or https://".to_string());
    }
    let internal = provider.as_deref().map(str::trim)
        .filter(|p| !p.is_empty()).unwrap_or("Server");
    if excluded_source_name(internal) || excluded_source_url(&url) {
        return Err("code=source-excluded reason=source-excluded Source excluded".to_string());
    }
    let streams = load_extractor(&url, internal, None).await;
    if streams.is_empty() {
        // Machine-readable cause: JS logs this verbatim as
        // code=/reason= on the extract-fail line. No HTTP status
        // is claimed here — the embed fetch may have answered 200
        // with no stream in it.
        return Err("code=no-direct-stream reason=no-direct-stream No direct stream found on this server".to_string());
    }
    Ok(streams)
}

/// AJAX server lists (movies2023 theme — TopCinema and clones):
/// the watch page renders only the first server's iframe; the rest
/// are <li data-id="67515" data-server="1"> items whose embed is
/// fetched on click via POST {MyAjaxURL}Single/Server.php {id, i}.
/// Verified live against topcineema.com (8 servers, Dune Part Two).
/// Returns every server's embed URL so each goes through the
/// extractor registry like any other embed.
async fn ajax_server_embeds(html: &str, page_url: &str, internal: &str) -> Vec<String> {
    let Some(at) = html.find("MyAjaxURL") else { return Vec::new() };
    let mut seg_end = (at + 300).min(html.len());
    while seg_end > at && !html.is_char_boundary(seg_end) {
        seg_end -= 1;
    }
    let seg = &html[at..seg_end];
    // MyAjaxURL = "https://…/Ajaxat/"; (spacing varies by theme)
    let Some(ajax_base) = ["\"", "'"].iter().find_map(|q| {
        let needle = format!("{q}http");
        let start = seg.find(&needle)?;
        let rest = &seg[start + q.len()..];
        rest.split(*q).next().map(|v| v.to_string())
    }) else { return Vec::new() };
    if !ajax_base.starts_with("http") {
        return Vec::new();
    }
    // (post id, server index) pairs from the server list items.
    let lower = html.to_ascii_lowercase();
    let mut pairs: Vec<(String, String)> = Vec::new();
    let mut pos = 0usize;
    while let Some(rel) = lower[pos..].find("data-server=") {
        let start = pos + rel;
        let from = start.saturating_sub(200);
        let mut seg_end = (start + 200).min(html.len());
        while seg_end > start && !html.is_char_boundary(seg_end) {
            seg_end -= 1;
        }
        let mut seg_start = from;
        while seg_start < start && !html.is_char_boundary(seg_start) {
            seg_start += 1;
        }
        // data-id sits before data-server in the same <li>; take
        // the LAST one before it so a neighbouring item's id can
        // never pair with this server index.
        let before = &html[seg_start..start];
        let id = before.rfind("data-id=").and_then(|at| {
            attr_of(&before[at..], "data-id")
        });
        let seg = &html[start..seg_end];
        if let (Some(id), Some(i)) = (id, attr_of(seg, "data-server")) {
            if id.chars().all(|c| c.is_ascii_digit())
                && i.chars().all(|c| c.is_ascii_digit())
                && !pairs.contains(&(id.clone(), i.clone())) {
                pairs.push((id, i));
            }
        }
        pos = start + 12;
        if pos >= html.len() || pairs.len() >= 10 {
            break;
        }
    }
    if pairs.is_empty() {
        return Vec::new();
    }
    let endpoint = format!("{}Single/Server.php", ajax_base.trim_end_matches('/').to_string() + "/");
    let fetches = pairs.into_iter().map(|(id, i)| {
        let endpoint = endpoint.clone();
        let page = page_url.to_string();
        let internal = internal.to_string();
        async move {
            let client = provider_client().ok()?;
            // id/i are digit-validated above; manual form body avoids
            // pulling reqwest's "form" feature for two fields.
            let req = client.post(&endpoint)
                .header("Referer", &page)
                .header("X-Requested-With", "XMLHttpRequest")
                .header("Content-Type", "application/x-www-form-urlencoded")
                .body(format!("id={id}&i={i}"));
            let req = apply_session_to_request(req, &internal, &endpoint);
            let resp = req.send().await.ok()?;
            capture_set_cookies(&internal, resp.url().as_str(),
                resp.headers());
            if !resp.status().is_success() {
                return None;
            }
            let body = resp.text().await.ok()?;
            // Response is an iframe snippet; reuse the stream miner.
            extract_streams(&body, &page, &internal).into_iter()
                .find(|s| s.kind == "embed").map(|s| s.url)
        }
    });
    // Race the AJAX server list too: these are extra servers (the
    // first is already an iframe on the page), so waiting for the
    // slowest of 10 POSTs before extraction even starts was pure
    // delay. Collect the first few, brief grace, move on.
    use futures::stream::{FuturesUnordered, StreamExt};
    let mut pending: FuturesUnordered<_> = fetches.into_iter().collect();
    let mut embeds: Vec<String> = Vec::new();
    let mut grace_until: Option<std::time::Instant> = None;
    while !pending.is_empty() && embeds.len() < 6 {
        let wait = match grace_until {
            Some(t) => t.saturating_duration_since(std::time::Instant::now()),
            None => Duration::from_millis(1500),
        };
        if wait.is_zero() {
            break;
        }
        match tokio::time::timeout(wait, pending.next()).await {
            Ok(Some(Some(embed))) => {
                if grace_until.is_none() {
                    grace_until = Some(
                        std::time::Instant::now() + Duration::from_millis(200));
                }
                if !embeds.contains(&embed) {
                    embeds.push(embed);
                }
            }
            Ok(Some(None)) => {}
            _ => break,
        }
    }
    embeds
}


/// Episode number explicitly named in a URL slug / query / link
/// text ("episode-5", "ep5", "?ep=5", "Episode 5", "الحلقة 5").
/// Returns None when nothing explicit is named — a bare trailing
/// number is an id (steinsgate-872), never an episode.
fn explicit_episode_number(text: &str) -> Option<i64> {
    let lower = text.to_ascii_lowercase();
    let tokens: Vec<&str> = lower
        .split(|c: char| !c.is_ascii_alphanumeric() && !('\u{0600}'..='\u{06ff}').contains(&c))
        .filter(|t| !t.is_empty())
        .collect();
    for (i, tok) in tokens.iter().enumerate() {
        // Fused forms: episode5 / ep5 / e5 (only after a separator,
        // which tokenisation already guaranteed).
        for prefix in ["episode", "ep"] {
            if let Some(rest) = tok.strip_prefix(prefix) {
                if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit()) {
                    return rest.parse().ok();
                }
            }
        }
        // s01e05 fused season/episode.
        if tok.len() >= 4 && tok.starts_with('s') {
            if let Some(e_at) = tok.find('e') {
                let (s_part, e_part) = (&tok[1..e_at], &tok[e_at + 1..]);
                if !s_part.is_empty() && s_part.chars().all(|c| c.is_ascii_digit())
                    && !e_part.is_empty() && e_part.chars().all(|c| c.is_ascii_digit()) {
                    return e_part.parse().ok();
                }
            }
        }
        if matches!(*tok, "episode" | "ep" | "الحلقة" | "حلقة") {
            if let Some(next) = tokens.get(i + 1) {
                if next.chars().all(|c| c.is_ascii_digit()) {
                    return next.parse().ok();
                }
            }
        }
    }
    None
}

/// Explicit season named in a slug ("season-2", "s02e05"), if any.
fn explicit_season_number(text: &str) -> Option<i64> {
    let lower = text.to_ascii_lowercase();
    let tokens: Vec<&str> = lower
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|t| !t.is_empty())
        .collect();
    for (i, tok) in tokens.iter().enumerate() {
        if *tok == "season" {
            if let Some(next) = tokens.get(i + 1) {
                if next.chars().all(|c| c.is_ascii_digit()) {
                    return next.parse().ok();
                }
            }
        }
        if let Some(rest) = tok.strip_prefix("season") {
            if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit()) {
                return rest.parse().ok();
            }
        }
        // "3rd-season" / "3rd season" (anime season entries).
        for suffix in ["st", "nd", "rd", "th"] {
            if let Some(num) = tok.strip_suffix(suffix) {
                if !num.is_empty() && num.chars().all(|c| c.is_ascii_digit())
                    && tokens.get(i + 1) == Some(&"season") {
                    return num.parse().ok();
                }
            }
        }
        // Bare "s3" token (grand-blue-s3-episode-10).
        if tok.len() >= 2 && tok.len() <= 3 && tok.starts_with('s')
            && tok[1..].chars().all(|c| c.is_ascii_digit()) {
            return tok[1..].parse().ok();
        }
        if tok.len() >= 4 && tok.starts_with('s') {
            if let Some(e_at) = tok.find('e') {
                let s_part = &tok[1..e_at];
                if !s_part.is_empty() && s_part.chars().all(|c| c.is_ascii_digit())
                    && tok[e_at + 1..].chars().all(|c| c.is_ascii_digit())
                    && e_at > 1 {
                    return s_part.parse().ok();
                }
            }
        }
    }
    None
}

/// Part number explicitly named in a slug/title ("part-2",
/// "Part 2"), if any. Split-cour entries renumber from E1, so
/// Part 2 Episode 1 is not Season Episode 1 (v1.8.38).
fn explicit_part_number(text: &str) -> Option<i64> {
    let lower = text.to_ascii_lowercase();
    let tokens: Vec<&str> = lower
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|t| !t.is_empty())
        .collect();
    for (i, tok) in tokens.iter().enumerate() {
        if *tok == "part" {
            if let Some(next) = tokens.get(i + 1) {
                if next.chars().all(|c| c.is_ascii_digit()) {
                    return next.parse().ok();
                }
            }
        }
        if let Some(rest) = tok.strip_prefix("part") {
            if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit()) {
                return rest.parse().ok();
            }
        }
    }
    None
}

/// "The Final Season" identity (v1.8.38): it carries no season
/// digit, so season checks were blind to it and its Episode 1
/// served S1E1. It is the last season, never the first.
fn names_final_season(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    let tokens: Vec<&str> = lower
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|t| !t.is_empty())
        .collect();
    tokens.windows(2).any(|w| w == ["final", "season"])
}

/// Episode pages linked from a series index page. Anime sites
/// (AnimeGG /series/steins-gate, GogoAnime category pages, Arabic
/// season pages) answer search with the series page, which carries
/// no player at all — only episode anchors. The hunt used to stop
/// there and report "matched — no playable stream" for every such
/// source (his Steins;Gate sheet: 187 tried, 0 streams). Follow
/// the anchor that explicitly names the wanted episode; a wrong
/// explicit episode/season is rejected, never guessed.
/// Distinctive title tokens in a URL path slug. Generic routing
/// words, numbers and opaque ids carry no identity.
fn slug_identity_tokens(url: &str) -> Vec<String> {
    const STOP: &[&str] = &["watch", "episode", "ep", "season", "part",
        "anime", "series", "movie", "show", "tv", "sub", "dub",
        "subbed", "dubbed", "english", "online", "free", "hd",
        "the", "a", "an", "of", "and", "to", "in", "on", "for",
        "final", "stage", "st", "nd", "rd", "th", "s", "e"];
    let path = url.split("://").nth(1).unwrap_or(url)
        .splitn(2, '/').nth(1).unwrap_or("");
    let mut out: Vec<String> = Vec::new();
    for tok in path.to_ascii_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric()) {
        if tok.len() < 2 || STOP.contains(&tok)
            || tok.chars().all(|c| c.is_ascii_digit())
            // Opaque id segment (letters+digits mashed): no identity.
            || (tok.len() >= 6 && tok.chars().any(|c| c.is_ascii_digit())) {
            continue;
        }
        if !out.iter().any(|t| t == tok) { out.push(tok.to_string()); }
    }
    out
}

fn episode_anchor_targets(html: &str, base: &str, season: Option<i64>, episode: i64,
    alt_episode: Option<i64>) -> Vec<String> {
    let base_host = host_of(base);
    let base_tokens = slug_identity_tokens(base);
    let mut scored: Vec<(i64, usize, String)> = Vec::new();
    for (href, text) in anchors(html) {
        let Some(url) = absolutize(base, &href) else { continue };
        let url_host = host_of(&url);
        if url_host != base_host
            && url_host.split('.').next() != base_host.split('.').next() {
            continue;
        }
        let clean = url.split('#').next().unwrap_or(&url).to_string();
        if clean == base.split('#').next().unwrap_or(base) {
            continue;
        }
        let slug_ep = explicit_episode_number(&url);
        let text_ep = explicit_episode_number(&text);
        // The same episode under the other numbering (part-local
        // E1 = season-through E13) is equally explicit (v1.8.38).
        let ep_ok = |got: Option<i64>| got.is_none()
            || got == Some(episode) || got == alt_episode;
        if !ep_ok(slug_ep) || !ep_ok(text_ep) {
            continue;
        }
        // Final Season / Part 2+ identity (v1.8.38): without a
        // proven alternate numbering the wanted work is not a
        // split-cour part, so its anchors are a different work
        // (Final Season E1 / Part 2 E1 serving S1E1 / S3E1).
        if alt_episode.is_none() {
            let final_named = [&url, &text, &base.to_string()]
                .iter().any(|t| names_final_season(t));
            if final_named && season == Some(1) { continue; }
            let part_named = [&url, &text, &base.to_string()]
                .iter().filter_map(|t| explicit_part_number(t)).max();
            if part_named.is_some_and(|part| part > 1) { continue; }
        }
        if slug_ep.is_none() && text_ep.is_none() {
            // Pure-number link text ("5") on an episode list counts,
            // but only when the href also looks episodic.
            let t = text.trim();
            let pure = t.parse::<i64>().ok() == Some(episode)
                || t.parse::<i64>().ok() == alt_episode;
            let episodic = url.to_ascii_lowercase().contains("episode")
                || url.contains("/ep") || url.contains("?ep=");
            if !(pure && episodic) {
                continue;
            }
        }
        // Wrong-season rejection (v1.8.8): the anchor URL, its
        // link text, AND the index page itself can each name the
        // season. A season-3 index page lists bare /episode-10
        // anchors with no season in the href at all — following
        // one played S3E10 labelled S1E10 (his Grand Blue
        // screenshot). Any explicit wrong season rejects.
        if let Some(want) = season.filter(|w| *w > 0) {
            let named = [explicit_season_number(&url),
                explicit_season_number(&text),
                explicit_season_number(base)];
            if named.iter().flatten().any(|got| *got != want) {
                continue;
            }
        }
        let mut score = 0i64;
        if slug_ep == Some(episode) { score += 4; }
        if text_ep == Some(episode) { score += 2; }
        // An anchor explicitly naming the RIGHT season outranks
        // bare episode anchors on a multi-season index page.
        if season.filter(|w| *w > 0).is_some()
            && explicit_season_number(&url) == season {
            score += 6;
        }
        let lower_href = href.to_ascii_lowercase();
        if lower_href.contains("#sub") { score += 1; }
        if lower_href.contains("#dub") { score -= 1; }
        // Identity overlap with the picked page's own slug
        // (v1.8.114, his Apothecary Diaries Season 3 frame playing
        // Reborn as a Vending Machine): a series page also carries
        // recommended/other-work episode anchors with the same
        // episode number, and the candidate inherited the picked
        // page's title, so no later identity check ever saw the
        // wrong work. Anchors sharing the page's title tokens are
        // this work; zero-overlap anchors are other works when a
        // matching anchor exists. Opaque-id anchors (no title
        // tokens anywhere) keep the old behavior.
        let overlap = slug_identity_tokens(&clean).iter()
            .filter(|t| base_tokens.contains(t)).count();
        if !scored.iter().any(|(_, _, u)| u == &clean) {
            scored.push((score, overlap, clean));
        }
    }
    let max_overlap = scored.iter().map(|(_, o, _)| *o).max().unwrap_or(0);
    if max_overlap >= 2 {
        // Keep the best identity tier (one token of slack for an
        // abbreviated slug); a different named part sharing only
        // the franchise tokens (Diamond is Unbreakable anchors on
        // a Stone Ocean page) falls below it.
        scored.retain(|(_, o, _)| *o + 1 >= max_overlap);
    } else if max_overlap == 1 {
        scored.retain(|(_, o, _)| *o >= 1);
    }
    scored.sort_by(|a, b| b.1.cmp(&a.1).then(b.0.cmp(&a.0)));
    scored.into_iter().map(|(_, _, u)| u).take(3).collect()
}

/// ZokoAnime player pages carry their config in window.__P: base64
/// of the JSON XORed with the public key in the site's own
/// /core/obfuscate.js ("otaku-embed-v1"). Decoded live 2026-12-16
/// for Steins;Gate ep5: src/backup_src are direct HLS masters.
/// Content-keyed (the __P blob), not domain-keyed, so mirrors work.
fn zoko_streams(html: &str, page_url: &str, internal: &str) -> Vec<ProviderStream> {
    let mut out = Vec::new();
    let Some(at) = html.find("window.__P") else { return out };
    let rest = &html[at..];
    let Some(q1) = rest.find('"') else { return out };
    let Some(q2) = rest[q1 + 1..].find('"') else { return out };
    let blob = &rest[q1 + 1..q1 + 1 + q2];
    if blob.len() < 40 {
        return out;
    }
    use base64::Engine;
    let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(blob) else {
        return out;
    };
    const KEY: &[u8] = b"otaku-embed-v1";
    let decoded: Vec<u8> = bytes.iter().enumerate()
        .map(|(i, b)| b ^ KEY[i % KEY.len()]).collect();
    let Ok(text) = String::from_utf8(decoded) else { return out };
    for key in ["src", "backup_src", "download_url"] {
        if let Some(v) = json_string_value(&text, key) {
            let v = unescape_js(&v);
            if v.starts_with("http")
                && (v.contains(".m3u8") || v.contains(".mp4") || v.contains(".webm"))
                && !out.iter().any(|x: &ProviderStream| x.url == v) {
                out.push(ProviderStream {
                    provider: internal.to_string(),
                    name: "Direct".to_string(),
                    quality: quality_of_url(&v),
                    url: v,
                    kind: "direct".to_string(),
                    referer: Some(page_url.to_string()),
                    headers: Default::default(),
                    session_id: session_id_for_provider(internal),
        audio_lang: None,
                });
            }
        }
    }
    out
}

/// HiAnime (hianime.fm) server discovery, verified live 2026-12-16
/// against Steins;Gate: the watch page itself has no player; the
/// site's own API serves episode/list/{animeId} (data-number +
/// data-id per episode) and episode/servers?episodeId= (server
/// items whose data-hash is the base64 embed URL — ZokoAnime and
/// MegaPlay sub/dub). Returns embed URLs for the extractor
/// registry; playback still only ever happens in Mivo's player.
async fn hianime_embeds(page_url: &str, episode: Option<i64>, internal: &str) -> Vec<String> {
    let host = host_of(page_url);
    if !host.starts_with("hianime.") {
        return Vec::new();
    }
    // Anime id: trailing digits of the slug (steinsgate-872), or
    // ?ep= already names an episode id directly.
    let ep_param = page_url.split("?ep=").nth(1)
        .and_then(|r| r.split('&').next())
        .filter(|v| !v.is_empty() && v.chars().all(|c| c.is_ascii_digit()))
        .map(|v| v.to_string());
    let origin = {
        let scheme = if page_url.starts_with("http://") { "http" } else { "https" };
        let authority = page_url.split("://").nth(1).unwrap_or("")
            .split('/').next().unwrap_or("");
        format!("{scheme}://{authority}")
    };
    let episode_id = match ep_param {
        Some(id) => Some(id),
        None => {
            let slug = page_url.split(['?', '#']).next().unwrap_or(page_url)
                .trim_end_matches('/').rsplit('/').next().unwrap_or("");
            let anime_id = slug.rsplit('-').next()
                .filter(|v| !v.is_empty() && v.chars().all(|c| c.is_ascii_digit()))
                .map(|v| v.to_string());
            let Some(anime_id) = anime_id else { return Vec::new() };
            let list_url = format!("{origin}/api/theme/episode/list/{anime_id}");
            let Ok(body) = fetch_page_ctx(&list_url, Some(page_url), Some(internal)).await else {
                return Vec::new();
            };
            // Items: data-number="5" data-id="14553" (order varies).
            let want = episode.unwrap_or(1);
            let lower = body.to_ascii_lowercase();
            let mut found: Option<String> = None;
            let mut pos = 0usize;
            while let Some(rel) = lower[pos..].find("data-number=") {
                let start = pos + rel;
                let mut seg_end = (start + 400).min(body.len());
                while seg_end > start && !body.is_char_boundary(seg_end) {
                    seg_end -= 1;
                }
                let seg = &body[start..seg_end];
                if attr_of(seg, "data-number").and_then(|v| v.parse::<i64>().ok()) == Some(want) {
                    found = attr_of(seg, "data-id");
                    if found.is_some() {
                        break;
                    }
                }
                pos = start + 12;
                if pos >= body.len() {
                    break;
                }
            }
            found
        }
    };
    let Some(episode_id) = episode_id else { return Vec::new() };
    let servers_url = format!("{origin}/api/theme/episode/servers?episodeId={episode_id}");
    let Ok(body) = fetch_page_ctx(&servers_url, Some(page_url), Some(internal)).await else {
        return Vec::new();
    };
    // data-hash="<base64 embed url>", sub block before dub block in
    // the markup, so document order already prefers sub.
    let mut out: Vec<String> = Vec::new();
    let lower = body.to_ascii_lowercase();
    let mut pos = 0usize;
    while let Some(rel) = lower[pos..].find("data-hash=") {
        let start = pos + rel;
        let mut seg_end = (start + 400).min(body.len());
        while seg_end > start && !body.is_char_boundary(seg_end) {
            seg_end -= 1;
        }
        if let Some(hash) = attr_of(&body[start..seg_end], "data-hash") {
            if let Some(url) = b64_decode(&hash) {
                let url = unescape_js(url.trim());
            if url.starts_with("http") && !out.contains(&url) {
                    out.push(url);
                }
            }
        }
        pos = start + 10;
        if pos >= body.len() || out.len() >= 24 {
            break;
        }
    }
    select_sub_dub_embeds(out)
}

/// Up to 4 sub + 4 dub embeds: document order is sub-block first,
/// so a plain cap could keep eight sub servers and no dub at all
/// even though the title has one (his screenshot: only Original).
fn select_sub_dub_embeds(urls: Vec<String>) -> Vec<String> {
    let (mut sub, mut dub): (Vec<String>, Vec<String>) = (Vec::new(), Vec::new());
    for u in urls {
        if dub_kind_of_embed(&u).is_some() { dub.push(u); } else { sub.push(u); }
    }
    sub.truncate(4);
    dub.truncate(4);
    sub.extend(dub);
    sub
}

fn page_title_text(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let Some(start) = lower.find("<title") else {
        return String::new();
    };
    let Some(gt) = lower[start..].find('>') else {
        return String::new();
    };
    let rest = &html[start + gt + 1..];
    let end = rest.to_ascii_lowercase().find("</title>")
        .unwrap_or(rest.len().min(300));
    rest[..end].to_string()
}
/// Explicit wrong season/episode evidence in the page URL or its
/// <title> (v1.8.21). A ready player on such a page is the wrong
/// episode, however clean it looks; unknown stays allowed because
/// many watch pages name neither.
fn wrong_episode_page(url: &str, html: &str,
    season: Option<i64>, episode: Option<i64>,
    alt_episode: Option<i64>) -> bool {
    let title = page_title_text(html);
    if let Some(want) = episode {
        for got in [explicit_episode_number(url),
                    explicit_episode_number(&title)] {
            if got.is_some() && got != Some(want)
                && got != alt_episode { return true; }
        }
    }
    // Final Season / Part 2+ page for a non-part hunt (v1.8.38).
    if alt_episode.is_none() && episode.is_some() {
        if season == Some(1)
            && (names_final_season(url) || names_final_season(&title)) {
            return true;
        }
        let part = [explicit_part_number(url),
            explicit_part_number(&title)].into_iter().flatten().max();
        if part.is_some_and(|part| part > 1) { return true; }
    }
    if let Some(want) = season.filter(|w| *w > 0) {
        for got in [explicit_season_number(url),
                    explicit_season_number(&title)] {
            if got.is_some() && got != Some(want) { return true; }
        }
    }
    false
}

/// Same-host /watch/ anchors on a title page (Akwam shape:
/// /watch/{server}/{id}/{slug} per quality, probed 2026-12-19).
/// The title page itself carries no iframe, and appending a
/// "/watch/" suffix to the title URL 404s — the real watch pages
/// are these anchors. Followed only when the page yielded no
/// player, through the same extractor chain.
fn watch_anchor_targets(html: &str, base: &str) -> Vec<String> {
    let base_host = host_of(base);
    let base_tokens = slug_identity_tokens(base);
    let mut scored: Vec<(usize, String)> = Vec::new();
    for (href, _text) in anchors(html) {
        let Some(url) = absolutize(base, &href) else { continue };
        if host_of(&url) != base_host { continue; }
        let clean = url.split('#').next().unwrap_or(&url).to_string();
        if !clean.contains("/watch/") { continue; }
        if clean.trim_end_matches('/').ends_with("/watch") { continue; }
        // Same identity rule as episode anchors (v1.8.114): a
        // title page's recommended /watch/ links are other works.
        let overlap = slug_identity_tokens(&clean).iter()
            .filter(|t| base_tokens.contains(t)).count();
        if !scored.iter().any(|(_, u)| u == &clean) {
            scored.push((overlap, clean));
        }
    }
    let max_overlap = scored.iter().map(|(o, _)| *o).max().unwrap_or(0);
    if max_overlap >= 2 {
        scored.retain(|(o, _)| *o + 1 >= max_overlap);
    } else if max_overlap == 1 {
        scored.retain(|(o, _)| *o >= 1);
    }
    scored.sort_by(|a, b| b.0.cmp(&a.0));
    scored.into_iter().map(|(_, u)| u).take(6).collect()
}


/// GET with XHR headers (Anikoto/HydraHD ajax gates return
/// 500/404 without X-Requested-With + watch-page Referer;
/// verified live 2026-12-19).
async fn fetch_xhr(url: &str, referer: &str, internal: &str)
    -> Option<String>
{
    let client = provider_client().ok()?;
    let req = client.get(url)
        .header("Referer", referer)
        .header("X-Requested-With", "XMLHttpRequest")
        .header("Accept", "application/json, text/html, */*");
    let req = apply_session_to_request(req, internal, url);
    let resp = req.send().await.ok()?;
    capture_set_cookies(internal, resp.url().as_str(), resp.headers());
    if !resp.status().is_success() { return None; }
    resp.text().await.ok()
}

fn origin_of(page_url: &str) -> String {
    let scheme = if page_url.starts_with("http://") { "http" }
        else { "https" };
    let authority = page_url.split("://").nth(1).unwrap_or("")
        .split('/').next().unwrap_or("");
    format!("{scheme}://{authority}")
}

/// Anikoto (foreign anime, probed 2026-12-19): watch page
/// data-anime-id -> ajax/episode/list -> data-ids ->
/// ajax/server/list -> data-link-id -> ajax/server?get= ->
/// embed URL (megaplay family). Sub and dub servers both listed.
async fn anikoto_embeds(html: &str, page_url: &str,
    episode: Option<i64>, internal: &str) -> Vec<String>
{
    if !host_of(page_url).starts_with("anikoto.") {
        return Vec::new();
    }
    let Some(anime_id) = attr_of(html, "data-anime-id") else {
        return Vec::new();
    };
    let origin = origin_of(page_url);
    let Some(list) = fetch_xhr(
        &format!("{origin}/ajax/episode/list/{anime_id}"),
        page_url, internal).await else { return Vec::new() };
    // Episode items carry data-num + data-ids (order varies).
    let want = episode.unwrap_or(1).to_string();
    let lower = list.to_ascii_lowercase();
    let mut ids: Option<String> = None;
    let mut pos = 0usize;
    while let Some(rel) = lower[pos..].find("data-num=") {
        let start = pos + rel;
        let mut seg_end = (start + 500).min(list.len());
        while seg_end > start && !list.is_char_boundary(seg_end) {
            seg_end -= 1;
        }
        let seg = &list[start..seg_end];
        if attr_of(seg, "data-num").as_deref() == Some(&want) {
            ids = attr_of(seg, "data-ids");
            if ids.is_some() { break; }
        }
        pos = start + 9;
        if pos >= list.len() { break; }
    }
    let Some(ids) = ids else { return Vec::new() };
    let Some(servers) = fetch_xhr(
        &format!("{origin}/ajax/server/list?servers={ids}"),
        page_url, internal).await else { return Vec::new() };
    let mut link_ids: Vec<String> = Vec::new();
    let slower = servers.to_ascii_lowercase();
    let mut pos = 0usize;
    while let Some(rel) = slower[pos..].find("data-link-id=") {
        let start = pos + rel;
        let mut seg_end = (start + 200).min(servers.len());
        while seg_end > start && !servers.is_char_boundary(seg_end) {
            seg_end -= 1;
        }
        if let Some(id) = attr_of(&servers[start..seg_end],
            "data-link-id") {
            if !link_ids.contains(&id) { link_ids.push(id); }
        }
        pos = start + 13;
        if pos >= servers.len() || link_ids.len() >= 8 { break; }
    }
    let mut out: Vec<String> = Vec::new();
    for id in link_ids {
        let Some(body) = fetch_xhr(
            &format!("{origin}/ajax/server?get={id}"),
            page_url, internal).await else { continue };
        // {"status":200,"result":{"url":"https://…/embed/…"}}
        if let Some(at) = body.find("\"url\"") {
            let rest = &body[at + 5..];
            if let Some(q) = rest.find('"') {
                let after = &rest[q + 1..];
                if let Some(end) = after.find('"') {
                    let url = html_unescape(&after[..end])
                        .replace("\\/", "/");
                    if url.starts_with("http") && !out.contains(&url) {
                        out.push(url);
                    }
                }
            }
        }
    }
    out
}

/// TMDB id recovery from any page shape (v1.8.108, his movie
/// servers all down: SFlix/HydraHD pages on his network carry
/// neither the Servers object nor mov_0.php in the probed
/// shape, so both read no-links while the id sat elsewhere in
/// the HTML). Quoted or numeric, data-attr or JSON key.
fn tmdb_id_in_page(html: &str) -> Option<String> {
    for key in ["tmdb_id", "tmdbId", "tmdb"] {
        if let Some(v) = json_string_value(html, key) {
            if v.len() >= 2 && v.chars().all(|c| c.is_ascii_digit()) {
                return Some(v);
            }
        }
        // Numeric JSON value: "tmdb_id": 671
        let needle = format!("\"{key}\":");
        if let Some(at) = html.find(&needle) {
            let rest = html[at + needle.len()..].trim_start();
            let digits: String = rest.chars()
                .take_while(|c| c.is_ascii_digit()).collect();
            if digits.len() >= 2 { return Some(digits); }
        }
    }
    // bare data-id is any post/server id: wrong-work risk
    for attr in ["data-tmdb-id", "data-tmdb"] {
        if let Some(at) = html.find(attr) {
            let seg = &html[at..(at + 80).min(html.len())];
            if let Some(v) = attr_of(seg, attr) {
                if v.len() >= 2 && v.chars().all(|c| c.is_ascii_digit()) {
                    return Some(v);
                }
            }
        }
    }
    None
}

fn vidrift_embed(tmdb: &str, season: Option<i64>,
    episode: Option<i64>) -> String {
    match episode {
        Some(ep) => format!(
            "https://embed.vidrift.net/embed/tv/{tmdb}/{}/{ep}",
            season.unwrap_or(1)),
        None => format!("https://embed.vidrift.net/embed/movie/{tmdb}"),
    }
}

/// HydraHD (foreign movies/TV, probed 2026-12-19): watch HTML
/// inlines $.get('/ajax/mov_0.php', {"i":imdb,"t":tmdb}); the
/// ajax answer carries data-link server buttons.
async fn hydra_embeds(html: &str, page_url: &str, internal: &str,
    season: Option<i64>, episode: Option<i64>) -> Vec<String>
{
    if !host_of(page_url).starts_with("hydrahd.") {
        return Vec::new();
    }
    let Some(at) = html.find("mov_0.php") else {
        // Page variant without the ajax call: the TMDB id alone
        // still constructs the proven Vidrift embed.
        return tmdb_id_in_page(html)
            .map(|t| vec![vidrift_embed(&t, season, episode)])
            .unwrap_or_default();
    };
    let mut seg_end = (at + 300).min(html.len());
    while seg_end > at && !html.is_char_boundary(seg_end) {
        seg_end -= 1;
    }
    let seg = &html[at..seg_end];
    let grab = |key: &str| -> Option<String> {
        for needle in [format!("\"{key}\":\""), format!("\"{key}\": \""),
            format!("'{key}':'"), format!("{key}:\"")] {
            if let Some(start) = seg.find(&needle) {
                let rest = &seg[start + needle.len()..];
                if let Some(v) = rest.split(['"', '\'']).next() {
                    if !v.is_empty() { return Some(v.to_string()); }
                }
            }
        }
        // Fallback: TMDB id anywhere in the page still constructs
        // the proven Vidrift embed (his PC: pages, no-links).
        if key == "t" {
            return tmdb_id_in_page(html)
                .or_else(|| json_string_value(html, "t"));
        }
        if key == "i" { return Some(String::new()); }
        None
    };
    let (Some(i), Some(t)) = (grab("i"), grab("t")) else {
        return Vec::new();
    };
    let origin = origin_of(page_url);
    let mut out: Vec<String> = Vec::new();
    // t is the TMDB id: the vidrift embed keyed by it carries a
    // direct HLS in its HTML (verified live 2026-12-19 for movie
    // and TV; manifest 200 only with the embed page as Referer,
    // which resolve_embed tags). HydraHD's own server buttons are
    // JS aggregators that extracted nothing on his network, so
    // the proven direct family goes first.
    if t.chars().all(|c| c.is_ascii_digit()) && !t.is_empty() {
        out.push(match episode {
            Some(ep) => format!(
                "https://embed.vidrift.net/embed/tv/{t}/{}/{ep}",
                season.unwrap_or(1)),
            None => format!(
                "https://embed.vidrift.net/embed/movie/{t}"),
        });
    }
    // Vidrift already queued first: do not make the extractor
    // race wait on the ajax server list (weak line: that wait
    // alone read as no-links). Ajax only when no TMDB id.
    if !out.is_empty() { return out; }
    let Some(body) = fetch_xhr(
        &format!("{origin}/ajax/mov_0.php?i={i}&t={t}"),
        page_url, internal).await else { return out };
    for s in extract_streams(&body, page_url, internal) {
        if !out.contains(&s.url) { out.push(s.url); }
    }
    // data-link buttons the miner may not classify as embeds.
    let lower = body.to_ascii_lowercase();
    let mut pos = 0usize;
    while let Some(rel) = lower[pos..].find("data-link=") {
        let start = pos + rel;
        let mut seg_end = (start + 300).min(body.len());
        while seg_end > start && !body.is_char_boundary(seg_end) {
            seg_end -= 1;
        }
        if let Some(url) = attr_of(&body[start..seg_end], "data-link") {
            let url = html_unescape(&url);
            if url.starts_with("http") && !url.ends_with("/ajax/update.html")
                && !out.contains(&url) {
                out.push(url);
            }
        }
        pos = start + 10;
        if pos >= body.len() || out.len() >= 12 { break; }
    }
    out
}


/// Miruro (foreign anime, probed live 2026-12-19): SSR watch HTML
/// carries tracks:[{track:"ssub"|"sub"|"dub",providers:[{servers:
/// [{headers:{Origin,Referer},streams:[{url:…m3u8}]}]}]}]. The CDN
/// 403s without those exact headers (his log: 32 candidates, six
/// expired-url attempts, no first frame) and answers 200 with them.
/// Clean rule: "ssub" is soft-subtitled raw video and "dub" is the
/// clean dub; plain "sub" is hardsubbed — dropped when a clean
/// track exists, otherwise kept but named hardsub so ranking puts
/// it in the dirty tier, never presented as clean.
fn miruro_streams(html: &str, internal: &str) -> Vec<ProviderStream> {
    let mut clean: Vec<ProviderStream> = Vec::new();
    let mut hard: Vec<ProviderStream> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut track = "ssub";
    let mut pos = 0usize;
    while pos < html.len() {
        let rest = &html[pos..];
        let next_track = rest.find("track:\"");
        let next_url = rest.find("streams:[{url:\"");
        match (next_track, next_url) {
            (Some(t), Some(u)) if t < u => {
                let seg = &rest[t + 7..(t + 20).min(rest.len())];
                track = if seg.starts_with("ssub") { "ssub" }
                    else if seg.starts_with("dub") { "dub" }
                    else if seg.starts_with("sub") { "sub" } else { track };
                pos += t + 7;
            }
            (_, Some(u)) => {
                let at = pos + u;
                // headers block sits just before streams:[ in the
                // same server object.
                let win_start = at.saturating_sub(400);
                let win = &html[win_start..at];
                let grab = |key: &str| -> Option<String> {
                    let needle = format!("{key}:\"");
                    let i = win.rfind(&needle)? + needle.len();
                    win[i..].split('"').next().map(|v| v.to_string())
                };
                let url_start = at + "streams:[{url:\"".len();
                let Some(end) = html[url_start..].find('"') else { break };
                let url = html[url_start..url_start + end].to_string();
                pos = url_start + end;
                // An API endpoint is not a stream, but an extensionless
                // URL is not proof of one either: Miruro was candidate 0
                // in both owner runs and no log shows its stream path, so
                // dropping every extensionless URL could delete the
                // provider that actually serves him. Keep it and let the
                // probe (mime + first bytes + first segment) judge.
                if !url.starts_with("http")
                    || looks_like_api_endpoint(&url)
                    || !seen.insert(url.clone()) {
                    continue;
                }
                let referer = grab("Referer")
                    .unwrap_or_else(|| "https://miruro.to/".to_string());
                let mut headers = std::collections::BTreeMap::new();
                if let Some(origin) = grab("Origin") {
                    headers.insert("Origin".to_string(), origin);
                }
                let is_hard = track == "sub";
                let st = ProviderStream {
                    provider: internal.to_string(),
                    name: if is_hard { "Hardsub".to_string() }
                        else { "Direct".to_string() },
                    quality: quality_of_url(&url),
                    url,
                    kind: "direct".to_string(),
                    referer: Some(referer),
                    headers: sanitize_stream_headers(&headers),
                    session_id: session_id_for_provider(internal),
                    audio_lang: if track == "dub" {
                        Some("en".to_string())
                    } else { None },
                };
                if is_hard { hard.push(st) } else { clean.push(st) }
            }
            _ => break,
        }
    }
    // One candidate per CDN host per audio kind: 32 near-duplicates
    // burned six attempts on one dead host family in his log.
    // Round-robin by audio kind (v1.8.99, his "generalize this
    // HLS dubbing to all anime"): the page carries ssub + dub
    // tracks together, but ssub servers listed first could fill
    // the 8-slot cap and cut the dub off entirely, so the dub
    // only appeared on titles with few sub servers.
    let pool = if clean.is_empty() { hard } else { clean };
    let mut by_audio: Vec<Vec<ProviderStream>> = Vec::new();
    for st in pool {
        let kind = st.audio_lang.clone().unwrap_or_default();
        match by_audio.iter_mut().find(|g| {
            g.first().map(|f| f.audio_lang.clone().unwrap_or_default())
                == Some(kind.clone())
        }) {
            Some(g) => g.push(st),
            None => by_audio.push(vec![st]),
        }
    }
    let mut out: Vec<ProviderStream> = Vec::new();
    let mut hosts = std::collections::HashSet::new();
    let mut round = 0usize;
    while out.len() < 8 {
        let mut progressed = false;
        for group in &by_audio {
            if let Some(st) = group.get(round) {
                progressed = true;
                let key = format!("{}|{}", host_of(&st.url),
                    st.audio_lang.as_deref().unwrap_or("orig"));
                if hosts.insert(key) { out.push(st.clone()); }
                if out.len() >= 8 { break; }
            }
        }
        if !progressed { break; }
        round += 1;
    }
    out
}

/// SFlix (foreign movies/TV, probed live 2026-12-19): the title
/// page inlines Servers = {"own":…,"embedru":…,"extra1":…} — most
/// embed URLs are not /embed-shaped, so the generic miner never
/// queued them and the hunt read no-links. Every server URL in
/// that object goes through the extractor chain.
fn sflix_embeds(html: &str, page_url: &str,
    season: Option<i64>, episode: Option<i64>) -> Vec<String> {
    if !host_of(page_url).starts_with("sflix") {
        return Vec::new();
    }
    // His PC read pages=1 streams=0 no-links while the check
    // environment extracted fine: page variants differ. Accept
    // any Servers spacing, and if the object is absent entirely,
    // recover the TMDB id from anywhere in the page and still
    // construct the proven Vidrift embed.
    let Some(at) = html.find("Servers = {")
        .or_else(|| html.find("Servers={"))
        .or_else(|| html.find("Servers ="))
        .or_else(|| html.find("\"tmdb_id\""))
        .or_else(|| html.find("tmdb_id"))
        .or_else(|| html.find("data-tmdb")) else {
        // No marker at all (page variant on his network): still
        // recover a TMDB id from anywhere and build Vidrift.
        return match tmdb_id_in_page(html) {
            Some(tmdb) if !tmdb.is_empty()
                && tmdb.chars().all(|c| c.is_ascii_digit()) =>
                vec![match episode {
                    Some(ep) => format!(
                        "https://embed.vidrift.net/embed/tv/{tmdb}/{}/{ep}",
                        season.unwrap_or(1)),
                    None => format!(
                        "https://embed.vidrift.net/embed/movie/{tmdb}"),
                }],
            _ => Vec::new(),
        };
    };
    // Char-boundary safe slice: a multibyte char at at+2500
    // panicked the Tauri command (v1.8.133 audit).
    let mut seg_end = (at + 2500).min(html.len());
    while seg_end > at && !html.is_char_boundary(seg_end) {
        seg_end -= 1;
    }
    let seg = &html[at..seg_end];
    let mut out: Vec<String> = Vec::new();
    // Servers.id is the TMDB id. The vidrift embed keyed by it is
    // the one family proven to carry direct HLS in HTML (live
    // 2026-12-19, movie + TV); construct it even if the
    // superembed slot rotates away, and queue it FIRST so the
    // extractor race is not flooded by JS aggregators on a weak
    // line (his log: SFlix pages=1 streams=0 at linksMs 8.7s —
    // the answer landed after the JS deadline and was dropped).
    let tmdb_found = json_string_value(seg, "id")
        .or_else(|| tmdb_id_in_page(html));
    if let Some(tmdb) = tmdb_found {
        if !tmdb.is_empty()
            && tmdb.chars().all(|c| c.is_ascii_digit()) {
            out.push(match episode {
                Some(ep) => format!(
                    "https://embed.vidrift.net/embed/tv/{tmdb}/{}/{ep}",
                    season.unwrap_or(1)),
                None => format!(
                    "https://embed.vidrift.net/embed/movie/{tmdb}"),
            });
        }
    }
    for key in ["superembed", "vidsrc", "extra3", "embedru",
                "extra1", "extra2", "extra4", "extra5",
                "own", "alphaOne"] {
        if let Some(url) = json_string_value(seg, key) {
            let url = html_unescape(&url);
            if url.starts_with("http") && !url.ends_with("/ajax/update.html")
                && !out.contains(&url) {
                out.push(url);
            }
        }
    }
    out
}

async fn generic_links(
    internal: &str,
    page_url: &str,
    watch_suffixes: &[&str],
    season: Option<i64>,
    episode: Option<i64>,
    alt_episode: Option<i64>,
) -> Result<Vec<ProviderStream>, String> {
    // Miruro (foreign anime, probed 2026-12-19): search lands on
    // /info/<hash>/<slug>; the player lives at
    // /watch/<hash>/<slug>?ep=N&audio=sub|dub with direct HLS in
    // SSR HTML. Transform instead of suffix-appending.
    if host_of(page_url).starts_with("miruro.")
        && page_url.contains("/info/") {
        let watch = page_url.replacen("/info/", "/watch/", 1);
        let ep = episode.unwrap_or(1);
        // Fetch sub AND dub and merge: returning on sub alone hid
        // the HLS dub track from the audio panel.
        // Sub and dub pages fetch in parallel (v1.8.125): serial
        // cost a whole page fetch before any candidate existed.
        let base = watch.split(['?', '#']).next().unwrap_or(&watch).to_string();
        let sub_url = format!("{base}?ep={ep}&audio=sub");
        let dub_url = format!("{base}?ep={ep}&audio=dub");
        let (sub_res, dub_res) = futures::join!(
            Box::pin(generic_links(internal, &sub_url, &[""], season, episode, alt_episode)),
            Box::pin(generic_links(internal, &dub_url, &[""], season, episode, alt_episode)));
        let mut merged: Vec<ProviderStream> = Vec::new();
        for res in [sub_res, dub_res] {
            if let Ok(streams) = res {
                for st in streams {
                    if !merged.iter().any(|m| m.url == st.url) {
                        merged.push(st);
                    }
                }
            }
        }
        if !merged.is_empty() { return Ok(merged); }
    }
    let mut last_err = "No player found on page".to_string();
    let mut tried: Vec<String> = Vec::new();
    for suffix in watch_suffixes {
        let url = if suffix.is_empty() || page_url.ends_with(suffix) {
            page_url.to_string()
        } else {
            format!("{}{}", page_url.trim_end_matches('/'), suffix)
        };
        if tried.contains(&url) {
            continue;
        }
        tried.push(url.clone());
        // The matched page itself names a different season than
        // the episode being hunted (v1.8.8): extracting from it
        // can only yield the wrong season's stream, however
        // clean the player looks. Fail this source honestly so
        // another provider's right-season page wins.
        if let (Some(want), Some(got)) = (season, explicit_season_number(&url)) {
            if want > 0 && got != want {
                last_err = format!("wrong season page (wanted S{want}, page is S{got})");
                continue;
            }
        }
        if let (Some(want), Some(got)) = (episode, explicit_episode_number(&url)) {
            if got != want && Some(got) != alt_episode {
                last_err = format!("wrong episode page (wanted E{want}, page is E{got})");
                continue;
            }
        }
        // Restricted-domain embeds decide by the embedding page's
        // Referer: the WebView sends tauri.localhost, so probe with
        // the same referer or the restriction page never shows up.
        match fetch_page_ctx(&url, Some("http://tauri.localhost/"), Some(internal)).await {
            Ok(html) => {
                if wrong_episode_page(&url, &html, season, episode, alt_episode) {
                    last_err = "wrong episode page (title evidence)"
                        .to_string();
                    continue;
                }
                let streams = if host_of(&url).starts_with("miruro.") {
                    let m = miruro_streams(&html, internal);
                    if m.is_empty() { extract_streams(&html, &url, internal) }
                    else { m }
                } else {
                    extract_streams(&html, &url, internal)
                };
                // Gate targets hidden in page text are followed even
                // when no iframe/stream was on the page itself.
                let gates = gate_targets(&html, &url);
                // AJAX-loaded servers (only the first is an iframe).
                let ajax_embeds = ajax_server_embeds(&html, &url, internal).await;
                // HiAnime: servers come from its episode API, never
                // from the watch page markup.
                let mut api_embeds = hianime_embeds(&url, episode, internal).await;
                api_embeds.extend(anikoto_embeds(&html, &url, episode, internal).await);
                api_embeds.extend(hydra_embeds(&html, &url, internal, season, episode).await);
                api_embeds.extend(sflix_embeds(&html, &url, season, episode));
                // Series index page: follow the wanted episode's
                // own page (AnimeGG/GogoAnime/Arabic season pages).
                // Only when the page itself yielded no player —
                // a watch page with servers is never second-guessed.
                let ep_pages = if streams.is_empty() && gates.is_empty()
                    && ajax_embeds.is_empty() && api_embeds.is_empty() {
                    let mut pages = episode.map(|ep| episode_anchor_targets(&html, &url, season, ep, alt_episode))
                        .unwrap_or_default();
                    // Akwam-style title pages: real watch pages are
                    // same-host /watch/ anchors, not a suffix.
                    if pages.is_empty() {
                        pages = watch_anchor_targets(&html, &url);
                    }
                    pages
                } else {
                    Vec::new()
                };
                if streams.is_empty() && gates.is_empty() && ajax_embeds.is_empty()
                    && api_embeds.is_empty() && ep_pages.is_empty() {
                    continue;
                }
                // Video only: every embed goes through the extractor
                // registry; only direct streams return. Extraction
                // races in PARALLEL and returns on the FIRST direct
                // stream (short grace for near-simultaneous
                // qualities): join_all used to gate the answer on
                // the slowest of up to 16 extractors — a dead server
                // burning its full timeout — even when a playable
                // stream was already in hand in 300ms, and even
                // when the page itself carried a direct stream.
                // Other providers / the background hunt enrich the
                // server list behind playback.
                let mut out: Vec<ProviderStream> = Vec::new();
                let mut seen = std::collections::HashSet::new();
                for s in &streams {
                    if s.kind == "direct" && seen.insert(s.url.clone()) {
                        let mut s = s.clone();
                        // A stream that names its own referer (Miruro
                        // SSR headers) keeps it: overwriting with the
                        // page URL is what 403'd every candidate.
                        if s.referer.is_none() {
                            s.referer = Some(url.clone());
                        }
                        out.push(s);
                    }
                }
                let mut targets: Vec<String> = Vec::new();
                for s in streams.iter().filter(|s| s.kind == "embed") {
                    if !targets.contains(&s.url) {
                        targets.push(s.url.clone());
                    }
                }
                for t in gates.iter().chain(ajax_embeds.iter()).chain(api_embeds.iter()) {
                    if !targets.contains(t) {
                        targets.push(t.clone());
                    }
                }
                // Episode pages go through the same extractor chain:
                // their iframes/embeds resolve one level deeper.
                for t in &ep_pages {
                    if !targets.contains(t) {
                        targets.push(t.clone());
                    }
                }
                // Proven direct-HLS families first; a 16-way
                // parallel flood on his weak line starved the one
                // extractor that would have answered.
                targets.sort_by_key(|t| {
                    if t.contains("vidrift.") { 0 }
                    else if t.contains("vidsrc.") { 1 }
                    else if t.contains("cinezo.") { 2 }
                    else { 3 }
                });
                // v1.8.133: cap the extractor flood at 6 (sorted
                // proven-first above); 12 parallel aggregator
                // fetches starved Vidrift on his weak line.
                targets.truncate(6);
                let internal_owned = internal.to_string();
                let page_owned = url.clone();
                use futures::stream::{FuturesUnordered, StreamExt};
                let mut dub_pending = targets.iter()
                    .filter(|t| dub_kind_of_embed(t).is_some()).count();
                let mut pending: FuturesUnordered<_> = targets.into_iter().map(|target| {
                    let internal = internal_owned.clone();
                    let page = page_owned.clone();
                    let is_dub = dub_kind_of_embed(&target).is_some();
                    async move {
                        (is_dub, load_extractor(&target, &internal, Some(&page)).await)
                    }
                }).collect();
                // Direct stream already on the page: only a brief
                // grace for extractor extras. Otherwise wait for
                // the first extracted stream, then the same grace.
                let mut grace_until: Option<std::time::Instant> = if out.is_empty() {
                    None
                } else {
                    let g = grace_ms_for(best_cleanliness(&out), dub_pending > 0);
                    Some(std::time::Instant::now() + Duration::from_millis(g))
                };
                while !pending.is_empty() {
                    let wait = match grace_until {
                        Some(t) => t.saturating_duration_since(std::time::Instant::now()),
                        None => Duration::from_secs(6),
                    };
                    if wait.is_zero() {
                        break;
                    }
                    match tokio::time::timeout(wait, pending.next()).await {
                        Ok(Some((was_dub, found))) => {
                            if was_dub && dub_pending > 0 { dub_pending -= 1; }
                            if !found.is_empty() && grace_until.is_none() {
                                // A dub server still extracting earns
                                // a short grace only (v1.8.125): the
                                // old 2.5s held a ready clean stream
                                // hostage and broke the 3s ceiling on
                                // its own. Dub still surfaces via the
                                // audio-panel hunt and late candidates.
                                let grace = grace_ms_for(
                                    best_cleanliness(&found), dub_pending > 0);
                                grace_until = Some(std::time::Instant::now()
                                    + Duration::from_millis(grace));
                            }
                            for d in found {
                                if seen.insert(d.url.clone()) {
                                    out.push(d);
                                }
                            }
                            if out.len() >= 24 {
                                break;
                            }
                        }
                        _ => break,
                    }
                }
                if out.is_empty() {
                    continue;
                }
                out.truncate(24);
                return Ok(out.into_iter().filter(|st| !excluded_stream(st)).collect());
            }
            Err(e) => last_err = e,
        }
    }
    Err(last_err)
}

/// Recover a site domain from repository icon metadata: favicon-service
/// parameters carry the exact domain; a site-hosted icon reveals its
/// host. Generic CDNs/thumbnail hosts return None.
fn domain_from_icon(icon: &str) -> Option<String> {
    let icon = icon.trim();
    if icon.is_empty() { return None; }
    if let Some(i) = icon.find("domain=") {
        let d = icon[i + 7..].split(['&', '/', '?']).next().unwrap_or("");
        if d.contains('.') { return Some(d.trim_start_matches("www.").to_lowercase()); }
    }
    if icon.contains("faviconV2") {
        if let Some(i) = icon.find("url=") {
            let raw = pct_decode(icon[i + 4..].split('&').next().unwrap_or(""));
            let h = host_of(&raw);
            if h.contains('.') { return Some(h); }
        }
    }
    if let Some(i) = icon.find("a.favicon.im/") {
        let d = icon[i + 13..].split(['/', '?']).next().unwrap_or("");
        if d.contains('.') { return Some(d.trim_start_matches("www.").to_lowercase()); }
    }
    let host = host_of(icon);
    const GENERIC_ICON_HOSTS: &[&str] = &[
        "raw.githubusercontent.com", "github.com", "github.io", "gstatic.com",
        "googleusercontent.com", "imgur.com", "wikimedia.org", "jsdelivr.net",
        "licdn.com", "wccftech.com", "utdstc.com", "pngtree.com", "pngall.com",
        "medium.com", "catbox.moe", "wp.com", "aptoide.com", "podchaser.com",
        "teamtailor-cdn.com", "wallpapers.com", "google.com", "drive.google.com",
    ];
    if host.contains('.') && !GENERIC_ICON_HOSTS.iter().any(|g| host == *g || host.ends_with(&format!(".{g}"))) {
        // Strip obvious asset subdomains to reach the site itself.
        let site = host
            .trim_start_matches("images.").trim_start_matches("image.")
            .trim_start_matches("cdn.").trim_start_matches("media.")
            .trim_start_matches("static.").trim_start_matches("amd.")
            .to_string();
        return Some(site);
    }
    None
}

fn html_attr_value(html: &str, name: &str) -> Option<String> {
    for quote in ['"', '\''] {
        let needle = format!("{name}={quote}");
        if let Some(i) = html.find(&needle) {
            let after = &html[i + needle.len()..];
            if let Some(j) = after.find(quote) {
                return Some(html_unescape(&after[..j]));
            }
        }
    }
    None
}

/// Search a curated provider across its base + mirror domains.
async fn spec_search(spec: &ProviderSpec, query: &str) -> Result<Vec<ProviderResult>, String> {
    let mut last_err = "No search page responded".to_string();
    for base in std::iter::once(spec.base).chain(spec.mirrors.iter().copied()) {
        match generic_search(spec.internal, base, spec.search, query).await {
            Ok(r) if !r.is_empty() => return Ok(r),
            Ok(_) => last_err = "No results on search page".to_string(),
            Err(e) => last_err = e,
        }
    }
    Err(last_err)
}

fn spec_of(internal: &str) -> Option<&'static ProviderSpec> {
    PROVIDERS.iter().find(|p| p.internal.eq_ignore_ascii_case(internal))
}

#[tauri::command]
async fn provider_search(provider: String, query: String) -> Result<Vec<ProviderResult>, String> {
    let spec = spec_of(&provider).ok_or("Provider not available on desktop yet")?;
    spec_search(spec, &query).await
}

#[tauri::command]
async fn provider_links(
    provider: String,
    url: String,
    season: Option<i64>,
    episode: Option<i64>,
    alt_episode: Option<i64>,
) -> Result<Vec<ProviderStream>, String> {
    if excluded_source_name(&provider) || excluded_source_url(&url) {
        return Err("Source excluded".to_string());
    }
    let spec = spec_of(&provider).ok_or("Provider not available on desktop yet")?;
    generic_links(spec.internal, &url, spec.watch, season, episode, alt_episode).await
}

/// Best-effort search for any repository extension whose icon reveals
/// its site domain. Not a curated provider: generic patterns only.
#[tauri::command]
async fn provider_search_ext(
    internal: String,
    icon_url: Option<String>,
    domain: Option<String>,
    query: String,
) -> Result<Vec<ProviderResult>, String> {
    if excluded_source_name(&internal)
        || domain.as_deref().map(excluded_source_url).unwrap_or(false)
        || icon_url.as_deref().map(excluded_source_url).unwrap_or(false) {
        return Err("Source excluded".to_string());
    }
    if let Some(spec) = spec_of(&internal) {
        return spec_search(spec, &query).await;
    }
    // Frontend derives the domain (icon / description URL / name guess);
    // fall back to icon derivation for older callers.
    let domain = domain
        .map(|d| d.trim().trim_start_matches("www.").to_lowercase())
        .filter(|d| d.contains('.')
            && d.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-'))
        .or_else(|| icon_url.as_deref().and_then(domain_from_icon))
        .ok_or("No site domain known for this extension")?;
    let base = format!("https://{domain}");
    generic_search(&internal, &base, GENERIC_SEARCH, &query).await
}

#[tauri::command]
async fn provider_links_ext(
    internal: String,
    url: String,
    season: Option<i64>,
    episode: Option<i64>,
    alt_episode: Option<i64>,
) -> Result<Vec<ProviderStream>, String> {
    if excluded_source_name(&internal) || excluded_source_url(&url) {
        return Err("Source excluded".to_string());
    }
    if let Some(spec) = spec_of(&internal) {
        return generic_links(spec.internal, &url, spec.watch, season, episode, alt_episode).await;
    }
    generic_links(&internal, &url, GENERIC_WATCH, season, episode, alt_episode).await
}

// ---------- CloudStream repository import (MegaRepo etc.) ----------
// repo.json: {name, description, manifestVersion, pluginLists:[url...]}
// each plugin list: [{name, internalName, version, url, description,
// language, tvTypes, iconUrl, fileSize, status, authors, apiVersion}]
// Android .cs3 plugins cannot execute in Tauri; the frontend shows
// them honestly and lights up ones with a native implementation.

#[tauri::command]
async fn fetch_repository(url: String) -> Result<Value, String> {
    let mut url = url.trim().to_string();
    if let Some(rest) = url.strip_prefix("cloudstreamrepo://") {
        url = format!("https://{rest}");
    }
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Repository URL must start with https:// or cloudstreamrepo://".to_string());
    }
    let repo = fetch_json(&url).await?;
    let lists = repo
        .get("pluginLists")
        .and_then(|x| x.as_array())
        .cloned()
        .unwrap_or_default();
    if lists.is_empty() {
        return Err("Not a repository: no pluginLists found".to_string());
    }
    let mut plugins: Vec<Value> = Vec::new();
    for l in lists.iter().take(64) {
        if let Some(u) = l.as_str() {
            if !is_public_http_url(u) { continue; }
            if let Ok(data) = fetch_json(u).await {
                if let Some(arr) = data.as_array() {
                    plugins.extend(arr.iter().cloned());
                }
            }
        }
    }
    Ok(serde_json::json!({
        "name": s(&repo, "name").unwrap_or_else(|| "Repository".to_string()),
        "description": s(&repo, "description"),
        "url": url,
        "plugins": plugins,
    }))
}

/// Static plugin-site recovery: a .cs3 is a zip of Android DEX, and the
/// site a plugin talks to is a string literal inside it. Handing the
/// archive's bytes to the frontend lets desktop learn where a repository
/// entry really points without executing one instruction of it. Public
/// URLs only, .cs3/.zip only, capped; nothing is written to disk — the
/// frontend keeps the recovered host and discards the bytes.
/// Fetch a release page as text for the Downloads section's 4K listings.
///
/// Public http(s) only, through the same page client and the same
/// Cloudflare-challenge fallback every provider page already uses. The
/// frontend parses the markup, so nothing here interprets it: this is a
/// fetch, not a source adapter, and it can reach no host the provider
/// engine could not already reach.
#[tauri::command]
async fn page_text(url: String, referer: Option<String>) -> Result<String, String> {
    let url = url.trim().to_string();
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Refused non-public URL".to_string());
    }
    fetch_page_ctx(&url, referer.as_deref(), None).await
}

#[tauri::command]
async fn fetch_plugin_bytes(url: String) -> Result<String, String> {
    use base64::Engine;
    let url = url.trim().to_string();
    if !is_public_http_url(&url) {
        return Err("Refused non-public URL".to_string());
    }
    let lower = url.to_lowercase();
    if !lower.ends_with(".cs3") && !lower.ends_with(".zip") {
        return Err("Not a plugin archive".to_string());
    }
    const MAX_PLUGIN_BYTES: usize = 8 * 1024 * 1024;
    let resp = provider_client()?
        .get(url.as_str())
        .send()
        .await
        .map_err(|_| "Could not connect to the internet".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Server responded with {}", resp.status().as_u16()));
    }
    if resp.content_length().map(|n| n as usize > MAX_PLUGIN_BYTES).unwrap_or(false) {
        return Err("Plugin file too large".to_string());
    }
    let mut resp = resp;
    let mut body: Vec<u8> = Vec::new();
    while let Some(chunk) = resp.chunk().await
        .map_err(|_| "Could not connect to the internet".to_string())? {
        if body.len() + chunk.len() > MAX_PLUGIN_BYTES {
            return Err("Plugin file too large".to_string());
        }
        body.extend_from_slice(&chunk);
    }
    if body.len() < 22 || body.get(0) != Some(&b'P') || body.get(1) != Some(&b'K') {
        return Err("Not a plugin archive".to_string());
    }
    Ok(base64::engine::general_purpose::STANDARD.encode(&body))
}

/// The curated provider table exactly as the engine runs it: kind, base,
/// mirrors, search templates, watch suffixes. main.js reads this instead
/// of keeping a second copy that drifts (it had drifted on `verified`
/// for four sources). `verified` is passed through for diagnostics; the
/// UI's ranking flag is decided by measurement, not by this table.
#[tauri::command]
fn provider_specs() -> Value {
    let rows: Vec<Value> = PROVIDERS
        .iter()
        .map(|p| {
            serde_json::json!({
                "internal": p.internal,
                "name": p.name,
                "language": p.language,
                "kind": match p.kind {
                    ProviderKind::Generic => "generic",
                    ProviderKind::Api => "api",
                },
                "base": p.base,
                "mirrors": p.mirrors,
                "search": p.search,
                "watch": p.watch,
                "verified": p.verified,
            })
        })
        .collect();
    serde_json::json!({ "providers": rows })
}

/// MegaProvider (native desktop implementation): the mobile plugin adds
/// every repository listed in the CloudStream repos database each time
/// the app opens. We do the same: return that live list (strings or
/// {url, verified} objects) for the frontend to import one by one via
/// fetch_repository, deduping against already-added repositories.
#[tauri::command]
async fn fetch_mega_repositories() -> Result<Vec<String>, String> {
    let data = fetch_json(
        "https://raw.githubusercontent.com/recloudstream/cs-repos/master/repos-db.json",
    )
    .await?;
    let arr = data
        .as_array()
        .ok_or_else(|| "Repository database is not a list".to_string())?;
    let mut out: Vec<String> = Vec::new();
    for item in arr {
        let url = match item {
            Value::String(u) => Some(u.clone()),
            Value::Object(_) => s(item, "url"),
            _ => None,
        };
        if let Some(u) = url {
            let u = u.trim().to_string();
            if (u.starts_with("https://") || u.starts_with("http://")) && !out.contains(&u) {
                out.push(u);
            }
        }
    }
    if out.is_empty() {
        return Err("Repository database returned no repositories".to_string());
    }
    Ok(out)
}

/// A cast credit worth resolving against Wikipedia: a full name.
/// Mononyms ("Edward", the Egyptian actor in Bittersweet) resolve
/// to the exact-title encyclopedia page — a medieval king — so
/// they keep the initials fallback instead of a wrong photo.
fn cast_lookup_eligible(name: &str) -> bool {
    name.split_whitespace()
        .filter(|t| t.chars().filter(|c| c.is_alphanumeric()).count() >= 2)
        .count() >= 2
}

/// Real cast photos from Wikipedia (exact-name match only; missing or
/// ambiguous names are omitted so the UI keeps its initials fallback).
#[tauri::command]
async fn cast_photos(names: Vec<String>) -> HashMap<String, String> {
    let mut out: HashMap<String, String> = HashMap::new();
    let mut todo: Vec<String> = Vec::new();
    {
        let cache = CAST_PHOTO_CACHE.lock().unwrap_or_else(|e| e.into_inner());
        for name in names.iter().take(24) {
            let key = name.trim().to_string();
            if !cast_lookup_eligible(&key)
                || out.contains_key(&key) || todo.contains(&key) {
                continue;
            }
            match cache.as_ref().and_then(|c| c.get(&key)) {
                Some(Some(url)) => { out.insert(key, url.clone()); }
                Some(None) => {}
                None => todo.push(key),
            }
        }
    }
    let mut jobs = Vec::new();
    for name in todo {
        jobs.push(async move {
        let title = url_encode(&name).replace('+', "_");
        let url = format!("https://en.wikipedia.org/api/rest_v1/page/summary/{title}");
        let photo = match fetch_json(&url).await {
            Ok(v) => {
                let is_standard = s(&v, "type").as_deref() == Some("standard");
                let title_matches = s(&v, "title")
                    .map(|t| t.trim().eq_ignore_ascii_case(name.trim()))
                    .unwrap_or(false);
                let desc = s(&v, "description").unwrap_or_default()
                    .to_lowercase();
                let is_actor = ["actor", "actress", "voice", "performer",
                    "comedian", "singer"].iter().any(|k| desc.contains(k));
                if is_standard && title_matches && is_actor {
                    v.get("thumbnail")
                        .and_then(|t| s(t, "source"))
                        .filter(|u| u.starts_with("https://"))
                } else {
                    None
                }
            }
            Err(_) => None,
        };
        (name, photo)
        });
    }
    for (name, photo) in futures::future::join_all(jobs).await {
        if let Some(u) = &photo {
            out.insert(name.clone(), u.clone());
        }
        let mut cache = CAST_PHOTO_CACHE.lock().unwrap_or_else(|e| e.into_inner());
        cache.get_or_insert_with(HashMap::new).insert(name, photo);
    }
    out
}

// ---------- Google sign-in (OAuth 2.0 loopback + PKCE) ----------
// Desktop flow per RFC 8252: system browser, http://127.0.0.1:{port}
// redirect captured by a one-shot local TCP listener, PKCE S256.
// The OAuth client belongs to the user (created in Google Cloud Console,
// "Desktop app" type); nothing is hardcoded here.

#[derive(Debug, Clone, Serialize)]
pub struct GoogleSession {
    pub subject: Option<String>,
    pub name: Option<String>,
    pub email: Option<String>,
    pub picture: Option<String>,
    /// True when the refresh token is in the OS credential store.
    /// Tokens themselves never cross to the frontend (v1.4.5): the
    /// access token is used once for userinfo and dropped, the
    /// refresh token lives in the Windows Credential Manager.
    pub token_stored: bool,
    pub expires_in: i64,
}

// ---------- Google refresh token: OS credential store ----------
// Windows Credential Manager via the keyring crate. The frontend
// profile in localStorage carries no token at all any more.
const GOOGLE_CRED_SERVICE: &str = "com.mivo.desktop.google";
const GOOGLE_CRED_USER: &str = "refresh-token";

#[cfg(windows)]
fn google_cred_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(GOOGLE_CRED_SERVICE, GOOGLE_CRED_USER)
        .map_err(|e| format!("Credential store unavailable: {e}"))
}
#[cfg(windows)]
fn store_google_refresh(token: &str) -> Result<(), String> {
    google_cred_entry()?.set_password(token)
        .map_err(|e| format!("Could not store the Google session: {e}"))
}
#[cfg(windows)]
fn load_google_refresh() -> Result<Option<String>, String> {
    match google_cred_entry()?.get_password() {
        Ok(t) if !t.trim().is_empty() => Ok(Some(t)),
        Ok(_) => Ok(None),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("Could not read the Google session: {e}")),
    }
}
#[cfg(windows)]
fn delete_google_refresh() -> Result<(), String> {
    match google_cred_entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Could not delete the Google session: {e}")),
    }
}
#[cfg(not(windows))]
fn store_google_refresh(_token: &str) -> Result<(), String> {
    Err("OS credential store is only available on Windows".to_string())
}
#[cfg(not(windows))]
fn load_google_refresh() -> Result<Option<String>, String> { Ok(None) }
#[cfg(not(windows))]
fn delete_google_refresh() -> Result<(), String> { Ok(()) }

/// Migration path for pre-1.4.5 installs: the frontend hands over
/// the legacy localStorage refresh token once, Rust stores it in
/// the Credential Manager, and the frontend scrubs localStorage.
#[tauri::command]
fn google_token_store(refresh_token: String) -> Result<(), String> {
    let token = refresh_token.trim();
    if token.is_empty() { return Err("Empty refresh token".to_string()); }
    store_google_refresh(token)
}

#[tauri::command]
fn google_token_delete() -> Result<(), String> {
    delete_google_refresh()
}

// ---------- Subtitle (Wyzie) key: OS credential store ----------
// The subtitle key is a personal API key, so it lives where the Google
// refresh token lives (v1.8.183) instead of in plain settings in
// localStorage. Same shape as the Google block above: the key is written,
// read and deleted through the Credential Manager, and it never appears in
// the settings object on disk.
const SUBTITLE_CRED_SERVICE: &str = "com.mivo.desktop.subtitles";
const SUBTITLE_CRED_USER: &str = "wyzie-key";

#[cfg(windows)]
fn subtitle_cred_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SUBTITLE_CRED_SERVICE, SUBTITLE_CRED_USER)
        .map_err(|e| format!("Credential store unavailable: {e}"))
}
#[cfg(windows)]
fn store_subtitle_key(key: &str) -> Result<(), String> {
    subtitle_cred_entry()?.set_password(key)
        .map_err(|e| format!("Could not store the subtitle key: {e}"))
}
#[cfg(windows)]
fn load_subtitle_key() -> Result<Option<String>, String> {
    match subtitle_cred_entry()?.get_password() {
        Ok(k) if !k.trim().is_empty() => Ok(Some(k)),
        Ok(_) => Ok(None),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("Could not read the subtitle key: {e}")),
    }
}
#[cfg(windows)]
fn delete_subtitle_key() -> Result<(), String> {
    match subtitle_cred_entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Could not delete the subtitle key: {e}")),
    }
}
#[cfg(not(windows))]
fn store_subtitle_key(_key: &str) -> Result<(), String> {
    Err("OS credential store is only available on Windows".to_string())
}
#[cfg(not(windows))]
fn load_subtitle_key() -> Result<Option<String>, String> { Ok(None) }
#[cfg(not(windows))]
fn delete_subtitle_key() -> Result<(), String> { Ok(()) }

#[tauri::command]
fn subtitle_key_store(key: String) -> Result<(), String> {
    let k = key.trim();
    if k.is_empty() { return Err("Empty subtitle key".to_string()); }
    store_subtitle_key(k)
}

#[tauri::command]
fn subtitle_key_load() -> Result<Option<String>, String> {
    load_subtitle_key()
}

#[tauri::command]
fn subtitle_key_delete() -> Result<(), String> {
    delete_subtitle_key()
}

fn b64url(bytes: &[u8]) -> String {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
    URL_SAFE_NO_PAD.encode(bytes)
}

fn random_token() -> String {
    use rand::RngCore;
    let mut buf = [0u8; 48];
    rand::thread_rng().fill_bytes(&mut buf);
    b64url(&buf)
}

fn open_in_browser(url: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = std::process::Command::new("rundll32");
        c.args(["url.dll,FileProtocolHandler", url]);
        c
    };
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = std::process::Command::new("open");
        c.arg(url);
        c
    };
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let mut cmd = {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(url);
        c
    };
    cmd.spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not open the browser: {e}"))
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    // Only the destinations the UI actually links to (IMDb/MAL
    // pages, Google console, GitHub) may leave the app; arbitrary
    // https URLs from page data must not open the system browser.
    let host = url.strip_prefix("https://")
        .and_then(|r| r.split(['/', '?', '#']).next())
        .unwrap_or("")
        .to_ascii_lowercase();
    let allowed = ["imdb.com", "myanimelist.net",
        "console.cloud.google.com", "github.com"]
        .iter().any(|d| host == *d || host.ends_with(&format!(".{d}")));
    if !allowed {
        return Err("Only IMDb, MyAnimeList, Google and GitHub links can be opened".to_string());
    }
    open_in_browser(&url)
}

/// Wait (blocking, run via spawn_blocking) for Google's redirect on the
/// loopback listener and return the authorization code.
fn wait_for_code(listener: std::net::TcpListener, want_state: &str) -> Result<String, String> {
    use std::io::{Read, Write};
    listener
        .set_nonblocking(true)
        .map_err(|e| e.to_string())?;
    let deadline = std::time::Instant::now() + Duration::from_secs(300);
    loop {
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
                let mut buf = [0u8; 8192];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                let target = req
                    .lines()
                    .next()
                    .and_then(|l| l.split_whitespace().nth(1))
                    .unwrap_or("")
                    .to_string();
                let param = |key: &str| -> Option<String> {
                    target
                        .split(['?', '&'])
                        .find_map(|kv| kv.strip_prefix(&format!("{key}=")))
                        .map(|v| {
                            percent_decode(v.split('#').next().unwrap_or(v))
                        })
                };
                let (code, state, error) = (param("code"), param("state"), param("error"));
                let ok = code.is_some() && state.as_deref() == Some(want_state);
                let body = if ok {
                    "<h1>Signed in to Mivo</h1><p>You can close this tab and return to the app.</p>"
                } else {
                    "<h1>Sign-in failed</h1><p>Return to Mivo and try again.</p>"
                };
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(resp.as_bytes());
                if let Some(e) = error {
                    return Err(format!("Google sign-in was cancelled or denied ({e})"));
                }
                if state.as_deref() != Some(want_state) {
                    return Err("Sign-in state mismatch; please try again".to_string());
                }
                return code.ok_or_else(|| "Google did not return a code".to_string());
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                if std::time::Instant::now() > deadline {
                    return Err("Sign-in timed out; please try again".to_string());
                }
                std::thread::sleep(Duration::from_millis(200));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
}

fn percent_decode(v: &str) -> String {
    let bytes = v.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
            if let Ok(b) = u8::from_str_radix(hex, 16) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(if bytes[i] == b'+' { b' ' } else { bytes[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

async fn google_token(
    params: &[(&str, &str)],
) -> Result<Value, String> {
    let resp = client()?
        .post("https://oauth2.googleapis.com/token")
        .form(params)
        .send()
        .await
        .map_err(|_| "Could not connect to Google".to_string())?;
    let status = resp.status();
    let v: Value = resp
        .json()
        .await
        .map_err(|_| "Google returned invalid data".to_string())?;
    if !status.is_success() {
        let msg = s(&v, "error_description")
            .or_else(|| s(&v, "error"))
            .unwrap_or_else(|| format!("Google responded with {}", status.as_u16()));
        return Err(msg);
    }
    Ok(v)
}

async fn google_session(token: &Value, keep_refresh: Option<String>) -> Result<GoogleSession, String> {
    let access = s(token, "access_token")
        .ok_or_else(|| "Google did not return an access token".to_string())?;
    let info: Value = client()?
        .get("https://openidconnect.googleapis.com/v1/userinfo")
        .bearer_auth(&access)
        .send()
        .await
        .map_err(|_| "Could not connect to Google".to_string())?
        .json()
        .await
        .map_err(|_| "Google returned invalid profile data".to_string())?;
    // A profile without subject+email cannot own a library
    // namespace; refuse before any token is stored.
    if s(&info, "sub").is_none() || s(&info, "email").is_none() {
        return Err("Google returned an incomplete profile".to_string());
    }
    // Persist the (possibly rotated) refresh token in the OS
    // credential store; it is never returned to the frontend.
    let refresh = s(token, "refresh_token").or(keep_refresh);
    let token_stored = match &refresh {
        Some(t) => store_google_refresh(t).is_ok(),
        None => load_google_refresh().ok().flatten().is_some(),
    };
    if !token_stored {
        return Err("Could not store the Google session in the                     Windows Credential Manager".to_string());
    }
    Ok(GoogleSession {
        subject: s(&info, "sub"),
        name: s(&info, "name"),
        email: s(&info, "email"),
        picture: s(&info, "picture"),
        token_stored,
        expires_in: token
            .get("expires_in")
            .and_then(|x| x.as_i64())
            .unwrap_or(3600),
    })
}

#[tauri::command]
async fn google_sign_in(
    client_id: String,
    client_secret: Option<String>,
) -> Result<GoogleSession, String> {
    use sha2::{Digest, Sha256};
    let client_id = client_id.trim().to_string();
    if client_id.is_empty() {
        return Err("Add your Google Client ID first".to_string());
    }
    let verifier = random_token();
    let challenge = b64url(&Sha256::digest(verifier.as_bytes()));
    let state = random_token();
    let listener = std::net::TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Could not start the local sign-in listener: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect = format!("http://127.0.0.1:{port}/callback");
    let auth_url = format!(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&state={}&access_type=offline&prompt=consent",
        url_encode(&client_id),
        url_encode(&redirect),
        url_encode("openid email profile https://www.googleapis.com/auth/drive.appdata"),
        url_encode(&challenge),
        url_encode(&state),
    );
    open_in_browser(&auth_url)?;
    let want_state = state.clone();
    let code = tauri::async_runtime::spawn_blocking(move || wait_for_code(listener, &want_state))
        .await
        .map_err(|e| e.to_string())??;
    let secret = client_secret.unwrap_or_default();
    let mut params: Vec<(&str, &str)> = vec![
        ("code", &code),
        ("client_id", &client_id),
        ("redirect_uri", &redirect),
        ("grant_type", "authorization_code"),
        ("code_verifier", &verifier),
    ];
    if !secret.trim().is_empty() {
        params.push(("client_secret", secret.trim()));
    }
    let token = google_token(&params).await?;
    google_session(&token, None).await
}

#[tauri::command]
async fn google_refresh(
    client_id: String,
    client_secret: Option<String>,
    refresh_token: Option<String>,
) -> Result<GoogleSession, String> {
    let client_id = client_id.trim().to_string();
    // The refresh token comes from the Credential Manager; the
    // optional parameter only exists for the one-time migration of
    // a legacy localStorage token that has not been stored yet.
    let refresh_token = match refresh_token.map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty()) {
        Some(t) => t,
        None => load_google_refresh()?
            .ok_or_else(|| "No stored Google session".to_string())?,
    };
    if client_id.is_empty() {
        return Err("Missing Google client".to_string());
    }
    let secret = client_secret.unwrap_or_default();
    let mut params: Vec<(&str, &str)> = vec![
        ("client_id", &client_id),
        ("refresh_token", refresh_token.trim()),
        ("grant_type", "refresh_token"),
    ];
    if !secret.trim().is_empty() {
        params.push(("client_secret", secret.trim()));
    }
    let token = google_token(&params).await?;
    google_session(&token, Some(refresh_token.clone())).await
}



// ---------- Google Drive appData sync (v1.8.0) ----------
// His playlists/history/progress live in ONE hidden file in the
// Drive appDataFolder (drive.appdata scope: the app can only see
// its own file, never the rest of his Drive). Tokens stay in Rust.
const DRIVE_FILE: &str = "mivo-library.json";

async fn google_access_token(client_id: &str, client_secret: Option<String>) -> Result<String, String> {
    let refresh = load_google_refresh()?
        .ok_or_else(|| "No stored Google session".to_string())?;
    let secret = client_secret.unwrap_or_default();
    let mut params: Vec<(&str, &str)> = vec![
        ("client_id", client_id), ("refresh_token", refresh.trim()),
        ("grant_type", "refresh_token")];
    if !secret.trim().is_empty() { params.push(("client_secret", secret.trim())); }
    let token = google_token(&params).await?;
    if let Some(rotated) = s(&token, "refresh_token") { let _ = store_google_refresh(&rotated); }
    s(&token, "access_token").ok_or_else(|| "Google did not return an access token".to_string())
}

fn drive_error(status: reqwest::StatusCode, body: &str) -> String {
    let v: Value = serde_json::from_str(body).unwrap_or(Value::Null);
    let msg = v.pointer("/error/message").and_then(|x| x.as_str()).unwrap_or("");
    let low = msg.to_ascii_lowercase();
    if status.as_u16() == 403 && (low.contains("insufficient") || low.contains("scope")) {
        return "drive-consent-needed".to_string();
    }
    if status.as_u16() == 403 && low.contains("has not been used") {
        return "drive-api-disabled".to_string();
    }
    format!("Google Drive error {}: {}", status.as_u16(), if msg.is_empty() { "request failed" } else { msg })
}

#[derive(Debug, Clone)]
struct DriveFile { id: String, revision: String }
fn drive_revision(file: &Value) -> String {
    // Compare-and-swap token: any of these changing means another
    // device wrote between our pull and our save.
    ["id", "headRevisionId", "version", "modifiedTime", "md5Checksum"]
        .iter()
        .map(|k| file.get(*k)
            .map(|v| v.as_str().map(|x| x.to_string())
                .unwrap_or_else(|| v.to_string()))
            .unwrap_or_default())
        .collect::<Vec<_>>().join("|")
}
async fn drive_find(access: &str) -> Result<Option<DriveFile>, String> {
    let q = url_encode(&format!("name='{DRIVE_FILE}'"));
    let url = format!("https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q={q}&fields=files(id,modifiedTime,size,version,headRevisionId,md5Checksum)&pageSize=100&orderBy=modifiedTime%20desc");
    let resp = client()?.get(&url).bearer_auth(access).timeout(Duration::from_secs(30)).send().await
        .map_err(|_| "Could not connect to Google Drive".to_string())?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() { return Err(drive_error(status, &body)); }
    let v: Value = serde_json::from_str(&body).map_err(|_| "Google Drive returned invalid data".to_string())?;
    // Duplicate appData files (created by a race): the newest
    // modifiedTime wins deterministically, never list order.
    let files = v.get("files").and_then(|f| f.as_array());
    Ok(files.and_then(|list| list.iter()
        .filter(|f| s(f, "id").is_some())
        .max_by(|a, b| s(a, "modifiedTime").cmp(&s(b, "modifiedTime"))))
        .and_then(|f| s(f, "id").map(|id| DriveFile {
            revision: drive_revision(f), id })))
}

#[derive(Debug, Clone, Serialize)]
pub struct DriveLoad {
    pub found: bool,
    pub payload: Option<String>,
    pub revision: Option<String>,
}
#[derive(Debug, Clone, Serialize)]
pub struct DriveSave { pub saved: bool, pub revision: Option<String> }

#[tauri::command]
async fn google_drive_load(client_id: String, client_secret: Option<String>) -> Result<DriveLoad, String> {
    let access = google_access_token(client_id.trim(), client_secret).await?;
    let Some(file) = drive_find(&access).await? else {
        return Ok(DriveLoad { found: false, payload: None,
            revision: None });
    };
    let id = &file.id;
    let resp = client()?
        .get(format!("https://www.googleapis.com/drive/v3/files/{id}?alt=media"))
        .bearer_auth(&access).timeout(Duration::from_secs(30)).send().await
        .map_err(|_| "Could not connect to Google Drive".to_string())?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() { return Err(drive_error(status, &body)); }
    if body.len() > 8_000_000 { return Err("Synced library is too large".to_string()); }
    Ok(DriveLoad { found: true, payload: Some(body),
        revision: Some(file.revision) })
}

#[tauri::command]
async fn google_drive_save(client_id: String, client_secret: Option<String>, payload: String, expected_revision: Option<String>) -> Result<DriveSave, String> {
    if payload.len() > 8_000_000 { return Err("Library is too large to sync".to_string()); }
    // Validate it is our library JSON before it ever reaches Drive.
    let v: Value = serde_json::from_str(&payload).map_err(|_| "Invalid library payload".to_string())?;
    if s(&v, "app").as_deref() != Some("mivo") || s(&v, "kind").as_deref() != Some("library") {
        return Err("Invalid library payload".to_string());
    }
    let access = google_access_token(client_id.trim(), client_secret).await?;
    let current = drive_find(&access).await?;
    // Compare-and-swap: refuse to overwrite a revision we did not
    // pull and merge (another device synced in between), and
    // refuse to create over a file that appeared since the pull.
    match (&current, &expected_revision) {
        (Some(f), Some(expected)) if &f.revision == expected => {}
        (None, None) => {}
        _ => return Err("drive-conflict".to_string()),
    }
    let resp = match current {
        Some(file) => client()?
            .patch(format!("https://www.googleapis.com/upload/drive/v3/files/{}?uploadType=media&fields=id,modifiedTime,version,headRevisionId,md5Checksum", file.id))
            .bearer_auth(&access).header("Content-Type", "application/json")
            .body(payload).timeout(Duration::from_secs(30)).send().await,
        None => {
            let boundary = "mivo-drive-boundary";
            let meta = format!("{{\"name\":\"{DRIVE_FILE}\",\"parents\":[\"appDataFolder\"]}}");
            let body = format!("--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{meta}\r\n--{boundary}\r\nContent-Type: application/json\r\n\r\n{payload}\r\n--{boundary}--");
            client()?
                .post("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime,version,headRevisionId,md5Checksum")
                .bearer_auth(&access)
                .header("Content-Type", format!("multipart/related; boundary={boundary}"))
                .body(body).timeout(Duration::from_secs(30)).send().await
        }
    }.map_err(|_| "Could not connect to Google Drive".to_string())?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(drive_error(status, &body));
    }
    let revision = serde_json::from_str::<Value>(&body).ok()
        .filter(|v| s(v, "id").is_some())
        .map(|v| drive_revision(&v));
    Ok(DriveSave { saved: true, revision })
}


// ---------- subtitles (OpenSubtitles API, user's own free key) ----------
// Verified 2026-12-14: api.opensubtitles.com requires an Api-Key header
// (403 without); wyzie/subdl also require keys. No key is bundled.


fn os_lang(code:&str)->(&'static str,&'static str){
 match code{"ar"=>("ar","ara"),"en"=>("en","eng"),"fr"=>("fr","fre"),"es"=>("es","spa"),"de"=>("de","ger"),"it"=>("it","ita"),"pt"=>("pt","por"),"ru"=>("ru","rus"),"tr"=>("tr","tur"),"fa"=>("fa","per"),"ur"=>("ur","urd"),"hi"=>("hi","hin"),"ja"=>("ja","jpn"),"ko"=>("ko","kor"),"zh"=>("zh","chi"),"nl"=>("nl","dut"),"pl"=>("pl","pol"),"sv"=>("sv","swe"),"da"=>("da","dan"),"no"=>("no","nor"),"fi"=>("fi","fin"),"cs"=>("cs","cze"),"sk"=>("sk","slo"),"hu"=>("hu","hun"),"ro"=>("ro","rum"),"bg"=>("bg","bul"),"hr"=>("hr","hrv"),"sr"=>("sr","srp"),"uk"=>("uk","ukr"),"el"=>("el","ell"),"he"=>("he","heb"),"id"=>("id","ind"),"ms"=>("ms","may"),"th"=>("th","tha"),"vi"=>("vi","vie"),"bn"=>("bn","ben"),"ta"=>("ta","tam"),"te"=>("te","tel"),"ml"=>("ml","mal"),"kn"=>("kn","kan"),"pa"=>("pa","pan"),"mr"=>("mr","mar"),"fil"=>("fil","tgl"),"ku"=>("ku","kur"),"ps"=>("ps","pus"),"am"=>("am","amh"),"sw"=>("sw","swa"),"lt"=>("lt","lit"),"lv"=>("lv","lav"),"et"=>("et","est"),"sl"=>("sl","slv"),"mk"=>("mk","mac"),"sq"=>("sq","alb"),"ka"=>("ka","geo"),"hy"=>("hy","arm"),"az"=>("az","aze"),"kk"=>("kk","kaz"),"uz"=>("uz","uzb"),"ca"=>("ca","cat"),"eu"=>("eu","baq"),"gl"=>("gl","glg"),"is"=>("is","ice"),_=>("en","eng")}}
#[derive(Debug, Clone, Serialize)]
pub struct SubtitleHit {
    pub file_id: i64,
    pub language: String,
    pub release: Option<String>,
    pub downloads: i64,
    pub download_url: Option<String>,
    pub encoding: Option<String>,
    // v1.8.46: which service produced the row, so the player knows
    // which download command opens it. "wyzie" | "free" | "opensubtitles".
    pub source: Option<String>,
}

#[tauri::command]
async fn search_subtitles(
    api_key: String,
    imdb_id: String,
    season: Option<i64>,
    episode: Option<i64>,
    language: String,
) -> Result<Vec<SubtitleHit>, String> {
    let key = api_key.trim().to_string();
    if key.is_empty() {
        return Err("Add your OpenSubtitles API key first".to_string());
    }
    let numeric = imdb_id.trim().trim_start_matches("tt").to_string();
    if numeric.is_empty() || !numeric.chars().all(|c| c.is_ascii_digit()) {
        return Err("Invalid title id".to_string());
    }
    let (lang,_) = os_lang(&language);
    let mut url = format!(
        "https://api.opensubtitles.com/api/v1/subtitles?imdb_id={numeric}&languages={lang}&order_by=download_count&order_direction=desc"
    );
    if let (Some(se), Some(ep)) = (season, episode) {
        url.push_str(&format!("&season_number={se}&episode_number={ep}"));
    }
    let resp = client()?
        .get(&url)
        .header("Api-Key", &key)
        .header("User-Agent", "MivoDesktop v0.3")
        .send()
        .await
        .map_err(|_| "Could not connect to the subtitle service".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Subtitle service responded with {}", resp.status().as_u16()));
    }
    let data: Value = resp.json().await.map_err(|_| "Invalid subtitle data".to_string())?;
    let mut out = Vec::new();
    if let Some(rows) = data.get("data").and_then(|d| d.as_array()) {
        for row in rows {
            let attrs = row.get("attributes").cloned().unwrap_or(Value::Null);
            let file_id = attrs
                .get("files")
                .and_then(|f| f.as_array())
                .and_then(|f| f.first())
                .and_then(|f| f.get("file_id"))
                .and_then(|f| f.as_i64());
            if let Some(file_id) = file_id {
                out.push(SubtitleHit {
                    source: Some("opensubtitles".to_string()),
                    file_id,
                    language: s(&attrs, "language").unwrap_or_else(|| lang.to_string()),
                    release: s(&attrs, "release"),
                    downloads: attrs.get("download_count").and_then(|d| d.as_i64()).unwrap_or(0),
                    download_url: None,
                    encoding: None,
                });
            }
        }
    }
    Ok(out)
}

#[tauri::command]
async fn download_subtitle(api_key: String, file_id: i64) -> Result<String, String> {
    let key = api_key.trim().to_string();
    if key.is_empty() {
        return Err("Add your OpenSubtitles API key first".to_string());
    }
    let resp = client()?
        .post("https://api.opensubtitles.com/api/v1/download")
        .header("Api-Key", &key)
        .header("User-Agent", "MivoDesktop v0.3")
        .json(&serde_json::json!({ "file_id": file_id }))
        .send()
        .await
        .map_err(|_| "Could not connect to the subtitle service".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Subtitle download responded with {}", resp.status().as_u16()));
    }
    let data: Value = resp.json().await.map_err(|_| "Invalid subtitle data".to_string())?;
    let link = s(&data, "link").ok_or_else(|| "Subtitle service returned no link".to_string())?;
    let text = client()?
        .get(&link)
        .send()
        .await
        .map_err(|_| "Could not download the subtitle file".to_string())?
        .text()
        .await
        .map_err(|_| "Could not read the subtitle file".to_string())?;
    Ok(text)
}

// Free subtitles, no API key: legacy OpenSubtitles REST.
// Verified 2026-12-14 via curl: rest.opensubtitles.org returns Arabic
// hits for tt1375666 and dl.opensubtitles.org serves the .srt.gz.
// Wyzie/SubDL require keys (401/403), so they are not used.
#[tauri::command]
async fn search_subtitles_free(
    imdb_id: String,
    season: Option<i64>,
    episode: Option<i64>,
    language: String,
    // The title as the app knows it. An Arabic subtitle for an anime is
    // almost never filed under the English name and often not under the
    // imdb id at all, so when the id search comes back empty this is the
    // one query that can still find it.
    title: Option<String>,
    // The facts the catalogue holds about the item, so the subtitle search
    // can tell the series from a season, an arc or a film of the same name.
    year: Option<i64>,
    // The other names the app already holds for the item, romaji first. No
    // table of names lives here: these come from the AniList identity step
    // the watch page already runs.
    alt_titles: Option<Vec<String>>,
) -> Result<Vec<SubtitleHit>, String> {
    let numeric = imdb_id.trim().trim_start_matches("tt").to_string();
    if numeric.is_empty() || !numeric.chars().all(|c| c.is_ascii_digit()) {
        return Err("Invalid title id".to_string());
    }
    let (_,lang) = os_lang(&language);
    let mut url = format!(
        "https://rest.opensubtitles.org/search/imdbid-{numeric}/sublanguageid-{lang}"
    );
    if let (Some(se), Some(ep)) = (season, episode) {
        url = format!(
            "https://rest.opensubtitles.org/search/episode-{ep}/imdbid-{numeric}/season-{se}/sublanguageid-{lang}"
        );
    }
    let resp = client()?
        .get(&url)
        .header("User-Agent", "MivoDesktop v0.4")
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .map_err(|_| "Could not connect to the subtitle service".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Subtitle service responded with {}", resp.status().as_u16()));
    }
    let data: Value = resp.json().await.map_err(|_| "Invalid subtitle data".to_string())?;
    let mut out = Vec::new();
    if let Some(rows) = data.as_array() {
        for row in rows {
            let link = s(row, "SubDownloadLink");
            let format = s(row, "SubFormat").unwrap_or_default();
            if link.is_none() || (!format.is_empty() && format.to_lowercase() != "srt") {
                continue;
            }
            out.push(SubtitleHit {
                source: Some("free".to_string()),
                file_id: 0,
                language: os_lang(&language).0.to_string(),
                release: s(row, "SubFileName"),
                downloads: s(row, "SubDownloadsCnt")
                    .and_then(|d| d.parse::<i64>().ok())
                    .unwrap_or(0),
                download_url: link,
                encoding: s(row, "SubEncoding"),
            });
        }
    }
    // Nothing under this id: ask by name. Same service, same language
    // filter, one query - the id search is exact and an anime's Arabic
    // file is usually attached to a different id or none.
    if out.is_empty() {
        if let Some(name) = title.as_deref().map(str::trim).filter(|t| t.len() >= 2) {
            let q = url_encode(name);
            let by_name = format!(
                "https://rest.opensubtitles.org/search/query-{q}/sublanguageid-{lang}");
            if let Ok(r2) = client()?
                .get(&by_name)
                .header("User-Agent", "MivoDesktop v0.4")
                .timeout(Duration::from_secs(10))
                .send()
                .await
            {
                if r2.status().is_success() {
                    if let Ok(d2) = r2.json::<Value>().await {
                        if let Some(rows) = d2.as_array() {
                            for row in rows {
                                let link = s(row, "SubDownloadLink");
                                let format = s(row, "SubFormat").unwrap_or_default();
                                if link.is_none()
                                    || (!format.is_empty() && format.to_lowercase() != "srt")
                                {
                                    continue;
                                }
                                out.push(SubtitleHit {
                                    source: Some("free".to_string()),
                                    file_id: 0,
                                    language: os_lang(&language).0.to_string(),
                                    release: s(row, "SubFileName"),
                                    downloads: s(row, "SubDownloadsCnt")
                                        .and_then(|d| d.parse::<i64>().ok())
                                        .unwrap_or(0),
                                    download_url: link,
                                    encoding: s(row, "SubEncoding"),
                                });
                            }
                        }
                    }
                }
            }
        }
    }
    // Arabic: both queries above go to an endpoint that answers every
    // non-browser client with a Cloudflare challenge, so ask the one
    // keyless source that answers a plain GET.
    // Every language subf2m carries, not only Arabic: the playing
    // source declares almost nothing, and the list he sees has to be
    // every language that exists for the episode, not what one stream
    // happens to carry.
    if out.is_empty() {
        if let Some(name) = title.as_deref() {
            let alts = alt_titles.unwrap_or_default();
            out = subf2m_best(
                name,
                &alts,
                &language,
                year.map(|y| y as i32),
                season,
                season.is_some() || episode.is_some(),
            ).await;
        }
    }
    out.sort_by(|a, b| b.downloads.cmp(&a.downloads));
    out.truncate(240); // v1.8.123 rule 2: every track; 60 still truncated en 3/44 films
    Ok(out)
}

// One bounded read for every subtitle source: a subtitle is KBs, so
// these caps stop a gzip bomb or an endless body, and the same decode
// keeps Arabic legacy encodings readable. Shared by the keyless REST
// source and by Wyzie (v1.8.46) so both behave identically.
async fn fetch_subtitle_text(url: &str, encoding: Option<&str>) -> Result<String, String> {
    const MAX_SUB_BYTES: usize = 4 * 1024 * 1024;
    const MAX_SUB_TEXT: usize = 8 * 1024 * 1024;
    let mut resp = client()?
        .get(url)
        .header("User-Agent", "MivoDesktop v0.4")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "Could not download the subtitle file".to_string())?;
    if !resp.status().is_success() {
        return Err(format!(
            "Subtitle service responded with {}", resp.status().as_u16()));
    }
    let mut bytes: Vec<u8> = Vec::new();
    while let Some(chunk) = resp.chunk().await
        .map_err(|_| "Could not read the subtitle file".to_string())? {
        if bytes.len() + chunk.len() > MAX_SUB_BYTES {
            return Err("Subtitle file too large".to_string());
        }
        bytes.extend_from_slice(&chunk);
    }
    let raw: Vec<u8> = if bytes.starts_with(&[0x1f, 0x8b]) {
        use std::io::Read;
        let dec = flate2::read::GzDecoder::new(&bytes[..]);
        let mut buf = Vec::new();
        dec.take((MAX_SUB_TEXT + 1) as u64).read_to_end(&mut buf)
            .map_err(|_| "Could not unpack the subtitle file".to_string())?;
        if buf.len() > MAX_SUB_TEXT {
            return Err("Subtitle file too large".to_string());
        }
        buf
    } else {
        bytes
    };
    Ok(decode_subtitle_text(&raw, encoding))
}

#[tauri::command]
async fn download_subtitle_free(url: String, encoding: Option<String>) -> Result<String, String> {
    if !url.starts_with("https://dl.opensubtitles.org/") {
        return Err("Invalid subtitle link".to_string());
    }
    fetch_subtitle_text(&url, encoding.as_deref()).await
}

// Subtitle tracks carried by the stream itself (Stremio addons /
// extractors hand back {lang, url} beside the video). Rule 2:
// every subtitle that exists must be playable, not just listed.
// Same bounded read and decode as every other subtitle source;
// the URL must be a public http(s) address (the shared SSRF
// guard, redirect hops included via client()).
#[tauri::command]
async fn download_subtitle_url(url: String) -> Result<String, String> {
    if !is_public_http_url(&url) {
        return Err("Invalid subtitle link".to_string());
    }
    fetch_subtitle_text(&url, None).await
}

// ---- subf2m: the keyless Arabic source -----------------------------
// rest.opensubtitles.org answers every non-browser client with a
// Cloudflare challenge page (403, "Just a moment..."), so the free
// source returned nothing at all - Arabic included - however many
// languages the panel asked it for. subf2m.co answers a plain GET
// with the same community files. Verified live 2026-12-21: 19 Arabic
// files for one film, the download a .zip holding a UTF-8 .srt with
// 27k Arabic characters.
const SUBF2M_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) \
AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// Every link that starts with `prefix`, either quote style, in page
// order, without duplicates. The pages are plain HTML and hand-parsing
// two attributes is sturdier than pulling an HTML parser in for it.
fn hrefs_under(html: &str, prefix: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut rest = html;
    while let Some(i) = rest.find(prefix) {
        let tail = &rest[i + prefix.len()..];
        let end = tail.find(|c| c == '"' || c == '\'').unwrap_or(tail.len());
        let href = &tail[..end];
        if !href.is_empty() && !out.iter().any(|x| x == href) {
            out.push(href.to_string());
        }
        if end >= tail.len() { break; }
        rest = &tail[end + 1..];
    }
    out
}

// subf2m names a language by its English name in the URL. Every
// language the app asks for that it carries is mapped here; the rest
// simply are not searched there.
fn subf2m_lang(code: &str) -> Option<&'static str> {
    Some(match code {
        "ar" => "arabic", "en" => "english", "fr" => "french", "es" => "spanish",
        "de" => "german", "it" => "italian", "pt" => "portuguese", "ru" => "russian",
        "tr" => "turkish", "fa" => "farsi_persian", "ur" => "urdu", "hi" => "hindi",
        "ja" => "japanese", "ko" => "korean", "zh" => "chinese-bg-code",
        "nl" => "dutch", "pl" => "polish", "sv" => "swedish", "da" => "danish",
        "no" => "norwegian", "fi" => "finnish", "cs" => "czech", "sk" => "slovak",
        "hu" => "hungarian", "ro" => "romanian", "bg" => "bulgarian",
        "hr" => "croatian", "sr" => "serbian", "uk" => "ukrainian", "el" => "greek",
        "he" => "hebrew", "id" => "indonesian", "ms" => "malay", "th" => "thai",
        "vi" => "vietnamese", "bn" => "bengali", "ta" => "tamil", "te" => "telugu",
        "ml" => "malayalam", "kn" => "kannada", "mr" => "marathi", "sq" => "albanian",
        "mk" => "macedonian", "ka" => "georgian", "hy" => "armenian", "az" => "azerbaijani",
        "kk" => "kazakh", "uz" => "uzbek", "ca" => "catalan", "eu" => "basque",
        "gl" => "galician", "is" => "icelandic", "lt" => "lithuanian", "lv" => "latvian",
        "et" => "estonian", "sl" => "slovenian", "fil" => "tagalog",
        _ => return None,
    })
}

// ---- subf2m: which title page a search result really is -------------------
// The search page names every near miss with its year and how many
// subtitles that page holds. Reading those facts, not only the slug, is what
// lets the matcher rank the series above a season, an arc or a film, and
// skip a page the site itself says is empty.
#[derive(Debug, Clone, PartialEq)]
struct Subf2mCandidate {
    slug: String,
    name: String,
    year: Option<i32>,
    count: usize,
}

// Words that name something other than the work itself: a music video, a
// compilation, a film cut out of a series. For an episode item every one of
// them is a weaker candidate than the series page.
const SUBF2M_NOISE: [&str; 22] = [
    "movie", "film", "ova", "oad", "special", "specials", "arc", "recap",
    "compilation", "opening", "ending", "amv", "ost", "soundtrack",
    "trailer", "teaser", "dubbed", "cover", "lyrics", "full", "pv", "cm",
];

// The year the search page prints after a title: the last "(1999)" it shows.
fn subf2m_name_year(name: &str) -> Option<i32> {
    let ch: Vec<char> = name.chars().collect();
    let mut found = None;
    for i in 0..ch.len() {
        if ch[i] != '(' || i + 5 >= ch.len() || ch[i + 5] != ')' { continue; }
        let digits: String = ch[i + 1..i + 5].iter().collect();
        if !digits.chars().all(|c| c.is_ascii_digit()) { continue; }
        if let Ok(y) = digits.parse::<i32>() {
            if (1900..=2100).contains(&y) { found = Some(y); }
        }
    }
    found
}

// One entry per result: the slug it links to, the name it prints, the year
// in that name and the subtitle count the page states.
fn subf2m_candidates(html: &str) -> Vec<Subf2mCandidate> {
    let mut out: Vec<Subf2mCandidate> = Vec::new();
    let mut rest = html;
    loop {
        let Some(i) = rest.find("<div class=\"title\">") else { break };
        let tail = &rest[i..];
        let Some(a) = tail.find("/subtitles/") else { break };
        let after = &tail[a + "/subtitles/".len()..];
        let Some(q) = after.find('"') else { break };
        let slug = after[..q].trim_matches('/').to_string();
        let Some(gt) = after[q..].find('>') else { break };
        let name_start = q + gt + 1;
        let Some(lt) = after[name_start..].find("</a>") else { break };
        let name = html_unescape(after[name_start..name_start + lt].trim());
        let rest2 = &after[name_start + lt..];
        let count = match rest2.find("subtle count") {
            Some(c) => {
                let tail2 = &rest2[c..];
                match tail2.find('>') {
                    Some(g) => {
                        let digits: String = tail2[g + 1..].trim_start()
                            .chars().take_while(|ch| ch.is_ascii_digit()).collect();
                        digits.parse::<usize>().unwrap_or(0)
                    }
                    None => 0,
                }
            }
            None => 0,
        };
        if !slug.is_empty() && !slug.contains('/') && !out.iter().any(|c| c.slug == slug) {
            let year = subf2m_name_year(&name);
            out.push(Subf2mCandidate { slug, name, year, count });
        }
        rest = rest2;
    }
    out
}

fn subf2m_season_word(t: &str) -> Option<i64> {
    match t {
        "first" | "1st" => Some(1),
        "second" | "2nd" => Some(2),
        "third" | "3rd" => Some(3),
        "fourth" | "4th" => Some(4),
        "fifth" | "5th" => Some(5),
        _ => {
            let rest = t.strip_prefix('s')?;
            if rest.is_empty() || rest.len() > 2 { return None; }
            let n = rest.parse::<i64>().ok()?;
            if (1..=40).contains(&n) { Some(n) } else { None }
        }
    }
}

fn subf2m_slug_season(tokens: &[&str]) -> Option<i64> {
    for (i, t) in tokens.iter().enumerate() {
        if *t != "season" { continue; }
        // "season-3" names a season. "season-2018" names the year, and the
        // number in it must not be read as a season: Attack on Titan's third
        // season is filed as ...-third-season-2018, and reading that as
        // season 2018 is what kept the 154-file page out of the walk.
        if let Some(n) = tokens.get(i + 1).and_then(|x| subf2m_season_word(x)) {
            return Some(n);
        }
        if let Some(n) = tokens.get(i + 1).and_then(|x| x.parse::<i64>().ok()) {
            if (1..=40).contains(&n) { return Some(n); }
        }
        break;
    }
    tokens.iter().find_map(|t| subf2m_season_word(t))
}

// Rank the pages the search returned. Two terms that only ever add: how much
// of the title the slug carries, and how much of the slug the title is, so a
// long page that merely repeats the name cannot outrank the name itself.
// Then the facts the catalogue holds: a year or a season that disagrees, a
// narrower scope (a season, an arc, a film) and a slug that names something
// other than the work all pull it down.
fn subf2m_rank(
    cands: &[Subf2mCandidate],
    title: &str,
    year: Option<i32>,
    season: Option<i64>,
    episodic: bool,
) -> Vec<Subf2mCandidate> {
    let words: Vec<String> = title.to_lowercase()
        .split(|ch: char| !ch.is_alphanumeric())
        .filter(|w| w.chars().count() > 2)
        .map(|w| w.to_string())
        .collect();
    if words.is_empty() { return Vec::new(); }
    let n_title = words.len() as i32;
    let mut scored: Vec<(i32, usize, Subf2mCandidate)> = Vec::new();
    for (idx, c) in cands.iter().enumerate() {
        let slug = c.slug.to_lowercase();
        let matched = words.iter().filter(|w| slug.contains(w.as_str())).count() as i32;
        if matched == 0 { continue; }
        let tokens: Vec<&str> = slug.split('-').filter(|t| !t.is_empty()).collect();
        let n_slug = tokens.len().max(1) as i32;
        let mut s = 100 * matched / n_title + 100 * matched / n_slug;
        if let (Some(want), Some(have)) = (year, c.year) {
            s += if want == have { 60 } else { -40 };
        }
        match subf2m_slug_season(&tokens) {
            Some(ss) => s += if Some(ss) == season { 40 } else { -60 },
            None => {
                if tokens.iter().any(|t| *t == "season") && season.is_some() { s -= 60; }
            }
        }
        if tokens.iter().any(|t| *t == "part" || *t == "cour") { s -= 40; }
        if episodic {
            let noise = tokens.iter().filter(|t| SUBF2M_NOISE.contains(t)).count() as i32;
            s -= 90 * noise;
        }
        scored.push((s, idx, c.clone()));
    }
    scored.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    scored.into_iter().map(|(_, _, c)| c).collect()
}

// How deep the walk asks. The name the catalogue shows gets the deeper walk
// because it is the name the item is filed under; an alternative name is a
// second opinion, so it gets a shallower one. These are the contract the
// tests hold to, and the tests use the same constants rather than the number,
// so a change to the depth cannot pass by restating itself.
const SUBF2M_WALK_PRIMARY: usize = 4;
const SUBF2M_WALK_ALT: usize = 2;

// Rank first, then keep walking. The top page is a guess until the site
// answers with files, and an empty Arabic page must not end the search: the
// page it used to stop on for Demon Slayer holds none while the series page
// holds a hundred.
fn subf2m_walk(ranked: &[Subf2mCandidate], limit: usize) -> Vec<Subf2mCandidate> {
    ranked.iter().filter(|c| c.count > 0).take(limit).cloned().collect()
}

// A page that answered with six files or more is worth stopping at. Fewer
// than that and the name is probably wrong rather than the supply missing,
// which is the case the item's other names exist for.
fn subf2m_should_try_alt(hits: usize) -> bool { hits < 6 }

// The names the app already holds for an item, tried in order: the title it
// shows first, then the romaji and native names it got from AniList. Arabic
// uploaders file anime under the romaji name far more often than the English
// one (Tensei Shitara Slime Datta Ken: 91 files, its English name: 1), so a
// thin answer from the first name is a reason to ask again, and a fat one is
// not (My Hero Academia: 47 under the English name, 3 under the romaji).
async fn subf2m_best(
    primary: &str,
    alts: &[String],
    language: &str,
    year: Option<i32>,
    season: Option<i64>,
    episodic: bool,
) -> Vec<SubtitleHit> {
    let mut best = subf2m_language(primary, language, year, season, episodic, SUBF2M_WALK_PRIMARY).await;
    if !subf2m_should_try_alt(best.len()) { return best; }
    let mut seen: Vec<String> = vec![primary.trim().to_lowercase()];
    for alt in alts.iter().take(2) {
        let name = alt.trim();
        let key = name.to_lowercase();
        if name.chars().count() < 2 || seen.contains(&key) { continue; }
        seen.push(key);
        let got = subf2m_language(name, language, year, season, episodic, SUBF2M_WALK_ALT).await;
        if got.len() > best.len() { best = got; }
    }
    best
}

async fn subf2m_arabic(
    title: &str,
    year: Option<i32>,
    season: Option<i64>,
    episodic: bool,
) -> Vec<SubtitleHit> {
    subf2m_language(title, "ar", year, season, episodic, SUBF2M_WALK_PRIMARY).await
}

async fn subf2m_language(
    title: &str,
    language: &str,
    year: Option<i32>,
    season: Option<i64>,
    episodic: bool,
    walk_limit: usize,
) -> Vec<SubtitleHit> {
    let name = title.trim();
    if name.chars().count() < 2 { return Vec::new(); }
    let c = match client() { Ok(c) => c, Err(_) => return Vec::new() };
    let search_url = format!(
        "https://subf2m.co/subtitles/searchbytitle?query={}&l=", url_encode(name));
    let html = match c.get(&search_url).header("User-Agent", SUBF2M_UA)
        .timeout(Duration::from_secs(12)).send().await {
        Ok(r) if r.status().is_success() => r.text().await.unwrap_or_default(),
        _ => return Vec::new(),
    };
    let cands = subf2m_candidates(&html);
    let ranked = subf2m_rank(&cands, name, year, season, episodic);
    let Some(slug_lang) = subf2m_lang(language) else { return Vec::new() };
    let mut out: Vec<SubtitleHit> = Vec::new();
    for cand in subf2m_walk(&ranked, walk_limit) {
        let slug = cand.slug.clone();
        let list_url = format!("https://subf2m.co/subtitles/{slug}/{slug_lang}");
        let list = match c.get(&list_url).header("User-Agent", SUBF2M_UA)
            .timeout(Duration::from_secs(12)).send().await {
            Ok(r) if r.status().is_success() => r.text().await.unwrap_or_default(),
            _ => continue,
        };
        let prefix = format!("/subtitles/{slug}/{slug_lang}/");
        let label = if cand.name.is_empty() {
            slug.replace('-', " ")
        } else {
            cand.name.clone()
        };
        for href in hrefs_under(&list, &prefix) {
            let id = href.trim_start_matches(prefix.as_str()).to_string();
            if id.is_empty() || !id.chars().all(|ch| ch.is_ascii_digit()) { continue; }
            out.push(SubtitleHit {
                source: Some("subf2m".to_string()),
                file_id: 0,
                language: language.to_string(),
                release: Some(label.clone()),
                downloads: 0,
                download_url: Some(format!(
                    "https://subf2m.co/subtitles/{slug}/{slug_lang}/{id}/download")),
                encoding: None,
            });
            if out.len() >= 12 { break; }
        }
        if !out.is_empty() { break; }
    }
    out
}

// One readable subtitle out of a zip: the first .srt/.vtt/.ass entry,
// inflated through flate2 (already a dependency for the .gz sources).
fn unzip_first_text(zip: &[u8]) -> Option<Vec<u8>> {
    let n = zip.len();
    if n < 22 { return None; }
    // End of central directory record, searched from the end.
    let floor = n.saturating_sub(65557);
    let mut i = n - 22;
    let eocd = loop {
        if zip[i] == 0x50 && zip[i + 1] == 0x4b && zip[i + 2] == 0x05 && zip[i + 3] == 0x06 {
            break i;
        }
        if i == floor { return None; }
        i -= 1;
    };
    let count = u16::from_le_bytes([zip[eocd + 10], zip[eocd + 11]]) as usize;
    let mut p = u32::from_le_bytes([
        zip[eocd + 16], zip[eocd + 17], zip[eocd + 18], zip[eocd + 19]]) as usize;
    for _ in 0..count {
        if p + 46 > n { return None; }
        if !(zip[p] == 0x50 && zip[p + 1] == 0x4b && zip[p + 2] == 0x01 && zip[p + 3] == 0x02) {
            return None;
        }
        let method = u16::from_le_bytes([zip[p + 10], zip[p + 11]]);
        let csize = u32::from_le_bytes([
            zip[p + 20], zip[p + 21], zip[p + 22], zip[p + 23]]) as usize;
        let name_len = u16::from_le_bytes([zip[p + 28], zip[p + 29]]) as usize;
        let extra_len = u16::from_le_bytes([zip[p + 30], zip[p + 31]]) as usize;
        let comment_len = u16::from_le_bytes([zip[p + 32], zip[p + 33]]) as usize;
        let lho = u32::from_le_bytes([
            zip[p + 42], zip[p + 43], zip[p + 44], zip[p + 45]]) as usize;
        if p + 46 + name_len > n { return None; }
        let name = String::from_utf8_lossy(&zip[p + 46..p + 46 + name_len]).to_lowercase();
        let wanted = name.ends_with(".srt") || name.ends_with(".vtt")
            || name.ends_with(".ass") || name.ends_with(".ssa");
        if wanted && csize > 0 {
            if lho + 30 > n { return None; }
            let lname = u16::from_le_bytes([zip[lho + 26], zip[lho + 27]]) as usize;
            let lextra = u16::from_le_bytes([zip[lho + 28], zip[lho + 29]]) as usize;
            let start = lho + 30 + lname + lextra;
            if start + csize > n { return None; }
            let data = &zip[start..start + csize];
            if method == 0 { return Some(data.to_vec()); }
            use std::io::Read;
            let mut d = flate2::read::DeflateDecoder::new(data);
            let mut buf: Vec<u8> = Vec::new();
            match d.take(8 * 1024 * 1024).read_to_end(&mut buf) {
                Ok(_) => return Some(buf),
                Err(_) => return None,
            }
        }
        p += 46 + name_len + extra_len + comment_len;
    }
    None
}

// ASS/SSA to SRT: anime subtitle files are often ASS, and the player
// reads SRT. Only the dialogue lines and their timing survive, which
// is all a subtitle track needs.
fn ass_to_srt(text: &str) -> String {
    fn stamp(t: &str) -> String {
        // 0:00:53.02 -> 00:00:53,020
        let t = t.trim();
        let mut hms = t.split(':');
        let h = hms.next().unwrap_or("0").parse::<u32>().unwrap_or(0);
        let m = hms.next().unwrap_or("0").parse::<u32>().unwrap_or(0);
        let secs = hms.next().unwrap_or("0");
        let (sec, frac) = secs.split_once('.').unwrap_or((secs, "0"));
        let s = sec.parse::<u32>().unwrap_or(0);
        let ms = format!("{:0<3}", frac.chars().take(3).collect::<String>());
        format!("{h:02}:{m:02}:{s:02},{ms}")
    }
    fn plain(body: &str) -> String {
        let mut out = String::new();
        let mut depth = 0usize;
        for ch in body.chars() {
            match ch {
                '{' => depth += 1,
                '}' => depth = depth.saturating_sub(1),
                _ if depth == 0 => out.push(ch),
                _ => {}
            }
        }
        out.replace("\\N", "\n").replace("\\n", "\n").replace("\\h", " ")
    }
    let mut out = String::new();
    let mut n = 0usize;
    for line in text.lines() {
        let Some(rest) = line.trim_start().strip_prefix("Dialogue:") else { continue };
        let parts: Vec<&str> = rest.splitn(10, ',').collect();
        if parts.len() < 10 { continue; }
        let body = plain(parts[9]);
        if body.trim().is_empty() { continue; }
        n += 1;
        out.push_str(&format!("{n}\n{} --> {}\n{}\n\n",
            stamp(parts[1]), stamp(parts[2]), body.trim()));
    }
    out
}

#[tauri::command]
async fn download_subtitle_subf2m(url: String, language: Option<String>) -> Result<String, String> {
    if !url.starts_with("https://subf2m.co/subtitles/") || !url.ends_with("/download") {
        return Err("Invalid subtitle link".to_string());
    }
    const MAX_SUB: usize = 8 * 1024 * 1024;
    let resp = client()?
        .get(&url)
        .header("User-Agent", SUBF2M_UA)
        .header("Referer", "https://subf2m.co/")
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|_| "Could not download the subtitle file".to_string())?;
    if !resp.status().is_success() {
        return Err(format!(
            "Subtitle service responded with {}", resp.status().as_u16()));
    }
    let bytes = resp.bytes().await
        .map_err(|_| "Could not read the subtitle file".to_string())?;
    if bytes.len() > MAX_SUB { return Err("Subtitle file too large".to_string()); }
    let raw: Vec<u8> = if bytes.starts_with(b"PK\x03\x04") {
        unzip_first_text(&bytes)
            .ok_or_else(|| "Could not unpack the subtitle file".to_string())?
    } else {
        bytes.to_vec()
    };
    let text = match String::from_utf8(raw.clone()) {
        Ok(t) => t,
        Err(_) => {
            // Arabic files predate UTF-8: Windows-1256 is what the
            // community used, ISO-8859-6 the older one.
            let w = encoding_rs::WINDOWS_1256.decode(&raw).0.into_owned();
            if w.chars().any(|ch| ('\u{0600}'..='\u{06ff}').contains(&ch)) {
                w
            } else {
                encoding_rs::ISO_8859_6.decode(&raw).0.into_owned()
            }
        }
    };
    let text = if text.trim_start().starts_with("[Script Info]") {
        ass_to_srt(&text)
    } else {
        text
    };
    // Verified, not assumed: a file that carries no Arabic must never
    // be shown as the Arabic track.
    // Verified, not assumed, but only for Arabic: a file that carries
    // no Arabic must never be shown as the Arabic track, and every
    // other language is accepted on its own page's word.
    if language.as_deref() == Some("ar") {
        let arabic = text.chars()
            .filter(|ch| ('\u{0600}'..='\u{06ff}').contains(ch)).count();
        if arabic < 20 { return Err("That file was not Arabic".to_string()); }
    }
    Ok(text)
}

// Wyzie Subs (v1.8.46): one aggregator in front of ~15 subtitle
// sources, used with the user's own free key. Verified live
// 2026-12-18: /search reads the key ONLY as the `key` query parameter
// (X-Wyzie-Key and Authorization: Bearer both answer 401 there), so
// the URL carries it - which is why that URL is never logged, never
// stored and never put into an error message. No key is 401, a wrong
// key is 403, "nothing matched" is 404, all answered in ~0.3s.
#[tauri::command]
async fn search_subtitles_wyzie(
    api_key: String,
    imdb_id: String,
    season: Option<i64>,
    episode: Option<i64>,
    language: String,
) -> Result<Vec<SubtitleHit>, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("No subtitle key".to_string());
    }
    let numeric = imdb_id.trim().trim_start_matches("tt").to_string();
    if numeric.is_empty() || !numeric.chars().all(|c| c.is_ascii_digit()) {
        return Err("Invalid title id".to_string());
    }
    let (iso, _) = os_lang(&language);
    let mut url = format!(
        "https://sub.wyzie.io/search?id=tt{numeric}&language={iso}&key={}",
        url_encode(key));
    if let (Some(se), Some(ep)) = (season, episode) {
        url.push_str(&format!("&season={se}&episode={ep}"));
    }
    let resp = client()?
        .get(&url)
        .header("User-Agent", "MivoDesktop v0.4")
        .timeout(Duration::from_secs(12))
        .send()
        .await
        .map_err(|_| "Could not connect to the subtitle service".to_string())?;
    let status = resp.status().as_u16();
    // 404 is an answer, not a failure: the service was asked and had
    // nothing for this title in this language.
    if status == 404 { return Ok(Vec::new()); }
    if status == 401 { return Err("No subtitle key".to_string()); }
    if status == 403 { return Err("That subtitle key was rejected".to_string()); }
    if !resp.status().is_success() {
        return Err(format!("Subtitle service responded with {status}"));
    }
    let data: Value = resp.json().await.map_err(|_| "Invalid subtitle data".to_string())?;
    let mut out = Vec::new();
    if let Some(rows) = data.as_array() {
        for row in rows {
            let link = match s(row, "url") { Some(u) => u, None => continue };
            let fmt = s(row, "format").unwrap_or_default().to_lowercase();
            if !fmt.is_empty() && fmt != "srt" && fmt != "vtt" { continue; }
            // On-the-fly AI translations are not files on the site and
            // cannot be attached as a track.
            if row.get("ai").and_then(|v| v.as_bool()).unwrap_or(false) { continue; }
            out.push(SubtitleHit {
                source: Some("wyzie".to_string()),
                file_id: 0,
                language: iso.to_string(),
                release: s(row, "release").or_else(|| s(row, "fileName")),
                downloads: row.get("downloadCount").and_then(|v| v.as_i64()).unwrap_or(0),
                download_url: Some(link),
                encoding: s(row, "encoding"),
            });
        }
    }
    // The service already answers best first (real files above machine
    // translations); keep that order and cap the list.
    out.truncate(240); // v1.8.123 rule 2: every track; 60 still truncated en 3/44 films
    Ok(out)
}

#[tauri::command]
async fn download_subtitle_wyzie(url: String, encoding: Option<String>) -> Result<String, String> {
    // The result link carries its own encrypted token and opens only
    // its own file; the user's key never appears in it.
    if !url.starts_with("https://sub.wyzie.io/") {
        return Err("Invalid subtitle link".to_string());
    }
    fetch_subtitle_text(&url, encoding.as_deref()).await
}

fn decode_subtitle_text(raw: &[u8], encoding: Option<&str>) -> String {
    let enc_name = encoding.unwrap_or_default().to_uppercase();
    // Arabic legacy encodings first: ISO-8859-6 used to fall into
    // the generic ISO -> Windows-1252 branch and render as symbols.
    if enc_name.contains("8859-6") || enc_name.contains("88596") {
        encoding_rs::ISO_8859_6.decode(raw).0.into_owned()
    } else if enc_name.contains("1256") {
        encoding_rs::WINDOWS_1256.decode(raw).0.into_owned()
    } else if enc_name.contains("1252") || enc_name.contains("ISO") {
        encoding_rs::WINDOWS_1252.decode(raw).0.into_owned()
    } else {
        String::from_utf8_lossy(raw).into_owned()
    }
}

// ---------- mivo-stream proxy ----------
// Extracted streams usually sit behind CDN Referer checks and CORS,
// so hls.js/<video> cannot fetch them directly from the app origin.
// The frontend plays them as http://mivo-stream.localhost/?u=<stream>
// &r=<referer> (Windows custom-protocol form); this handler replays
// the request in Rust with browser headers + Referer, forwards Range
// for mp4 seeking, and rewrites HLS playlists so segments, variant
// playlists and keys also come through the proxy.

/// The webview's front door: a Tauri custom scheme, which exists only
/// inside WebView2 and cannot be resolved by anything else on the machine.
const SCHEME_BASE: &str = "http://mivo-stream.localhost";

fn proxy_url(stream: &str, referer: &str) -> String {
    proxy_url_h(stream, referer, &Default::default(), None)
}
fn proxy_url_h(stream: &str, referer: &str,
    headers: &std::collections::BTreeMap<String, String>,
    session_id: Option<&str>) -> String {
    proxy_url_b(stream, referer, headers, session_id, SCHEME_BASE)
}
/// The same URL against a named front door. A playlist served through the
/// loopback listener must name the loopback in its children: the base is a
/// parameter and not a constant for exactly that reason.
fn proxy_url_b(stream: &str, referer: &str,
    headers: &std::collections::BTreeMap<String, String>,
    session_id: Option<&str>, base: &str) -> String {
    let mut out = format!(
        "{base}/?u={}&r={}",
        url_encode(stream), url_encode(referer));
    let clean = sanitize_stream_headers(headers);
    if !clean.is_empty() {
        out.push_str(&format!("&h={}",
            url_encode(&serde_json::to_string(&clean)
                .unwrap_or_default())));
    }
    // Only the opaque id rides the local proxy URL; the cookies
    // themselves stay in the Rust jar (v1.8.16).
    if let Some(sid) = session_id.filter(|v| valid_session_id(v)) {
        out.push_str(&format!("&sid={}", url_encode(sid)));
    }
    out
}

fn rewrite_playlist(text: &str, playlist_url: &str, referer: &str) -> String {
    rewrite_playlist_h(text, playlist_url, referer, &Default::default(), None)
}
fn rewrite_playlist_h(text: &str, playlist_url: &str, referer: &str,
    headers: &std::collections::BTreeMap<String, String>,
    session_id: Option<&str>) -> String {
    rewrite_playlist_b(text, playlist_url, referer, headers, session_id, SCHEME_BASE)
}
fn rewrite_playlist_b(text: &str, playlist_url: &str, referer: &str,
    headers: &std::collections::BTreeMap<String, String>,
    session_id: Option<&str>, base: &str) -> String {
    let mut out = String::with_capacity(text.len() + 1024);
    // Buffer #EXTINF so ad segments (ad-host/preroll URLs) can be
    // dropped together with their duration line.
    let mut pending_extinf: Option<String> = None;
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            out.push('\n');
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix('#') {
            // #EXT-X-KEY / #EXT-X-MAP carry URI="..." attributes.
            if rest.contains("URI=\"") {
                let mut rebuilt = String::from("#");
                let mut rest = rest;
                while let Some(i) = rest.find("URI=\"") {
                    rebuilt.push_str(&rest[..i + 5]);
                    let after = &rest[i + 5..];
                    match after.find('"') {
                        Some(j) => {
                            let uri = &after[..j];
                            if let Some(abs) = absolutize(playlist_url, uri) {
                                rebuilt.push_str(&proxy_url_b(&abs, referer, headers, session_id, base));
                            } else {
                                rebuilt.push_str(uri);
                            }
                            rebuilt.push('"');
                            rest = &after[j + 1..];
                        }
                        None => {
                            rebuilt.push_str(after);
                            rest = "";
                        }
                    }
                }
                rebuilt.push_str(rest);
                out.push_str(&rebuilt);
            } else if rest.starts_with("EXTINF") {
                pending_extinf = Some(trimmed.to_string());
                continue;
            } else {
                out.push_str(trimmed);
            }
            out.push('\n');
            continue;
        }
        let abs = absolutize(playlist_url, trimmed);
        if abs.as_deref().map(is_ad_url).unwrap_or(false) {
            pending_extinf = None;
            continue;
        }
        if let Some(extinf) = pending_extinf.take() {
            out.push_str(&extinf);
            out.push('\n');
        }
        match abs {
            Some(abs) => out.push_str(&proxy_url_b(&abs, referer, headers, session_id, base)),
            None => out.push_str(trimmed),
        }
        out.push('\n');
    }
    out
}

fn query_param(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return Some(pct_decode(&v.replace('+', "%20")));
            }
        }
    }
    None
}

// One pooled client for every proxied segment/range request:
// keep-alive connections to the CDN instead of a fresh TLS
// handshake per segment (the main seek-buffering cost).
fn proxy_client() -> &'static reqwest::Client {
    // Manual redirects (v1.8.16): every hop's Set-Cookie must land
    // in the provider jar and the next hop must replay only the
    // cookies scoped to its own host.
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            // No total-request timeout: a slow-but-alive segment
            // must not die at 30s. proxy_fetch_h bounds header and
            // per-chunk idle time instead (v1.8.21).
            .connect_timeout(Duration::from_secs(8))
            .pool_max_idle_per_host(16)
            .pool_idle_timeout(Duration::from_secs(90))
            .tcp_keepalive(Duration::from_secs(30))
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36")
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

// Parse "bytes=start-end" / "bytes=start-" / "bytes=-suffix".
pub(crate) fn parse_range(range: &str, total: usize) -> Option<(usize, usize)> {
    let spec = range.trim().strip_prefix("bytes=")?;
    let (a, b) = spec.split_once('-')?;
    if total == 0 {
        return None;
    }
    if a.is_empty() {
        let suffix: usize = b.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        return Some((total.saturating_sub(suffix), total - 1));
    }
    let start: usize = a.parse().ok()?;
    if start >= total {
        return None;
    }
    let end = if b.is_empty() {
        total - 1
    } else {
        b.parse::<usize>().ok()?.min(total - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

/// How long the proxy waits for upstream response HEADERS. The player's
/// startup floor is 7s (orchestrator stallTimeoutMs), so waiting 15s meant a
/// slow or hung CDN could only ever be reported as a player stall with no
/// status at all: the app had a 15-second opinion and a 7-second opinion and
/// nobody had put them next to each other. Body and segment reads keep the
/// longer window; this is only the wait for an answer to start.
const UPSTREAM_HEADERS_WAIT: Duration = Duration::from_millis(4500);
const MAX_PLAYLIST_BODY: usize = 4 * 1024 * 1024;
const MAX_SEGMENT_BODY: usize = 64 * 1024 * 1024;
// v1.8.45: a mid-file read is where SEEKING lives. At 1 MB the
// player had to come back for every megabyte: at 5 Mbps that is one
// upstream round trip (TTFB ~0.3s) per 1.6s of video, ~19% of the
// pipe lost to latency and only 1 MB of read-ahead, so a seek could
// not build a buffer and a scrub re-stalled. 4 MB keeps the same
// bounded collection (this was the pre-v1.8.35 value) with a quarter
// of the round trips and 4x the read-ahead. The FIRST window stays
// small: it is what delays the first frame.
const MAX_FILE_WINDOW: usize = 4 * 1024 * 1024;
/// v1.8.24/v1.8.35: the proxy collects a whole window before
/// responding (the Tauri protocol responder takes a Vec), so a
/// multi-MB window on a slow line means NO byte reaches the
/// player until it all landed. His Dec 17 log resumed at 0:18,
/// so the browser range did NOT start at 0 and every attempt
/// waited on a collected 4 MB window, died stall-timeout at
/// ~4.0s, then emitted `playing` as a stale event. Windows are
/// now 512 KB first / 1 MB after, and the upstream request
/// itself is bounded to the window (below) instead of asking
/// for the whole file and dropping the connection mid-body.
const MAX_FIRST_WINDOW: usize = 512 * 1024;

/// First-frame window policy: progressive files (MP4/WebM/MOV)
/// return at most 4 MB per response as a correct bounded 206, so
/// WebView2 never waits for a 64 MB proxy collection before the
/// first frame. HLS segments stay whole (hls.js expects complete
/// segments) under the larger segment cap.
fn proxy_body_cap(stream: &str, content_type: &str, looks_playlist: bool,
    range_start: Option<usize>) -> usize {
    if looks_playlist {
        return MAX_PLAYLIST_BODY;
    }
    let path = stream.split(['?', '#']).next().unwrap_or(stream).to_lowercase();
    let ct = content_type.to_lowercase();
    // HLS media segments stay whole: hls.js expects a complete
    // segment, and a truncated one is a decode failure, not a
    // smaller window. (A range request for a segment keeps the
    // segment cap for the same reason.)
    let segment = [".ts", ".m4s", ".aac", ".mp3", ".vtt"]
        .iter().any(|ext| path.ends_with(ext))
        || ct.contains("video/mp2t");
    if segment {
        return MAX_SEGMENT_BODY;
    }
    let progressive = [".mp4", ".m4v", ".webm", ".mov", ".mkv"]
        .iter().any(|ext| path.ends_with(ext))
        || ct.contains("video/mp4") || ct.contains("video/webm")
        || ct.contains("video/quicktime") || ct.contains("video/x-matroska");
    // v1.8.35: a range request is a progressive-file read even
    // when the CDN URL carries no extension and a generic type;
    // it must not collect up to the 64 MB segment cap.
    if progressive || range_start.is_some() {
        if range_start.map(|s| s == 0).unwrap_or(true) {
            MAX_FIRST_WINDOW
        } else {
            MAX_FILE_WINDOW
        }
    } else { MAX_SEGMENT_BODY }
}

/// Bound the UPSTREAM range to one proxy window. Forwarding the
/// browser's open-ended `bytes=N-` made the CDN stream the whole
/// file while we collected 4 MB and dropped the connection;
/// asking for exactly the window keeps the pooled connection
/// reusable and the first byte honest. Suffix ranges and
/// playlists/segments pass through unchanged; a no-range
/// progressive file asks for the first window explicitly so the
/// reply is a bounded 206 with the true total.
fn proxy_request_range(stream: &str, range: Option<&str>) -> Option<String> {
    let path = stream.split(['?', '#']).next().unwrap_or(stream).to_lowercase();
    if path.ends_with(".m3u8")
        || [".ts", ".m4s", ".aac", ".mp3", ".vtt"]
            .iter().any(|ext| path.ends_with(ext)) {
        return range.map(|r| r.to_string());
    }
    let Some(r) = range else {
        let progressive = [".mp4", ".m4v", ".webm", ".mov", ".mkv"]
            .iter().any(|ext| path.ends_with(ext));
        return progressive.then(|| format!("bytes=0-{}", MAX_FIRST_WINDOW - 1));
    };
    let Some(spec) = r.trim().strip_prefix("bytes=") else {
        return Some(r.to_string());
    };
    let Some((a, b)) = spec.split_once('-') else {
        return Some(r.to_string());
    };
    let Ok(start) = a.parse::<usize>() else {
        return Some(r.to_string()); // suffix range: leave it
    };
    let cap = if start == 0 { MAX_FIRST_WINDOW } else { MAX_FILE_WINDOW };
    let mut end = start + cap - 1;
    if let Ok(want) = b.parse::<usize>() {
        end = end.min(want);
    }
    if end < start {
        return Some(r.to_string());
    }
    Some(format!("bytes={start}-{end}"))
}

// v1.7.2: his log died unsupported-format on a direct stream
// through this proxy. CDNs often serve real MP4/WebM bytes as
// application/octet-stream or text/html, and WebView2 then
// refuses a playable file. Sniff magic bytes (extension as
// fallback for mid-file range slices) and only override a
// generic/missing upstream type — a real video/* type wins.
/// Media magic only, no extension: the bytes themselves.
fn sniff_media_magic(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        return Some(if &bytes[8..11] == b"qt " {
            "video/quicktime"
        } else {
            "video/mp4"
        });
    }
    if bytes.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) {
        return Some("video/webm"); // EBML: WebM/Matroska
    }
    if bytes.starts_with(b"OggS") {
        return Some("video/ogg");
    }
    // MPEG-TS: sync byte at every 188-byte packet boundary. Some
    // CDNs serve these segments as image/jpeg from a .jpg path;
    // the header and the extension both lie, the bytes do not.
    if bytes.len() > 376 && bytes[0] == 0x47 && bytes[188] == 0x47
        && bytes[376] == 0x47 {
        return Some("video/mp2t");
    }
    None
}
fn sniff_media_type(bytes: &[u8], stream: &str) -> Option<&'static str> {
    if let Some(magic) = sniff_media_magic(bytes) {
        return Some(magic);
    }
    let path = stream.split(['?', '#']).next().unwrap_or(stream)
        .to_lowercase();
    for (ext, ct) in [(".mp4", "video/mp4"), (".m4v", "video/mp4"),
        (".webm", "video/webm"), (".mkv", "video/webm"),
        (".mov", "video/quicktime"), (".ts", "video/mp2t")] {
        if path.ends_with(ext) { return Some(ct); }
    }
    None
}
// v1.8.4: an HTML/JSON error page served for a .mp4/.m3u8 URL
// must never be dressed up as video by the extension fallback --
// that is exactly how his TopCinema/Aniworld/Anikage attempts
// died as misleading unsupported-format. Classify the body;
// media magic bytes always win over a lying Content-Type.
fn classify_proxy_body(bytes: &[u8]) -> Option<&'static str> {
    // Empty body is never media, whatever the MIME type claimed.
    if bytes.is_empty() { return Some("invalid-response"); }
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" { return None; }
    if bytes.starts_with(&[0x1A, 0x45, 0xDF, 0xA3])
        || bytes.starts_with(b"OggS") {
        return None;
    }
    if bytes.starts_with(b"#EXTM3U") {
        // A bare header with no variant/segment is a malformed
        // manifest, not a playable playlist (v1.8.9).
        let text = String::from_utf8_lossy(bytes);
        let lines: Vec<&str> = text.lines().map(str::trim)
            .filter(|l| !l.is_empty()).collect();
        if lines.len() <= 1 { return Some("unsupported-manifest"); }
        return None;
    }
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(512)]);
    let t = head.trim_start_matches('\u{feff}').trim_start()
        .to_ascii_lowercase();
    if t.starts_with("<!doctype html") || t.starts_with("<html") {
        return Some("html-response");
    }
    if t.starts_with('{') || t.starts_with('[') {
        return Some("invalid-response");
    }
    // XML error bodies (S3/GCS AccessDenied) and image error/ad
    // bodies are not media; delivered as bytes they stall instead
    // of failing over honestly.
    // An XML declaration alone is not an error body: every DASH
    // manifest carries one and must reach the <mpd branch below.
    // Test the root element, not the body: a manifest mentioning
    // <error in a comment or title is still a manifest.
    let mut xml_root = t.as_str();
    if let Some(rest) = xml_root.strip_prefix("<?xml") {
        match rest.split_once("?>") {
            Some((_, after)) => xml_root = after.trim_start(),
            // Unterminated declaration in the head: not media.
            None => return Some("invalid-response"),
        }
    }
    if let Some(rest) = xml_root.strip_prefix("<!doctype") {
        xml_root = rest.split_once('>')
            .map_or("", |(_, after)| after.trim_start());
    }
    while let Some(rest) = xml_root.strip_prefix("<!--") {
        xml_root = rest.split_once("-->")
            .map_or("", |(_, after)| after.trim_start());
    }
    if xml_root.strip_prefix("<error").is_some_and(|rest| {
        rest.starts_with(['>', ' ', '\t', '\r', '\n', '/'])
    }) {
        return Some("invalid-response");
    }
    if bytes.starts_with(&[0x89, b'P', b'N', b'G'])
        || bytes.starts_with(&[0xFF, 0xD8, 0xFF])
        || bytes.starts_with(b"GIF8")
        || (bytes.len() >= 12 && &bytes[0..4] == b"RIFF"
            && &bytes[8..12] == b"WEBP") {
        return Some("invalid-response");
    }
    // DASH: no DASH engine in this player, so an MPD (valid or
    // malformed) is unsupported-manifest, never dressed as video.
    if t.contains("<mpd") {
        return Some("unsupported-manifest");
    }
    None
}
/// Why a body fetched for a playlist URL is NOT an HLS manifest,
/// or None when it really is one. A .m3u8 path proves nothing: a
/// CDN that rejects the Referer answers 200 text/html (a whole
/// web page), and dressing that up as application/vnd.apple.
/// mpegurl handed hls.js a manifestParsingError with no usable
/// log line (AniWatch/Overgeared, 2026-12-21). Body evidence
/// decides, exactly like classify_proxy_body for media files.
fn manifest_reject_category(bytes: &[u8]) -> Option<&'static str> {
    let mut head = bytes;
    if head.starts_with(&[0xEF, 0xBB, 0xBF]) {
        head = &head[3..];
    }
    while matches!(head.first(), Some(b' ' | b'\t' | b'\r' | b'\n')) {
        head = &head[1..];
    }
    if head.starts_with(b"#EXTM3U") {
        // Real header; a bare one with no variant/segment is
        // still unsupported-manifest via the classifier.
        return classify_proxy_body(bytes);
    }
    Some(classify_proxy_body(bytes).unwrap_or("unsupported-manifest"))
}
fn proxy_reject_category(bytes: &[u8], content_type: &str) -> Option<&'static str> {
    // Real media magic wins over a lying JSON/HTML Content-Type.
    let media_magic = (bytes.len() >= 12 && &bytes[4..8] == b"ftyp")
        || bytes.starts_with(&[0x1A, 0x45, 0xDF, 0xA3])
        || bytes.starts_with(b"OggS") || bytes.starts_with(b"#EXTM3U")
        || bytes.first() == Some(&0x47) || bytes.starts_with(b"ID3");
    if media_magic { return classify_proxy_body(bytes); }
    classify_proxy_body(bytes).or_else(|| {
        let ct = content_type.to_ascii_lowercase();
        if ct.contains("application/json") || ct.contains("text/html") {
            Some("invalid-response")
        } else { None }
    })
}
/// Range slices from mid-file are not file heads: a seek landing
/// on a '{' byte is media, not a JSON error page. Only classify
/// bodies that start at offset 0 (or unknown/suffix treated as 0
/// only when the caller cannot prove otherwise).
fn proxy_reject_category_at(bytes: &[u8], content_type: &str,
    range_start: Option<u64>) -> Option<&'static str> {
    match range_start {
        Some(n) if n > 0 => {
            if bytes.is_empty() { Some("invalid-response") } else { None }
        }
        _ => proxy_reject_category(bytes, content_type),
    }
}
fn effective_media_type<'a>(upstream: &'a str, bytes: &[u8],
    stream: &str) -> Option<&'a str> {
    let ct = upstream.trim().to_lowercase();
    let generic = ct.is_empty() || ct.contains("octet-stream")
        || ct.contains("text/html") || ct.contains("text/plain")
        || ct.contains("binary");
    // Body evidence beats a lying specific type too: an empty or
    // HTML body labelled mpegurl/video is classified, not played.
    if let Some(cat) = classify_proxy_body(bytes) {
        return Some(if cat == "html-response" {
            "text/html"
        } else if cat == "unsupported-manifest"
            || cat == "invalid-response" && bytes.is_empty() {
            "text/plain"
        } else {
            "application/json"
        });
    }
    // Media magic beats a lying non-video type (image/jpeg on an
    // MPEG-TS segment): only a real video/playlist type from
    // upstream outranks the bytes.
    if !ct.starts_with("video/") && !ct.contains("mpegurl") {
        if let Some(magic) = sniff_media_magic(bytes) {
            return Some(magic);
        }
    }
    if generic {
        if let Some(sniffed) = sniff_media_type(bytes, stream) {
            return Some(sniffed);
        }
    }
    if upstream.is_empty() { None } else { Some(upstream) }
}

async fn proxy_fetch(
    stream: &str,
    referer: &str,
    range: Option<String>,
) -> Result<(u16, Vec<(String, String)>, Vec<u8>), String> {
    proxy_fetch_h(stream, referer, range, &Default::default(), None, SCHEME_BASE).await
}
/// `base` is the front door this request arrived on, and every URL the reply
/// contains names it again. The custom scheme and the loopback listener are
/// the same handler with different bases.
pub(crate) async fn proxy_fetch_h(
    stream: &str,
    referer: &str,
    range: Option<String>,
    stream_headers: &std::collections::BTreeMap<String, String>,
    session_id: Option<&str>,
    base: &str,
) -> Result<(u16, Vec<(String, String)>, Vec<u8>), String> {
    // Stream URLs come from providers, not the user: public hosts
    // only (no loopback/private SSRF through the local protocol).
    if !is_public_http_url(stream) {
        return Err("bad stream url".to_string());
    }
    // Every line below is timed: "the player stalled" is not a diagnosis,
    // and the elapsed time separates a dead host from a refusal.
    let t0 = std::time::Instant::now();
    let mut current = stream.to_string();
    let upstream_range = proxy_request_range(stream, range.as_deref());
    let mut hops = 0usize;
    let declared = sanitize_stream_headers(stream_headers);
    let mut resp = loop {
        let mut req = proxy_client()
            .get(&current)
            // Browser-shaped egress (v1.8.159): Cloudflare's managed
            // challenge looks past the IP at what the client says it
            // is. A desktop UA with no Sec-Fetch-* headers and no
            // browser Accept reads as a script; these are the headers
            // a Chrome media request sends, and they are free and
            // local - nothing here changes the network path.
            .header("Accept", "*/*")
            .header("Sec-Fetch-Dest", "video")
            .header("Sec-Fetch-Mode", "no-cors")
            .header("Sec-Fetch-Site", "cross-site")
            .header("Sec-CH-UA", "\"Chromium\";v=\"120\", \"Google Chrome\";v=\"120\"")
            .header("Sec-CH-UA-Mobile", "?0")
            .header("Sec-CH-UA-Platform", "\"Windows\"");
        // Defaults only where the stream declared nothing:
        // reqwest's header() APPENDS, so setting a default and
        // then the declared value sends both, and a CDN that
        // checks Origin (Miruro/ultracloud) reads the wrong one
        // and 403s. One header, the declared one.
        if !declared.contains_key("User-Agent") {
            req = req.header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) \
AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36");
        }
        if !declared.contains_key("Accept-Language") {
            req = req.header("Accept-Language",
                "ar-EG,ar;q=0.9,en-US;q=0.8,en;q=0.7");
        }
        if !referer.is_empty() && is_public_http_url(referer) {
            if !declared.contains_key("Referer") {
                req = req.header("Referer", referer);
            }
            if !declared.contains_key("Origin") {
                // Origin matching the referer page, as a browser
                // would send -- only when the page declared none.
                let scheme = if referer.starts_with("http://") { "http" } else { "https" };
                req = req.header("Origin",
                    format!("{scheme}://{}", host_of(referer)));
            }
        }
        for (name, value) in &declared {
            req = req.header(name.as_str(), value.as_str());
        }
        // Session jar: cookies/secret headers replay only where
        // their scope matches this hop's URL (v1.8.16).
        req = apply_session_id_to_request(req, session_id, &current);
        if let Some(r) = upstream_range.as_deref() {
            req = req.header("Range", r);
        }
        // The answer has to arrive before the player's own patience runs
        // out, or the player reports a stall and the proxy's explanation
        // lands after the app has moved on. A 504 is something the player
        // can attribute and fall through from.
        let resp = match tokio::time::timeout(UPSTREAM_HEADERS_WAIT,
            req.send()).await {
            Ok(Ok(r)) => r,
            Ok(Err(e)) => return Err(format!("{e} after {}ms",
                t0.elapsed().as_millis())),
            Err(_) => {
                log_line("proxy", &format!(
                    "proxy-fail host={} err=no-upstream-headers status=504 \
                     wait_ms={} elapsed_ms={}",
                    host_of(&current), UPSTREAM_HEADERS_WAIT.as_millis(),
                    t0.elapsed().as_millis()));
                return Ok((504, vec![
                    ("Content-Type".to_string(), "text/plain".to_string()),
                    ("Access-Control-Allow-Origin".to_string(), "*".to_string()),
                    ("X-Mivo-Failure".to_string(),
                     "upstream-headers-timeout".to_string()),
                ], b"upstream did not answer in time".to_vec()));
            }
        };
        capture_set_cookies_for_session_id(session_id,
            resp.url().as_str(), resp.headers());
        if matches!(resp.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
            if let Some(location) = resp.headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| absolutize(resp.url().as_str(), v))
                .filter(|v| is_public_http_url(v)) {
                hops += 1;
                if hops > 10 {
                    return Err("too many stream redirects".to_string());
                }
                current = location;
                continue;
            }
        }
        break resp;
    };
    // Relative playlist entries and classification resolve against
    // the final URL after redirects, not the pre-redirect one.
    let stream = current.as_str();
    let status = resp.status().as_u16();
    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let content_range = resp
        .headers()
        .get("content-range")
        .and_then(|v| v.to_str().ok())
        .map(|v| v.to_string());
    let total_len = resp.content_length().map(|n| n as usize);
    // Every upstream answer, in one line: host, status, the length it
    // declared, whether a range was asked for, and how long it took. His
    // 24 Dec paste had five stalled plays and not one line about what the
    // proxy actually got back.
    log_line("proxy", &format!(
        "proxy-up host={} status={status} content-type={} len={} range={} elapsed_ms={}",
        host_of(stream),
        if content_type.is_empty() { "-" } else { content_type.as_str() },
        total_len.map(|n| n.to_string()).unwrap_or_else(|| "-".to_string()),
        if range.is_some() { "yes" } else { "no" },
        t0.elapsed().as_millis()));
    // Path only: a signed query mentioning .m3u8 must not turn a
    // media file into a playlist (or vice versa).
    let stream_path = stream.split(['?', '#']).next().unwrap_or(stream)
        .to_lowercase();
    let looks_playlist = stream_path.contains(".m3u8")
        || content_type.contains("mpegurl");
    // A playlist the CDN refuses is the whole cause of a failed play,
    // and until now only the engine knew the status (one bare
    // manifestLoadError). Say it here, where the request is.
    if looks_playlist && status >= 400 {
        log_line("proxy", &format!("proxy-status host={} status={status} content-type={}",
            host_of(stream), if content_type.is_empty() { "-" } else { content_type.as_str() }));
    }
    let mut headers = vec![
        ("Access-Control-Allow-Origin".to_string(), "*".to_string()),
        // Segments are immutable: let WebView2 cache them so seeking
        // back into buffered territory is instant.
        //
        // Playlists are the one deliberate exception to no-store. The
        // press is supposed to cost nothing, and a manifest that cannot
        // be reused cannot be warmed on the details page, so it was
        // being fetched again at the press, through the proxy, on the
        // one path the owner is timing. The lifetime is 15s on purpose:
        // candidateExpired() already treats a URL within 30s of its
        // expiry as dead, so a manifest this cache is allowed to serve
        // can never be one the app would have refused. Past 15s the
        // browser asks again and this handler fetches fresh, so a stale
        // manifest falls back to a real request rather than into a
        // broken play.
        // A refusal must never be cached: WebView2 would replay
        // the 403/502 on retry even after a session cookie is
        // minted or the candidate is re-hunted.
        ("Cache-Control".to_string(), if status >= 400 {
            "no-store".to_string()
        } else if looks_playlist {
            "private, max-age=15".to_string()
        } else {
            "private, max-age=3600".to_string()
        }),
        ("Accept-Ranges".to_string(), "bytes".to_string()),
    ];
    // Bounded reads: the Tauri protocol responder takes a
    // Vec<u8>, so memory is bounded by what we collect, never by
    // the whole media file. Playlists cap at 4 MB and never
    // truncate; HLS segments stay whole under 64 MB; progressive
    // MP4/WebM returns a 4 MB first-frame window as bounded 206
    // (the player ranges for the rest itself).
    let range_start = range.as_deref().and_then(|r| {
        r.trim().strip_prefix("bytes=")
            .and_then(|s| s.split('-').next())
            .and_then(|s| s.parse::<usize>().ok())
    });
    let body_cap = proxy_body_cap(stream, &content_type, looks_playlist,
        range_start);
    // Upstream ignored our Range (200 full body): slice locally and
    // answer 206, otherwise every mp4 seek re-downloads from zero
    // and the player stalls. Unsatisfiable range -> real 416.
    if status == 200 && !looks_playlist {
        if let (Some(r), Some(total)) = (range.as_deref(), total_len) {
            match parse_range(r, total) {
                Some((start, end)) if start > 0 || end + 1 < total => {
                    // Upstream ignored Range: slicing locally means
                    // downloading and discarding everything before
                    // `start`. Cap that waste; a far seek on a
                    // no-Range source fails over instead of burning
                    // hundreds of MB (v1.8.21).
                    if start > 16 * 1024 * 1024 {
                        for h in headers.iter_mut() {
                            if h.0 == "Cache-Control" { h.1 = "no-store".to_string(); }
                        }
                        headers.push(("X-Mivo-Failure".to_string(),
                            "range-unsupported".to_string()));
                        headers.push(("Content-Length".to_string(),
                            "0".to_string()));
                        return Ok((503, headers, Vec::new()));
                    }
                    let end = end.min(start + body_cap - 1);
                    let mut slice: Vec<u8> = Vec::with_capacity(end - start + 1);
                    let mut seen: usize = 0;
                    while seen <= end {
                        let Some(chunk) = tokio::time::timeout(
                            Duration::from_secs(15), resp.chunk()).await
                            .map_err(|_| "stream segment timed out"
                                .to_string())?
                            .map_err(|e| e.to_string())? else { break };
                        let chunk_start = seen;
                        seen += chunk.len();
                        if seen <= start { continue; }
                        let from = start.saturating_sub(chunk_start);
                        let to = (end + 1).saturating_sub(chunk_start).min(chunk.len());
                        if to > from { slice.extend_from_slice(&chunk[from..to]); }
                    }
                    if let Some(cat) = proxy_reject_category_at(&slice, &content_type, Some(start as u64)) {
                        let provider = session_id
                            .and_then(provider_for_session_id)
                            .unwrap_or_else(|| "-".to_string());
                        log_line("proxy", &format!(
                            "extract-fail provider={} host={} status={status} \
                             content-type={} bytes={} code={cat} reason=non-media-body stage=proxy",
                            provider.replace(' ', "-"), host_of(stream),
                            if content_type.is_empty() { "-" } else { &content_type },
                            slice.len()));
                        headers.push(("X-Mivo-Failure".to_string(), cat.to_string()));
                        headers.push(("Content-Type".to_string(), "text/plain".to_string()));
                        headers.push(("Content-Length".to_string(), "0".to_string()));
                        for h in headers.iter_mut() {
                            if h.0 == "Cache-Control" { h.1 = "no-store".to_string(); }
                        }
                        return Ok((502, headers, Vec::new()));
                    }
                    if let Some(ct) = effective_media_type(
                        &content_type, &slice, stream) {
                        headers.push(("Content-Type".to_string(),
                            ct.to_string()));
                    }
                    headers.push(("Content-Range".to_string(),
                        format!("bytes {start}-{end}/{total}")));
                    headers.push(("Content-Length".to_string(), slice.len().to_string()));
                    return Ok((206, headers, slice));
                }
                None => {
                    headers.push(("Content-Range".to_string(),
                        format!("bytes */{total}")));
                    headers.push(("Content-Length".to_string(), "0".to_string()));
                    return Ok((416, headers, Vec::new()));
                }
                _ => {}
            }
        }
    }
    let cap = body_cap;
    let mut bytes: Vec<u8> = Vec::new();
    let mut truncated = false;
    while let Some(chunk) = tokio::time::timeout(
        Duration::from_secs(15), resp.chunk()).await
        .map_err(|_| "stream segment timed out".to_string())?
        .map_err(|e| e.to_string())? {
        if bytes.len() + chunk.len() > cap {
            // Media: keep a bounded window and answer a shorter
            // 206 below; the player requests the next range itself.
            // Playlists must never truncate (corrupt manifest).
            if looks_playlist {
                return Err("stream response too large".to_string());
            }
            let keep = cap - bytes.len();
            bytes.extend_from_slice(&chunk[..keep]);
            truncated = true;
            break;
        }
        bytes.extend_from_slice(&chunk);
    }
    // What actually arrived: a 200 with 4 KB of HTML and a 200 with a
    // segment look identical to the player, and only one of them can play.
    log_line("proxy", &format!(
        "proxy-body host={} status={status} bytes={} truncated={} elapsed_ms={}",
        host_of(stream), bytes.len(), if truncated { "yes" } else { "no" },
        t0.elapsed().as_millis()));
    // HTML/JSON/binary for a .m3u8 URL is never a playlist, however
    // the path or Content-Type labels it: fail honestly here with
    // a full log line instead of manifestParsingError in hls.js.
    // A binary segment mislabelled mpegurl (no .m3u8 path, body
    // classifies as media) still passes through below untouched.
    if looks_playlist && status < 400 {
        if let Some(cat) = manifest_reject_category(&bytes) {
            if stream_path.contains(".m3u8")
                || classify_proxy_body(&bytes).is_some() {
                let code = if cat == "html-response" {
                    "wrong-referer-html-manifest"
                } else { cat };
                let provider = session_id
                    .and_then(provider_for_session_id)
                    .unwrap_or_else(|| "-".to_string());
                log_line("proxy", &format!(
                    "extract-fail provider={} host={} status={status} \
                     code={code} reason={cat} stage=manifest bytes={}",
                    provider.replace(' ', "-"), host_of(stream),
                    bytes.len()));
                headers.push(("X-Mivo-Failure".to_string(),
                    cat.to_string()));
                headers.push(("Content-Type".to_string(),
                    "text/plain".to_string()));
                headers.push(("Content-Length".to_string(),
                    "0".to_string()));
                for h in headers.iter_mut() {
                    if h.0 == "Cache-Control" { h.1 = "no-store".to_string(); }
                }
                return Ok((502, headers, Vec::new()));
            }
        }
    }
    let is_playlist = manifest_reject_category(&bytes).is_none();
    if is_playlist && status < 400 {
        let text = String::from_utf8_lossy(&bytes);
        let rewritten = rewrite_playlist_b(&text, stream, referer,
            stream_headers, session_id, base);
        headers.push((
            "Content-Type".to_string(),
            "application/vnd.apple.mpegurl".to_string(),
        ));
        return Ok((status, headers, rewritten.into_bytes()));
    }
    if status < 400 {
        if let Some(cat) = proxy_reject_category_at(&bytes, &content_type, range_start.map(|n| n as u64)) {
            // Non-media (JSON/HTML/error body) is never delivered
            // to the player as 206 application/json: reject here
            // so the candidate is skipped with a full log line.
            let provider = session_id
                .and_then(provider_for_session_id)
                .unwrap_or_else(|| "-".to_string());
            log_line("proxy", &format!(
                "extract-fail provider={} host={} status={status} \
                 content-type={} bytes={} code={cat} reason=non-media-body stage=proxy",
                provider.replace(' ', "-"), host_of(stream),
                if content_type.is_empty() { "-" } else { &content_type },
                bytes.len()));
            headers.push(("X-Mivo-Failure".to_string(), cat.to_string()));
            headers.push(("Content-Type".to_string(), "text/plain".to_string()));
            headers.push(("Content-Length".to_string(), "0".to_string()));
            for h in headers.iter_mut() {
                if h.0 == "Cache-Control" { h.1 = "no-store".to_string(); }
            }
            return Ok((502, headers, Vec::new()));
        }
    }
    if let Some(ct) = effective_media_type(&content_type, &bytes, stream) {
        headers.push(("Content-Type".to_string(), ct.to_string()));
    }
    if truncated {
        // Rewrite as a bounded 206 window when the true total is
        // known (upstream Content-Range, or Content-Length on 200).
        let window: Option<(usize, usize)> = content_range.as_deref()
            .and_then(|cr| {
                let (span, total) = cr.strip_prefix("bytes ")?.split_once('/')?;
                let start: usize = span.split('-').next()?.parse().ok()?;
                Some((start, total.parse::<usize>().ok()?))
            })
            .or_else(|| total_len.map(|t| (0, t)));
        if let Some((start, total)) = window {
            if total > start {
                let end = (start + bytes.len()).min(total) - 1;
                headers.push(("Content-Range".to_string(),
                    format!("bytes {start}-{end}/{total}")));
                headers.push(("Content-Length".to_string(), bytes.len().to_string()));
                return Ok((206, headers, bytes));
            }
        }
        // Chunked upstream with no known total: still a bounded
        // 206 window (Content-Range with unknown total), never an
        // error the player cannot recover from.
        if !bytes.is_empty() {
            let start = content_range.as_deref()
                .and_then(|cr| cr.strip_prefix("bytes "))
                .and_then(|span| span.split('-').next())
                .and_then(|s| s.parse::<usize>().ok())
                .or(range_start).unwrap_or(0);
            let end = start + bytes.len() - 1;
            headers.push(("Content-Range".to_string(),
                format!("bytes {start}-{end}/*")));
            headers.push(("Content-Length".to_string(),
                bytes.len().to_string()));
            return Ok((206, headers, bytes));
        }
        return Err("stream response too large".to_string());
    }
    if let Some(cr) = content_range {
        headers.push(("Content-Range".to_string(), cr));
    }
    headers.push(("Content-Length".to_string(), bytes.len().to_string()));
    Ok((status, headers, bytes))
}

#[tauri::command]
fn boot_args() -> Vec<String> {
    // Launch arguments, used by the play proof (--proof=<type>:<id>[:<season>:<episode>])
    // so a proof run names its title instead of being clicked into place.
    // Inert when the flag is absent: nothing else reads this.
    std::env::args().collect()
}

#[tauri::command]
fn app_info() -> AppInfo {
    let (gpu_preference, gpu_effective, gpu_fallback) = gpu_runtime_state();
    AppInfo {
        name: "Mivo".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS.to_string(),
        gpu_preference,
        gpu_effective,
        gpu_fallback,
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub download_url: String,
    pub page_url: String,
    pub published_at: String,
    pub source: String,
    pub sha256: String,
}

fn version_parts(v: &str) -> Vec<u64> {
    v.trim().trim_start_matches('v')
        .split(|c: char| !c.is_ascii_digit())
        .filter(|x| !x.is_empty())
        .map(|x| x.parse::<u64>().unwrap_or(0))
        .collect()
}
fn version_newer(latest: &str, current: &str) -> bool {
    let (a, b) = (version_parts(latest), version_parts(current));
    for i in 0..a.len().max(b.len()) {
        let (x, y) = (a.get(i).copied().unwrap_or(0), b.get(i).copied().unwrap_or(0));
        if x != y { return x > y; }
    }
    false
}

/// v1.5.9: why an update request failed, in one word for the log.
/// The 11:17 failure was a bare reqwest string against
/// raw.githubusercontent.com through the shared catalog client
/// (5s total timeout, no retry, single endpoint): one slow or
/// blocked host killed the whole check even though the repository
/// refresh three minutes later worked fine.
fn update_error_category(msg: &str) -> &'static str {
    let m = msg.to_lowercase();
    if m.contains("timed out") || m.contains("timeout") { "timeout" }
    else if m.contains("dns") || m.contains("failed to lookup")
        || m.contains("name or service") { "dns" }
    else if m.contains("tls") || m.contains("ssl")
        || m.contains("certificate") { "tls" }
    else if m.contains("status") || m.contains("http") { "http" }
    else if m.contains("connect") { "connect" }
    else if m.contains("decode") || m.contains("json")
        || m.contains("expected") { "invalid-response" }
    else { "network" }
}

/// One JSON GET with bounded retries. Logs endpoint host, status,
/// duration, category and retry count -- never a full URL with
/// query parameters, never headers or tokens.
async fn update_get_json(
    c: &reqwest::Client, url: &str, accept: &str, attempts: u32,
) -> Result<Value, String> {
    let host = url.split('/').nth(2).unwrap_or("?").to_string();
    let mut last = String::new();
    for attempt in 1..=attempts.max(1) {
        let t0 = std::time::Instant::now();
        let res = c.get(url).header("Accept", accept)
            .header("X-GitHub-Api-Version", "2022-11-28").send().await;
        match res {
            Ok(resp) => {
                let status = resp.status();
                match resp.error_for_status() {
                    Ok(ok) => match ok.json::<Value>().await {
                        Ok(v) => {
                            log_line("update", &format!(
                                "endpoint={host} status={} ms={} retries={}",
                                status.as_u16(), t0.elapsed().as_millis(),
                                attempt - 1));
                            return Ok(v);
                        }
                        Err(e) => last = e.to_string(),
                    },
                    Err(e) => last = format!("http status {status}: {e}"),
                }
            }
            Err(e) => last = e.to_string(),
        }
        log_line("update", &format!(
            "endpoint={host} attempt={attempt}/{attempts} ms={} category={}",
            t0.elapsed().as_millis(), update_error_category(&last)));
        if attempt < attempts {
            tokio::time::sleep(Duration::from_millis(600 * attempt as u64)).await;
        }
    }
    Err(last)
}

/// Check for a newer desktop build on GitHub (public API, no token).
/// Prefers a desktop installer asset (.exe/.msi) on a release; otherwise
/// reads the version on main and points at the latest successful Windows
/// build run, where the installer artifact lives. Uses its own client
/// (the shared catalog client's 5s timeout is tuned for posters, not
/// for a cold GitHub request on a slow line) and falls back across
/// three hosts serving the same version file, so one blocked or slow
/// host no longer fails the check. Failure stays non-blocking: the
/// frontend only logs it and keeps the cached result.
#[tauri::command]
async fn check_update() -> Result<UpdateInfo, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let c = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .connect_timeout(Duration::from_secs(6))
        .user_agent("MivoDesktop-Updater")
        .build().map_err(|e| e.to_string())?;
    // 1) Release with a desktop installer asset.
    if let Ok(list) = update_get_json(&c,
        "https://api.github.com/repos/mo12st/mivo/releases?per_page=20",
        "application/vnd.github+json", 2).await {
        if let Some(releases) = list.as_array() {
            for rel in releases {
                let assets = rel.get("assets").and_then(|a| a.as_array());
                let asset = assets.and_then(|a| a.iter().find(|x| {
                    let n = s(x, "name").unwrap_or_default().to_lowercase();
                    n.ends_with(".exe") && n.contains("mivo")
                }));
                if let Some(asset) = asset {
                    let tag = s(rel, "tag_name").unwrap_or_default();
                    let latest = tag.trim_start_matches('v').to_string();
                    return Ok(UpdateInfo {
                        update_available: version_newer(&latest, &current),
                        current_version: current,
                        latest_version: latest,
                        download_url: s(asset, "browser_download_url").unwrap_or_default(),
                        page_url: s(rel, "html_url").unwrap_or_default(),
                        published_at: s(rel, "published_at").unwrap_or_default(),
                        source: "release".to_string(),
                        sha256: s(asset, "digest").unwrap_or_default()
                            .trim_start_matches("sha256:").to_lowercase(),
                    });
                }
            }
        }
    }
    // 2) Version on main: raw host first, then the API contents
    // endpoint (different host, still fresh), then a CDN mirror as
    // last resort (may lag, so it never outranks the first two).
    let mut conf: Option<Value> = None;
    let mut last_err = String::new();
    for (url, accept) in [
        ("https://raw.githubusercontent.com/mo12st/mivo/main/mivo-desktop/src-tauri/tauri.conf.json",
         "application/json"),
        ("https://api.github.com/repos/mo12st/mivo/contents/mivo-desktop/src-tauri/tauri.conf.json?ref=main",
         "application/vnd.github.raw+json"),
        ("https://cdn.jsdelivr.net/gh/mo12st/mivo@main/mivo-desktop/src-tauri/tauri.conf.json",
         "application/json"),
    ] {
        match update_get_json(&c, url, accept, 2).await {
            Ok(v) if s(&v, "version").is_some() => { conf = Some(v); break; }
            Ok(_) => last_err = "invalid-response: no version field".to_string(),
            Err(e) => last_err = e,
        }
    }
    let conf = conf.ok_or_else(|| format!(
        "update check failed ({}) on all endpoints: {last_err}",
        update_error_category(&last_err)))?;
    let latest = s(&conf, "version").ok_or("No version found on GitHub")?;
    let mut page = "https://github.com/mo12st/mivo/actions/workflows/mivo-desktop-windows.yml".to_string();
    let mut published = String::new();
    let mut download_url = String::new();
    let mut sha256 = String::new();
    // Pin the exact successful run + artifact digest. The old
    // branch-latest nightly URL could change between check and
    // download (and its redirect host was not allowlisted at all:
    // nightly.link -> productionresultssaN.blob.core.windows.net,
    // GitHub Actions' artifact storage; that was the 12:03/12:04
    // "untrusted host" failure). A run-pinned URL plus the digest
    // GitHub publishes for that artifact makes the bytes verifiable.
    if let Ok(v) = update_get_json(&c,
        "https://api.github.com/repos/mo12st/mivo/actions/workflows/mivo-desktop-windows.yml/runs?branch=main&status=success&per_page=5",
        "application/vnd.github+json", 2).await {
        let runs = v.get("workflow_runs").and_then(|r| r.as_array())
            .cloned().unwrap_or_default();
        for run in &runs {
            // Only offer a build whose own version is the version on
            // main; while CI for a newer version is still running,
            // the previous artifact must not pose as that update.
            let title = s(run, "display_title").unwrap_or_default();
            if update_title_version(&title).as_deref() != Some(latest.as_str()) {
                continue;
            }
            let Some(run_id) = run.get("id").and_then(|x| x.as_u64()) else { continue };
            if let Some(u) = s(run, "html_url") { page = u; }
            published = s(run, "created_at").unwrap_or_default();
            let artifacts_url = format!(
                "https://api.github.com/repos/mo12st/mivo/actions/runs/{run_id}/artifacts");
            if let Ok(av) = update_get_json(&c, &artifacts_url,
                "application/vnd.github+json", 2).await {
                if let Some(art) = av.get("artifacts").and_then(|a| a.as_array())
                    .and_then(|a| a.iter().find(|x|
                        s(x, "name").as_deref() == Some("mivo-desktop-windows")
                        && x.get("expired").and_then(|e| e.as_bool()) != Some(true)))
                {
                    sha256 = s(art, "digest").unwrap_or_default()
                        .trim_start_matches("sha256:").to_lowercase();
                    if is_sha256_hex(&sha256) {
                        download_url = format!(
                            "https://nightly.link/mo12st/mivo/actions/runs/{run_id}/mivo-desktop-windows.zip");
                    } else {
                        sha256.clear();
                        log_line("update",
                            "artifact has no usable sha256 digest; download withheld");
                    }
                }
            }
            break;
        }
    }
    Ok(UpdateInfo {
        update_available: version_newer(&latest, &current),
        current_version: current,
        latest_version: latest,
        download_url,
        page_url: page,
        published_at: published,
        source: "build".to_string(),
        sha256,
    })
}


#[derive(Debug, Clone, Serialize)]
pub struct UpdateProgress {
    pub downloaded: u64,
    pub total: u64,
    pub pct: u64,
    pub stage: String,
}

/// Authenticode policy (v1.4.5): a signed installer whose signature
/// is invalid/tampered/untrusted is ALWAYS rejected. Mivo builds
/// are not code-signed yet (no certificate), so an unsigned
/// installer is accepted for now -- rejecting it would kill the
/// in-app updater entirely -- unless MIVO_REQUIRE_SIGNED_UPDATE=1
/// is set, which flips to strict rejection the day signing lands.
fn signature_policy(status: &str, require_signed: bool) -> Result<(), String> {
    match status.trim() {
        "Valid" => Ok(()),
        "NotSigned" if !require_signed => Ok(()),
        "NotSigned" => Err(
            "Update installer is not code-signed".to_string()),
        other => Err(format!(
            "Update installer signature check failed: {other}")),
    }
}

#[cfg(windows)]
fn verify_authenticode(path: &std::path::Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let out = std::process::Command::new("powershell")
        .env("MIVO_INSTALLER_PATH", path)
        .args(["-NoProfile", "-NonInteractive", "-Command",
            "(Get-AuthenticodeSignature -LiteralPath $env:MIVO_INSTALLER_PATH).Status"])
        .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        .output()
        .map_err(|e| format!("Could not verify the installer signature: {e}"))?;
    if !out.status.success() {
        return Err("Could not verify the installer signature".to_string());
    }
    let status = String::from_utf8_lossy(&out.stdout);
    let require_signed = std::env::var("MIVO_REQUIRE_SIGNED_UPDATE")
        .map(|v| v.trim() == "1").unwrap_or(false);
    signature_policy(&status, require_signed)
}
#[cfg(not(windows))]
fn verify_authenticode(_path: &std::path::Path) -> Result<(), String> { Ok(()) }

/// An update installer must be a real Windows PE (MZ header) of
/// plausible size inside the update temp dir, and must pass the
/// Authenticode policy above.
fn verify_installer(path: &std::path::Path) -> Result<(), String> {
    use std::io::Read;
    let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
    if meta.len() < 1_000_000 {
        return Err("Installer looks incomplete".to_string());
    }
    let mut head = [0u8; 2];
    std::fs::File::open(path).map_err(|e| e.to_string())?
        .read_exact(&mut head).map_err(|e| e.to_string())?;
    if &head != b"MZ" {
        return Err("Downloaded update is not a Windows installer".to_string());
    }
    verify_authenticode(path)
}

fn is_sha256_hex(v: &str) -> bool {
    v.len() == 64 && v.chars().all(|c| c.is_ascii_hexdigit())
}

/// Version named in a desktop commit/run title ("Desktop ... v1.6.0").
fn update_title_version(title: &str) -> Option<String> {
    let bytes = title.as_bytes();
    for i in 0..bytes.len() {
        if bytes[i] != b'v' && bytes[i] != b'V' { continue; }
        let rest = &title[i + 1..];
        let ver: String = rest.chars()
            .take_while(|c| c.is_ascii_digit() || *c == '.').collect();
        let parts: Vec<&str> = ver.trim_end_matches('.').split('.').collect();
        if parts.len() >= 3 && parts.iter().all(|x| !x.is_empty()) {
            return Some(parts.join("."));
        }
    }
    None
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum UpdateKind { BuildArtifact, ReleaseAsset }

/// Parse with reqwest's URL type and reject credentials, non-443
/// ports and non-HTTPS (downgrade) before any host decision.
fn parse_update_url(raw: &str) -> Result<reqwest::Url, String> {
    let u = reqwest::Url::parse(raw)
        .map_err(|_| "security: invalid update URL".to_string())?;
    if u.scheme() != "https" {
        return Err("security: update URL is not HTTPS".to_string());
    }
    if !u.username().is_empty() || u.password().is_some() {
        return Err("security: update URL carries credentials".to_string());
    }
    if let Some(port) = u.port() {
        if port != 443 {
            return Err("security: update URL uses a non-standard port".to_string());
        }
    }
    Ok(u)
}

/// The only initial URLs the updater will ever fetch: this repo's
/// run-pinned Actions artifact (via nightly.link, which proxies the
/// authenticated GitHub artifact download) or this repo's release
/// installer. Anything else -- another repo, a lookalike host, a
/// direct blob URL handed in by the frontend -- is refused.
fn classify_update_url(raw: &str) -> Result<(UpdateKind, reqwest::Url), String> {
    let u = parse_update_url(raw)?;
    let host = u.host_str().unwrap_or_default().to_lowercase();
    let path = u.path();
    if host == "nightly.link" {
        // /mo12st/mivo/actions/runs/<digits>/mivo-desktop-windows.zip
        let seg: Vec<&str> = path.trim_matches('/').split('/').collect();
        if seg.len() == 6 && seg[0] == "mo12st" && seg[1] == "mivo"
            && seg[2] == "actions" && seg[3] == "runs"
            && !seg[4].is_empty() && seg[4].chars().all(|c| c.is_ascii_digit())
            && seg[5] == "mivo-desktop-windows.zip"
        {
            return Ok((UpdateKind::BuildArtifact, u));
        }
    }
    if host == "github.com"
        && path.starts_with("/mo12st/mivo/releases/download/")
        && (path.to_lowercase().ends_with(".exe")
            || path.to_lowercase().ends_with(".zip"))
    {
        return Ok((UpdateKind::ReleaseAsset, u));
    }
    Err(format!("security: update URL host/path not trusted ({host})"))
}

/// GitHub Actions artifact storage: productionresultssa<N> on
/// Azure Blob (verified live 2026-12-16: nightly.link 302 ->
/// productionresultssa3.blob.core.windows.net/actions-results/...).
/// The numeric suffix varies per run; the prefix is GitHub's, and
/// this is deliberately far narrower than *.blob.core.windows.net.
fn is_actions_artifact_host(host: &str) -> bool {
    let Some(rest) = host.strip_suffix(".blob.core.windows.net") else {
        return false;
    };
    let Some(num) = rest.strip_prefix("productionresultssa") else {
        return false;
    };
    !num.is_empty() && num.len() <= 4
        && num.chars().all(|c| c.is_ascii_digit())
}

/// Validate ONE redirect destination for the given update kind.
/// Every hop is checked before it is requested (redirects are
/// followed manually), so a trusted first hop cannot bounce the
/// download somewhere else.
fn validate_update_redirect(kind: UpdateKind, raw: &str) -> Result<reqwest::Url, String> {
    let u = parse_update_url(raw)?;
    let host = u.host_str().unwrap_or_default().to_lowercase();
    let path = u.path().to_lowercase();
    let ok = match kind {
        UpdateKind::BuildArtifact => {
            host == "nightly.link"
            || (is_actions_artifact_host(&host)
                && path.starts_with("/actions-results/")
                && path.ends_with(".zip"))
        }
        UpdateKind::ReleaseAsset => {
            host == "github.com"
            || host == "release-assets.githubusercontent.com"
            || host == "objects.githubusercontent.com"
        }
    };
    if ok { Ok(u) } else {
        Err(format!("security: update redirected to an untrusted host ({host})"))
    }
}

fn update_url_label(u: &reqwest::Url) -> String {
    // Host + path only: signed query strings never reach the log.
    format!("{}{}", u.host_str().unwrap_or("?"), u.path())
}

/// GET following redirects manually: each Location is validated
/// against the allowlist before requesting it, loops and hop
/// count are bounded, and the chain is logged host/path only.
async fn update_fetch(
    c: &reqwest::Client, kind: UpdateKind, start: reqwest::Url,
) -> Result<reqwest::Response, String> {
    let mut current = start;
    let mut seen: Vec<String> = Vec::new();
    for hop in 0..=5u32 {
        let label = update_url_label(&current);
        if seen.contains(&label) {
            return Err("security: update redirect loop".to_string());
        }
        seen.push(label.clone());
        let t0 = std::time::Instant::now();
        let resp = c.get(current.clone()).send().await
            .map_err(|e| format!("{}: {e}", update_error_category(&e.to_string())))?;
        let status = resp.status();
        log_line("update", &format!(
            "download hop={hop} host={} status={} ms={}",
            current.host_str().unwrap_or("?"), status.as_u16(),
            t0.elapsed().as_millis()));
        if status.is_redirection() {
            let loc = resp.headers().get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or("security: update redirect without a destination")?;
            let next = current.join(loc)
                .map_err(|_| "security: invalid update redirect".to_string())?;
            current = validate_update_redirect(kind, next.as_str())?;
            continue;
        }
        return resp.error_for_status()
            .map_err(|e| format!("http: {e}"));
    }
    Err("security: too many update redirects".to_string())
}

/// Download the update installer inside the app: streams the
/// run-pinned build artifact zip (or a release installer) to
/// %TEMP%\MivoUpdate with progress, verifies the SHA-256 GitHub
/// published for that exact artifact/asset before extracting,
/// then the NSIS setup.exe (MZ + Authenticode policy + expected
/// version in its name). One bounded retry re-requests from the
/// initial URL (fresh signed redirect) on transient network
/// failure only -- never on a security/integrity rejection.
#[tauri::command]
async fn download_update(
    app: tauri::AppHandle, url: String,
    expected_sha256: Option<String>, expected_version: Option<String>,
) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    use std::io::Write;
    use tauri::Emitter;
    let (kind, start) = classify_update_url(&url)?;
    let expected = expected_sha256.unwrap_or_default()
        .trim().trim_start_matches("sha256:").to_lowercase();
    let is_zip = start.path().to_lowercase().ends_with(".zip");
    // Digest is mandatory for EVERY asset type (v1.8.18
    // hardening): a direct release EXE without GitHub's published
    // SHA-256 is withheld exactly like a CI zip. No missing
    // check may mean success.
    if !is_sha256_hex(&expected) {
        return Err("integrity: update has no verified checksum; check for updates again".to_string());
    }
    let dir = std::env::temp_dir().join("MivoUpdate");
    let file = dir.join(if is_zip { "mivo-update.zip" } else { "Mivo-setup.exe" });
    let c = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(30))
        .timeout(Duration::from_secs(900))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("MivoDesktop-Updater")
        .build().map_err(|e| e.to_string())?;
    const MAX_UPDATE_BYTES: u64 = 500 * 1024 * 1024;
    let mut last_err = String::new();
    for attempt in 1..=2u32 {
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let fetched = update_fetch(&c, kind, start.clone()).await;
        let mut resp = match fetched {
            Ok(r) => r,
            Err(e) => {
                last_err = e;
                log_line("update", &format!(
                    "download attempt={attempt} failed category={}",
                    update_error_category(&last_err)));
                if attempt < 2 && !last_err.starts_with("security:") {
                    tokio::time::sleep(Duration::from_millis(800)).await;
                    continue;
                }
                return Err(last_err);
            }
        };
        let total = resp.content_length().unwrap_or(0);
        if total > MAX_UPDATE_BYTES {
            return Err("security: update download is unexpectedly large".to_string());
        }
        let mut out = std::fs::File::create(&file).map_err(|e| e.to_string())?;
        let mut hasher = Sha256::new();
        let mut downloaded: u64 = 0;
        let mut last_emit = std::time::Instant::now();
        let mut stream_err: Option<String> = None;
        loop {
            match resp.chunk().await {
                Ok(Some(chunk)) => {
                    downloaded += chunk.len() as u64;
                    if downloaded > MAX_UPDATE_BYTES {
                        return Err("security: update download is unexpectedly large".to_string());
                    }
                    hasher.update(&chunk);
                    out.write_all(&chunk).map_err(|e| e.to_string())?;
                    if last_emit.elapsed() >= Duration::from_millis(200) {
                        last_emit = std::time::Instant::now();
                        let _ = app.emit("update-progress", UpdateProgress {
                            downloaded, total,
                            pct: if total > 0 { downloaded * 100 / total } else { 0 },
                            stage: "download".to_string() });
                    }
                }
                Ok(None) => break,
                Err(e) => { stream_err = Some(e.to_string()); break; }
            }
        }
        drop(out);
        if let Some(e) = stream_err {
            last_err = format!("{}: {e}", update_error_category(&e));
            log_line("update", &format!(
                "download attempt={attempt} stream failed after {downloaded} bytes category={}",
                update_error_category(&e)));
            if attempt < 2 {
                tokio::time::sleep(Duration::from_millis(800)).await;
                continue;
            }
            return Err(last_err);
        }
        if downloaded < 1_000_000 {
            return Err("integrity: downloaded update looks incomplete".to_string());
        }
        if !expected.is_empty() {
            let got = format!("{:x}", hasher.finalize());
            if got != expected {
                let _ = std::fs::remove_file(&file);
                log_line("update",
                    "download integrity check FAILED (sha256 mismatch); file deleted");
                return Err("integrity: update checksum mismatch; nothing was installed".to_string());
            }
            log_line("update", &format!(
                "download integrity ok sha256 verified bytes={downloaded} attempt={attempt}"));
        }
        break;
    }
    let _ = app.emit("update-progress", UpdateProgress {
        downloaded: 0, total: 0, pct: 100, stage: "extract".to_string() });
    if !is_zip {
        verify_installer(&file)?;
        return Ok(file.to_string_lossy().to_string());
    }
    // Extract with PowerShell (built into Windows; no new
    // dependency), refusing absolute/traversing zip entries first.
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let status = std::process::Command::new("powershell")
            .env("MIVO_UPDATE_ZIP", &file)
            .env("MIVO_UPDATE_DIR", &dir)
            .args(["-NoProfile", "-NonInteractive", "-Command",
                "Add-Type -AssemblyName System.IO.Compression.FileSystem; \
                 $z=[IO.Compression.ZipFile]::OpenRead($env:MIVO_UPDATE_ZIP); \
                 foreach($e in $z.Entries){ if($e.FullName -match '(^|/)\\.\\.(/|$)' -or $e.FullName -match '^[A-Za-z]:' -or $e.FullName.StartsWith('/')){ $z.Dispose(); exit 3 } }; \
                 $z.Dispose(); \
                 Expand-Archive -LiteralPath $env:MIVO_UPDATE_ZIP -DestinationPath $env:MIVO_UPDATE_DIR -Force"])
            .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
            .status().map_err(|e| e.to_string())?;
        if !status.success() { return Err("integrity: could not extract the update safely".to_string()); }
    }
    // Find the NSIS setup.exe (never the .msi) in the extracted tree.
    fn find_setup(dir: &std::path::Path, depth: u32) -> Option<std::path::PathBuf> {
        if depth > 4 { return None; }
        let mut fallback = None;
        for e in std::fs::read_dir(dir).ok()?.flatten() {
            let path = e.path();
            if path.is_dir() {
                if let Some(f) = find_setup(&path, depth + 1) { return Some(f); }
            } else {
                let n = path.file_name().unwrap_or_default()
                    .to_string_lossy().to_lowercase();
                if n.ends_with("-setup.exe") { return Some(path); }
                if n.ends_with(".exe") && n.contains("mivo") { fallback = Some(path); }
            }
        }
        fallback
    }
    let setup = find_setup(&dir, 0)
        .ok_or_else(|| "integrity: no installer found in the update".to_string())?;
    if let Some(want) = expected_version.as_deref().filter(|v| !v.is_empty()) {
        let name = setup.file_name().unwrap_or_default()
            .to_string_lossy().to_lowercase();
        if !name.contains(&want.to_lowercase()) {
            return Err(format!(
                "integrity: downloaded installer is not version {want}; nothing was installed"));
        }
    }
    verify_installer(&setup)?;
    Ok(setup.to_string_lossy().to_string())
}

/// Launch the downloaded installer and quit so it can replace the app.
#[tauri::command]
fn install_update(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let p = std::fs::canonicalize(&path)
        .map_err(|_| "Installer not found".to_string())?;
    let temp_root = std::fs::canonicalize(std::env::temp_dir().join("MivoUpdate"))
        .map_err(|_| "Installer not found".to_string())?;
    let in_temp = p.starts_with(&temp_root);
    let name = p.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
    if !in_temp || !name.ends_with(".exe") {
        return Err("Installer not found".to_string());
    }
    verify_installer(&p)?;
    // v1.8.2: true in-app update. The NSIS installer is per-user
    // (installMode currentUser), so it can run silently (/S) with
    // no wizard and no admin prompt. A detached PowerShell helper
    // waits for it, then relaunches Mivo itself; paths travel via
    // env vars (same pattern as update extraction) so nothing is
    // interpolated into the script. If the helper cannot start,
    // fall back to launching the installer visibly as before.
    let mut helper_started = false;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        if let Ok(exe) = std::env::current_exe() {
            helper_started = std::process::Command::new("powershell")
                .env("MIVO_UPDATE_SETUP", &p)
                .env("MIVO_UPDATE_EXE", &exe)
                .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden",
                    "-Command",
                    "Start-Sleep -Milliseconds 1200;                      Start-Process -FilePath $env:MIVO_UPDATE_SETUP                        -ArgumentList '/S' -Wait;                      Start-Process -FilePath $env:MIVO_UPDATE_EXE"])
                .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
                .spawn().is_ok();
        }
    }
    if !helper_started {
        std::process::Command::new(&p).spawn()
            .map_err(|e| format!("Could not start the installer: {e}"))?;
    }
    log_line("update", if helper_started {
        "installing silently in-app; will relaunch"
    } else {
        "silent helper unavailable; installer launched visibly"
    });
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(800));
        handle.exit(0);
    });
    Ok(())
}


// ---------- crash / startup logging ----------
// The app is a GUI-subsystem binary: a panic or an early exit used to
// vanish with no trace ("opens then closes"). Every launch now leaves
// breadcrumbs in %APPDATA%\Mivo\crash.log (Windows) so the exact step
// that died is visible after the fact. Logging itself must never
// crash the app: every failure here is swallowed.
fn crash_log_path() -> std::path::PathBuf {
    if let Ok(appdata) = std::env::var("APPDATA") {
        if !appdata.trim().is_empty() {
            return std::path::PathBuf::from(appdata).join("Mivo").join("crash.log");
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        return std::path::PathBuf::from(home).join(".mivo").join("crash.log");
    }
    std::env::temp_dir().join("mivo-crash.log")
}

// v0.6.5 diagnostics: every launch gets a session id, timestamps
// carry milliseconds + elapsed-since-launch, and all writes go
// through one lock as a single write_all. Before this, concurrent
// threads (JS app_log invokes, watchdog, present, single-instance)
// each opened/appended independently and crash.log lines visibly
// interleaved mid-line, corrupting the exact evidence needed.
static LOG_LOCK: Mutex<()> = Mutex::new(());
static SESSION_ID: OnceLock<String> = OnceLock::new();
static LAUNCH_AT: OnceLock<std::time::Instant> = OnceLock::new();

fn session_id() -> &'static str {
    SESSION_ID.get_or_init(|| {
        let ms = now_ms();
        format!("{:x}-{:x}", std::process::id(), ms & 0xffff_ffff)
    })
}

fn log_line(tag: &str, msg: &str) {
    let _guard = LOG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = crash_log_path();
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    // Keep the log bounded: rotate once past ~512 KB (under lock).
    if let Ok(meta) = std::fs::metadata(&path) {
        if meta.len() > 512 * 1024 {
            let _ = std::fs::rename(&path, path.with_extension("log.old"));
        }
    }
    let elapsed_ms = LAUNCH_AT.get().map(|t| t.elapsed().as_millis()).unwrap_or(0);
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let line = format!(
            "[{} pid={} sid={} +{}ms {tag}] {msg}\n",
            now_ms(), std::process::id(), session_id(), elapsed_ms
        );
        let _ = f.write_all(line.as_bytes());
        let _ = f.flush();
    }
}

fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let payload = if let Some(s) = info.payload().downcast_ref::<&str>() {
            s.to_string()
        } else if let Some(s) = info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "non-string panic payload".to_string()
        };
        let location = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "unknown location".to_string());
        let thread = std::thread::current();
        let name = thread.name().unwrap_or("<unnamed>").to_string();
        log_line(
            "panic",
            &format!("thread '{name}' panicked at {location}: {payload}\n{}", std::backtrace::Backtrace::force_capture()),
        );
        previous(info);
    }));
}

/// A record name is a file name: safe alphabet only, bounded, and
/// never empty. Pure so the rule can be tested without a file system.
fn evidence_stem(name: &str) -> String {
    let safe: String = name.chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .take(80).collect();
    let trimmed = safe.trim_matches('-');
    if trimmed.is_empty() { "record".to_string() } else { trimmed.to_string() }
}

/// Burned-brand evidence (v1.8.74): the exact corner crop and the
/// record a "branded" or "clean" verdict was taken from, written to
/// <app_data>/brand-evidence/ so the release pack can attach what the
/// check actually saw instead of a verdict object. Text and one PNG,
/// bounded, and never fatal: a failed write returns Err and the caller
/// ignores it.
#[tauri::command]
async fn save_brand_evidence(app: tauri::AppHandle, name: String,
    json: String, png_base64: Option<String>) -> Result<String, String> {
    use base64::Engine;
    use tauri::Manager;
    let dir = app.path().app_data_dir()
        .map_err(|e| e.to_string())?
        .join("brand-evidence");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stem = evidence_stem(&name);
    if json.len() > 64 * 1024 {
        return Err("evidence json too large".to_string());
    }
    let json_path = dir.join(format!("{stem}.json"));
    std::fs::write(&json_path, json.as_bytes()).map_err(|e| e.to_string())?;
    if let Some(b64) = png_base64 {
        let b64 = b64.split(',').last().unwrap_or("").trim().to_string();
        if !b64.is_empty() {
            if b64.len() > 8 * 1024 * 1024 {
                return Err("evidence image too large".to_string());
            }
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(b64.as_bytes()).map_err(|e| e.to_string())?;
            std::fs::write(dir.join(format!("{stem}.png")), bytes)
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(json_path.to_string_lossy().to_string())
}

/// On-demand export of the player evidence (v1.8.75). Copies every
/// record and crop the brand auditor saved into
/// <dest>/mivo-evidence-<stamp>/, and writes summary.json with the
/// counts plus the wait-time report the frontend passes in. It runs
/// only when the user asks for it and it never touches playback: it
/// reads files the auditor already wrote and copies them.
#[tauri::command]
async fn export_brand_evidence(app: tauri::AppHandle, dest: String,
    summary: String) -> Result<String, String> {
    use tauri::Manager;
    let src = app.path().app_data_dir()
        .map_err(|e| e.to_string())?
        .join("brand-evidence");
    if dest.trim().is_empty() {
        return Err("no destination".to_string());
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let out = std::path::Path::new(&dest).join(format!("mivo-evidence-{stamp}"));
    std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
    let mut copied = 0usize;
    if let Ok(entries) = std::fs::read_dir(&src) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(name) = path.file_name() else { continue };
            if std::fs::copy(&path, out.join(name)).is_ok() {
                copied += 1;
            }
        }
    }
    // The summary is the frontend's own report; this only adds what the
    // copy did, so the file is self-describing when it arrives.
    let mut value: serde_json::Value = serde_json::from_str(&summary)
        .unwrap_or_else(|_| serde_json::json!({}));
    if let Some(obj) = value.as_object_mut() {
        obj.insert("filesCopied".to_string(), serde_json::json!(copied));
        obj.insert("exportedFrom".to_string(),
            serde_json::json!(src.to_string_lossy().to_string()));
    }
    let text = serde_json::to_vec_pretty(&value).map_err(|e| e.to_string())?;
    std::fs::write(out.join("summary.json"), text).map_err(|e| e.to_string())?;
    Ok(out.to_string_lossy().to_string())
}

/// Signed query strings never reach crash.log. A provider URL carries its
/// token in the query, and mpv echoes the URL it was given, so every line
/// that may quote a URL is cut at '?' up to the next whitespace, quote or
/// ')'. Shared by the JS breadcrumbs and the native player's own log so
/// there is one rule, not two.
pub(crate) fn strip_url_query(message: &str) -> String {
    let mut out = message.to_string();
    while let Some(q) = out.find('?') {
        let end = out[q..].find(|c: char| c.is_whitespace() || c == '"' || c == ')')
            .map(|i| q + i).unwrap_or(out.len());
        out.replace_range(q..end, "");
    }
    out
}

/// The front door the players should use. None when the loopback socket
/// did not bind, and then the webview keeps the custom scheme, which is
/// exactly the behaviour every build before this one had.
#[tauri::command]
fn stream_base() -> Option<String> {
    loopback::base()
}

/// The Copy logs button merges the two JS rings, so a paste from the owner
/// has never contained a single Rust line: every proxy and native decision
/// lives in crash.log and was invisible in the one artifact he can send.
/// This hands the same file back, so one paste carries both halves.
#[tauri::command]
fn crash_log_tail(lines: usize) -> String {
    let want = lines.clamp(1, 2000);
    let text = match std::fs::read_to_string(crash_log_path()) {
        Ok(t) => t,
        Err(_) => return String::new(),
    };
    let all: Vec<&str> = text.lines().collect();
    let start = all.len().saturating_sub(want);
    all[start..].join("\n")
}

/// Frontend breadcrumbs / JS errors land in the same crash.log, so a
/// frontend boot failure is distinguishable from a native exit.
#[tauri::command]
async fn app_log(level: String, message: String) {
    let level: String = level.chars().take(16).collect();
    let message: String = strip_url_query(&message.chars().take(4000).collect::<String>());
    let mut message = message;
    if message.trim().is_empty() {
        message = "empty-event message=\"empty-event\" provider=- host=- status=- code=- reason=empty-message work=- ep=- ms=-".into();
    } else {
        for field in ["message=", "provider=", "host=", "status=", "code=", "reason=", "work=", "ep=", "ms="] {
            if !message.contains(field) {
                message.push_str(&format!(" {field}-"));
            }
        }
    }
    log_line(&format!("js:{level}"), &message);
}

static LAST_HEARTBEAT_MS: std::sync::atomic::AtomicU64 =
    std::sync::atomic::AtomicU64::new(0);
static HEARTBEAT_COUNT: std::sync::atomic::AtomicU64 =
    std::sync::atomic::AtomicU64::new(0);

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Renderer heartbeat: JS pings every 2s. If the WebView2 renderer
/// (GPU process) dies or hangs, pings stop while the native process
/// stays alive with a white window and no exit lines in crash.log --
/// exactly the v0.5.4 signature. The watchdog below detects the
/// silence and LOGS it only (v0.6.4: reload/rebuild from that
/// thread were themselves suspects in the post-boot death, so it
/// never touches the window).
#[tauri::command]
async fn render_heartbeat() {
    LAST_HEARTBEAT_MS.store(now_ms(), std::sync::atomic::Ordering::SeqCst);
    let n = HEARTBEAT_COUNT.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    if n <= 10 || n % 15 == 0 {
        log_line("heartbeat", &format!("renderer alive (ping #{n})"));
    }
    // GPU trial proof: ~10s of renderer heartbeats (ping #5 at
    // 2s intervals) means WebView2 survived with acceleration
    // requested; only then is the trial marked verified.
    if n == 5 {
        let (pref, effective, _) = gpu_runtime_state();
        if pref && effective == "gpu-trial" {
            let dir = mivo_data_dir();
            let _ = std::fs::write(dir.join("gpu.verified"), "1");
            let _ = std::fs::remove_file(dir.join("gpu.attempt"));
            log_line("boot",
                "gpu trial verified by renderer heartbeat; acceleration stays enabled");
        }
    }
}

/// Rust-side process-alive ticker. This is the discriminator
/// crash.log lacked: if JS heartbeat/timer lines stop but these
/// continue, the WebView2 renderer died and the native process
/// lived; if both stop together, the whole process was terminated
/// (native crash / OS / external kill). v0.6.9: no longer stops at
/// 90s — v0.6.6 died in Settings after ~3min, past the old ticker's
/// end, leaving no liveness evidence. Ticks every 3s for the first
/// 90s, then every 10s for the life of the process (crash.log
/// rotation bounds growth; ~360 short lines/hour).
fn spawn_process_ticker() {
    std::thread::spawn(|| {
        let mut i = 0u32;
        loop {
            i += 1;
            let secs = if i <= 30 { 3 } else { 10 };
            std::thread::sleep(std::time::Duration::from_secs(secs));
            if USER_CLOSE_REQUESTED.load(std::sync::atomic::Ordering::SeqCst) {
                return;
            }
            log_line("alive", &format!(
                "native process alive tick #{i} heartbeat_pings={}",
                HEARTBEAT_COUNT.load(std::sync::atomic::Ordering::SeqCst)
            ));
        }
    });
}

fn spawn_render_watchdog(app: tauri::AppHandle) {
    use tauri::Manager;
    std::thread::spawn(move || {
        let started = now_ms();
        let mut alerts = 0u32;
        let mut last_alert = 0u64;
        loop {
            std::thread::sleep(std::time::Duration::from_secs(3));
            if USER_CLOSE_REQUESTED.load(std::sync::atomic::Ordering::SeqCst) {
                return;
            }
            let last = LAST_HEARTBEAT_MS.load(std::sync::atomic::Ordering::SeqCst);
            let reference = if last == 0 { started } else { last };
            let silent_for = now_ms().saturating_sub(reference);
            let threshold = if last == 0 { 25_000 } else { 12_000 };
            if silent_for > threshold && alerts < 3
                && now_ms().saturating_sub(last_alert) > 20_000
            {
                alerts += 1;
                last_alert = now_ms();
                log_line("heartbeat", &format!(
                    "renderer silent for {}s (pings={}); log-only (alert {alerts}/3) -- WebView2 renderer/GPU process likely died",
                    silent_for / 1000,
                    HEARTBEAT_COUNT.load(std::sync::atomic::Ordering::SeqCst)
                ));
                // v0.6.4: watchdog is log-only. Reload/rebuild/present
                // from this thread are themselves suspects in the
                // post-boot death; never touch the window here.
                log_line("heartbeat", "watchdog: log-only, not reloading");
                // Give the renderer a fresh window to ping in.
                LAST_HEARTBEAT_MS.store(now_ms(), std::sync::atomic::Ordering::SeqCst);
            } else if silent_for > threshold && alerts >= 3 {
                log_line("heartbeat", &format!(
                    "renderer still silent for {}s after 3 log-only attempts; leaving window as-is for diagnosis",
                    silent_for / 1000
                ));
                return;
            }
        }
    });
}

/// Log everything needed to tell "window exists but user can't see
/// it" apart from a real crash: geometry, visibility, focus, monitor.
fn log_window_state(window: &tauri::WebviewWindow, when: &str) {
    let pos = window.outer_position().map(|p| format!("({},{})", p.x, p.y)).unwrap_or_else(|e| format!("err:{e}"));
    let outer = window.outer_size().map(|z| format!("{}x{}", z.width, z.height)).unwrap_or_else(|e| format!("err:{e}"));
    let inner = window.inner_size().map(|z| format!("{}x{}", z.width, z.height)).unwrap_or_else(|e| format!("err:{e}"));
    let monitor = window.primary_monitor().ok().flatten()
        .or_else(|| window.current_monitor().ok().flatten())
        .map(|m| {
            let mp = m.position();
            let ms = m.size();
            format!("{} pos=({},{}) size={}x{} scale={}",
                m.name().map(|n| n.as_str()).unwrap_or("?"), mp.x, mp.y, ms.width, ms.height, m.scale_factor())
        })
        .unwrap_or_else(|| "none".to_string());
    log_line("window", &format!(
        "state[{when}] pos={pos} outer={outer} inner={inner} visible={:?} minimized={:?} maximized={:?} focused={:?} monitor[{monitor}]",
        window.is_visible(), window.is_minimized(), window.is_maximized(), window.is_focused()
    ));
}

/// Force the window where the user can actually see it: sane size,
/// centered on the primary monitor (physical pixels, so a stale or
/// off-screen position / odd DPI can't hide it), unminimized,
/// shown, focused, and briefly always-on-top so Windows foreground
/// restrictions can't leave it buried behind other windows.

/// Windows paints the titlebar with the user's accent colour when
/// "show accent colour on title bars" is on (blue bar in every
/// screenshot) — Theme::Dark alone does not override that. Set the
/// DWM caption/text/border colours explicitly (Win11 attributes;
/// older Windows ignores unknown attributes harmlessly).
#[cfg(windows)]
fn force_dark_titlebar(window: &tauri::WebviewWindow) {
    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: isize,
            attr: u32,
            value: *const core::ffi::c_void,
            size: u32,
        ) -> i32;
    }
    if let Ok(hwnd) = window.hwnd() {
        let h = hwnd.0 as isize;
        let dark: i32 = 1; // DWMWA_USE_IMMERSIVE_DARK_MODE = 20
        let caption: u32 = 0x0012_1010; // COLORREF BGR of #101012
        let text: u32 = 0x00EE_EEF2; // COLORREF BGR of #F2EEEE
        unsafe {
            DwmSetWindowAttribute(h, 20, &dark as *const _ as *const _, 4);
            DwmSetWindowAttribute(h, 35, &caption as *const _ as *const _, 4);
            DwmSetWindowAttribute(h, 36, &text as *const _ as *const _, 4);
            DwmSetWindowAttribute(h, 34, &caption as *const _ as *const _, 4);
        }
    }
}
#[cfg(not(windows))]
fn force_dark_titlebar(_window: &tauri::WebviewWindow) {}

// ---------- GPU preference + window geometry (v1.4.0 audit) ----------
// Software rendering stays the DEFAULT: it is what keeps WebView2
// alive on the user's Core 2 Duo. GPU acceleration is an explicit
// opt-in (Settings -> Appearance) persisted as a flag file, because
// it must be read before the webview exists and localStorage is
// not readable that early. This is a plain file write from a
// settings toggle, NOT the old Rust settings sync (never re-add).
fn mivo_data_dir() -> std::path::PathBuf {
    crash_log_path().parent().map(|p| p.to_path_buf())
        .unwrap_or_else(std::env::temp_dir)
}
fn gpu_pref_enabled() -> bool {
    mivo_data_dir().join("gpu.on").exists()
}

/// Effective GPU mode for THIS launch, decided before the webview
/// exists. The setting alone never proves acceleration: enabling
/// GPU starts a one-launch trial (gpu.attempt); the renderer
/// heartbeat writes gpu.verified once it is demonstrably alive.
/// If a later launch finds an attempt with no verification, the
/// previous GPU launch died before proving itself, so we fall
/// back to software rendering and clear the preference instead of
/// crash-looping on a bad driver (his Core 2 Duo is exactly the
/// hardware this protects). Returns (preference, effective,
/// fell_back) for app_info / Settings sync.
static GPU_RUNTIME: OnceLock<(bool, String, bool)> = OnceLock::new();
fn gpu_runtime_state() -> (bool, String, bool) {
    GPU_RUNTIME.get().cloned()
        .unwrap_or((gpu_pref_enabled(), "unknown".to_string(), false))
}
fn decide_gpu_mode(env_override: bool) -> (bool, String, bool) {
    let dir = mivo_data_dir();
    let pref = gpu_pref_enabled();
    if env_override {
        return (pref, "environment-override".to_string(), false);
    }
    if !pref {
        return (false, "software".to_string(), false);
    }
    let attempt = dir.join("gpu.attempt");
    let verified = dir.join("gpu.verified");
    if attempt.exists() && !verified.exists() {
        let _ = std::fs::remove_file(dir.join("gpu.on"));
        let _ = std::fs::remove_file(&attempt);
        log_line("boot",
            "gpu trial never verified (renderer heartbeat missing); falling back to software rendering and clearing the preference");
        return (false, "software-fallback".to_string(), true);
    }
    if !verified.exists() {
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(&attempt, "1");
        log_line("boot",
            "gpu trial launch: acceleration requested, awaiting renderer heartbeat verification");
        return (true, "gpu-trial".to_string(), false);
    }
    (true, "gpu".to_string(), false)
}

#[tauri::command]
fn set_gpu_pref(enabled: bool) -> Result<(), String> {
    let dir = mivo_data_dir();
    let _ = std::fs::create_dir_all(&dir);
    let flag = dir.join("gpu.on");
    if enabled {
        std::fs::write(&flag, "1").map_err(|e| e.to_string())?;
        // A fresh opt-in is a fresh trial, even if an old GPU once
        // verified on different drivers/hardware.
        let _ = std::fs::remove_file(dir.join("gpu.verified"));
        let _ = std::fs::remove_file(dir.join("gpu.attempt"));
    } else {
        let _ = std::fs::remove_file(&flag);
        let _ = std::fs::remove_file(dir.join("gpu.verified"));
        let _ = std::fs::remove_file(dir.join("gpu.attempt"));
    }
    log_line("boot", &format!("gpu preference saved enabled={enabled} (applies next launch)"));
    Ok(())
}

// Remember where the user left the window (second monitor included)
// instead of force-centering on the primary screen every launch.
#[derive(serde::Serialize, serde::Deserialize)]
struct WindowGeom { x: i32, y: i32, w: u32, h: u32, maximized: bool }
fn save_window_geom(window: &tauri::WebviewWindow) {
    let maximized = window.is_maximized().unwrap_or(false);
    if maximized {
        // Keep the last restore bounds; only flip the flag.
        if let Some(mut g) = load_window_geom() {
            g.maximized = true;
            write_window_geom(&g);
        }
        return;
    }
    if window.is_minimized().unwrap_or(false) { return; }
    if let (Ok(pos), Ok(size)) = (window.outer_position(), window.outer_size()) {
        if size.width >= 640 && size.height >= 480 {
            write_window_geom(&WindowGeom {
                x: pos.x, y: pos.y, w: size.width, h: size.height,
                maximized: false });
        }
    }
}
fn write_window_geom(g: &WindowGeom) {
    if let Ok(text) = serde_json::to_string(g) {
        let dir = mivo_data_dir();
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(dir.join("window.json"), text);
    }
}
fn load_window_geom() -> Option<WindowGeom> {
    let text = std::fs::read_to_string(mivo_data_dir().join("window.json")).ok()?;
    serde_json::from_str(&text).ok()
}

/// Native message for the one failure that used to be silent:
/// every single-instance port squatted by non-Mivo processes.
#[cfg(windows)]
fn show_fatal_message(text: &str) {
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(hwnd: *mut std::ffi::c_void, text: *const u16,
            caption: *const u16, kind: u32) -> i32;
    }
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (t, c) = (wide(text), wide("Mivo"));
    unsafe { MessageBoxW(std::ptr::null_mut(), t.as_ptr(), c.as_ptr(), 0x10); }
}
#[cfg(not(windows))]
fn show_fatal_message(_text: &str) {}

fn present_main_window(window: &tauri::WebviewWindow, reason: &str) {
    // Dark titlebar regardless of Windows accent colour (blue bar
    // in screenshot): force dark theme on every present.
    let _ = window.set_theme(Some(tauri::Theme::Dark));
    force_dark_titlebar(window);
    log_window_state(window, &format!("{reason}:before"));
    let _ = window.unminimize();
    // v0.5.3: normal decorated window, presented maximized so it
    // cannot hide off-screen/behind; restore bounds are centered
    // below first, so un-maximizing lands mid-screen.
    // Never set_position/set_size on a maximized window: on Windows
    // that can un-maximize/move it mid-present. Geometry below is
    // only for the restore bounds of a non-maximized window.
    if window.is_maximized().unwrap_or(false) {
        let _ = window.show();
        let _ = window.set_focus();
        log_window_state(window, &format!("{reason}:after-maximized"));
        return;
    }
    // Restore the user's last position/size (any monitor) when it
    // still lands on a connected screen; only fall through to
    // primary-monitor centering when there is nothing sane saved.
    // An explicit proof size wins over the saved geometry: the runner
    // display is shorter than the saved window, which put the control
    // row below the screen where no OS click could reach it.
    let proof_size = std::env::var("MIVO_WINDOW_SIZE").ok().and_then(|raw| {
        let mut it = raw.split(['x', 'X']);
        let w = it.next()?.trim().parse::<u32>().ok()?;
        let h = it.next()?.trim().parse::<u32>().ok()?;
        if w >= 640 && h >= 400 { Some((w, h)) } else { None }
    });
    if reason != "existing" && proof_size.is_none() {
        if let Some(g) = load_window_geom() {
            let on_screen = window.available_monitors().unwrap_or_default()
                .iter().any(|m| {
                    let (mp, ms) = (m.position(), m.size());
                    g.x + (g.w as i32) > mp.x + 80 && g.x < mp.x + ms.width as i32 - 80
                        && g.y >= mp.y - 40 && g.y < mp.y + ms.height as i32 - 40
                });
            if on_screen && g.w >= 640 && g.h >= 480 {
                let _ = window.set_size(tauri::PhysicalSize { width: g.w, height: g.h });
                let _ = window.set_position(tauri::PhysicalPosition { x: g.x, y: g.y });
                if g.maximized { let _ = window.maximize(); }
                let _ = window.show();
                let _ = window.set_focus();
                log_window_state(window, &format!("{reason}:after-restored"));
                return;
            }
        }
    }
    if let Some(monitor) = window.primary_monitor().ok().flatten()
        .or_else(|| window.current_monitor().ok().flatten())
    {
        let scale = monitor.scale_factor().max(0.5);
        let ms = monitor.size();
        let mp = monitor.position();
        // Target 1280x800 logical, clamped to 92% of the monitor.
        let (want_w, want_h) = match proof_size {
            Some((w, h)) => (w, h),
            None => (((1100.0 * scale) as u32).min((ms.width as f64 * 0.92) as u32).max(640),
                     ((700.0 * scale) as u32).min((ms.height as f64 * 0.92) as u32).max(480)),
        };
        let cur = window.outer_size().unwrap_or(tauri::PhysicalSize { width: want_w, height: want_h });
        // Resize only when clearly wrong (tiny, or bigger than screen).
        let (w, h) = if proof_size.is_some() || cur.width < 640 || cur.height < 480
            || cur.width > ms.width || cur.height > ms.height {
            let _ = window.set_size(tauri::PhysicalSize { width: want_w, height: want_h });
            (want_w, want_h)
        } else {
            (cur.width, cur.height)
        };
        let x = mp.x + ((ms.width.saturating_sub(w)) / 2) as i32;
        let y = mp.y + ((ms.height.saturating_sub(h)) / 2) as i32;
        let _ = window.set_position(tauri::PhysicalPosition { x, y });
    } else {
        let _ = window.center();
    }
    // v0.6.4: plain show+focus only. No always-on-top toggling and
    // no delayed background-thread window ops: crash.log v0.6.3
    // never reached "present:settled", so that thread's window
    // calls are suspects in the ~1s post-boot death.
    let _ = window.show();
    let _ = window.set_focus();
    log_window_state(window, &format!("{reason}:after"));
}

/// Build the main window with a fallback chain. Each attempt is
/// logged; only if every attempt fails does setup give up (and the
/// log says exactly why). Callable from setup and from the
/// single-instance callback (zombie first instance with no window).
/// Devtools port for the Windows playback lab (stage 1.1). Read at
/// runtime, empty unless MIVO_CDP_PORT is set, so a normal launch opens
/// no port at all - there is no test-only control in the shipped app.
/// One startup line says whether the app got the port, so a red lab
/// tells us in one look whether the port ever reached the webview.
#[cfg(not(feature = "devtools-port"))]
fn cdp_browser_args() -> String {
    // Compiled out of every normal build: no env read, no port, ever.
    String::new()
}

#[cfg(feature = "devtools-port")]
fn cdp_browser_args() -> String {
    let port = match std::env::var("MIVO_CDP_PORT") {
        Ok(v) => v,
        Err(_) => return String::new(),
    };
    let port: u16 = match port.trim().parse() {
        Ok(p) if p > 0 => p,
        _ => {
            log_line("cdp", &format!("ignored MIVO_CDP_PORT value={}", port.trim()));
            return String::new();
        }
    };
    log_line("cdp", &format!("devtools port requested port={port}"));
    format!("--remote-debugging-port={port}")
}

fn build_main_window(app: &tauri::AppHandle) -> Result<(), String> {
    let cdp_args = cdp_browser_args();
/// Window size for the main window. MIVO_WINDOW_SIZE exists so a proof run
/// can open the window at the width a design tier is written for: the CI
/// screen is smaller than the layout the bar is specified against. It is
/// unset in normal use, and the default stays exactly what it was.
fn main_window_size() -> (f64, f64) {
    let fallback = (1100.0, 700.0);
    match std::env::var("MIVO_WINDOW_SIZE") {
        Ok(raw) => {
            let mut it = raw.split(['x', 'X']);
            let w = it.next().and_then(|v| v.trim().parse::<f64>().ok());
            let h = it.next().and_then(|v| v.trim().parse::<f64>().ok());
            match (w, h) {
                (Some(w), Some(h)) if w >= 640.0 && h >= 400.0 && w <= 5120.0 && h <= 2880.0 => {
                    (w, h)
                }
                _ => {
                    log_line("window", &format!("ignored MIVO_WINDOW_SIZE value={raw}"));
                    fallback
                }
            }
        }
        Err(_) => fallback,
    }
}

    use tauri::Manager;
    if let Some(window) = app.get_webview_window("main") {
        log_line("window", "main window already exists; presenting it");
        present_main_window(&window, "existing");
        return Ok(());
    }
    // 1) Preferred: NORMAL decorated OS window (v0.5.3). The
    // frameless/custom-titlebar window built and painted on the
    // user's PC but was never seen; a standard window with a
    // visible title + taskbar button cannot hide that way.
    let size = main_window_size();
    log_line("window", &format!("building main window (decorated, {}x{})", size.0, size.1));
    match tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("index.html".into()))
            .additional_browser_args(&cdp_args)
        .title("Mivo")
        .inner_size(size.0, size.1)
        .min_inner_size(900.0, 560.0)
        .resizable(true)
        .decorations(true)
        .transparent(false)
        .background_color(tauri::window::Color(16, 16, 18, 255))
        .skip_taskbar(false)
        .maximized(false)
        .theme(Some(tauri::Theme::Dark))
        .center()
        .visible(true)
        .focused(true)
        .on_new_window(|_url, _features| tauri::webview::NewWindowResponse::Deny)
        .on_page_load(|_window, payload| {
            log_line("webview", &format!(
                "page load {:?}: {}",
                payload.event(),
                payload.url()
            ));
        })
        .build()
    {
        Ok(window) => {
            log_line("window", "main window built (decorated, 1100x700)");
            present_main_window(&window, "built-decorated");
            return Ok(());
        }
        Err(e) => log_line("window", &format!("decorated build failed: {e}")),
    }
    // 2) Plain decorated window.
    log_line("window", "building main window (plain fallback)");
    match tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("index.html".into()))
            .additional_browser_args(&cdp_args)
        .title("Mivo")
        .inner_size(size.0, size.1)
        .decorations(true)
        .transparent(false)
        .background_color(tauri::window::Color(16, 16, 18, 255))
        .skip_taskbar(false)
        .maximized(false)
        .theme(Some(tauri::Theme::Dark))
        .center()
        .visible(true)
        .focused(true)
        .on_page_load(|_window, payload| {
            log_line("webview", &format!(
                "page load {:?}: {}",
                payload.event(),
                payload.url()
            ));
        })
        .build()
    {
        Ok(window) => {
            log_line("window", "main window built (plain fallback)");
            present_main_window(&window, "built-plain");
            return Ok(());
        }
        Err(e) => log_line("window", &format!("plain build failed: {e}")),
    }
    // 3) Minimal window: no size/position demands at all. If this
    // fails too, the webview runtime itself is broken/missing and
    // the log line above carries the OS error.
    log_line("window", "building main window (minimal fallback)");
    match tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("index.html".into()))
            .additional_browser_args(&cdp_args)
        .title("Mivo")
        .decorations(true)
        .transparent(false)
        .background_color(tauri::window::Color(16, 16, 18, 255))
        .skip_taskbar(false)
        .theme(Some(tauri::Theme::Dark))
        .visible(true)
        .focused(true)
        .on_page_load(|_window, payload| {
            log_line("webview", &format!(
                "page load {:?}: {}",
                payload.event(),
                payload.url()
            ));
        })
        .build()
    {
        Ok(window) => {
            log_line("window", "main window built (minimal fallback)");
            present_main_window(&window, "built-minimal");
            Ok(())
        }
        Err(e) => {
            log_line("window", &format!("minimal build failed: {e}"));
            Err(e.to_string())
        }
    }
}



// ---------- single-instance guard (own, plugin-independent) ----------
// crash.log from v0.5.1 showed six PIDs all building windows: the
// single-instance plugin did not stop duplicates on the user's PC.
// So enforce it ourselves with a loopback TCP rendezvous: the first
// instance binds the port and listens; a later launch connects,
// asks the first instance to present its window, and exits before
// building anything. Handshake reply distinguishes our listener
// from some unrelated process that happens to hold the port.
const SINGLE_INSTANCE_PORTS: [u16; 5] = [47829, 47830, 47831, 47832, 47833];
static APP_HANDLE: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();
static USER_CLOSE_REQUESTED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
/// Exit is deferred once while download workers pause safely;
/// the re-issued exit after the wait must be allowed through.
static EXIT_WAIT_DONE: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// Ask a rendezvous port whether a live Mivo holds it. Only an
/// exact MIVO_OK reply counts; an unrelated process holding the
/// port (or a hung listener) is not Mivo.
fn probe_mivo_instance(port: u16) -> bool {
    use std::io::{Read, Write};
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    std::net::TcpStream::connect_timeout(&addr, std::time::Duration::from_millis(400))
        .and_then(|mut stream| {
            stream.set_read_timeout(Some(std::time::Duration::from_millis(400)))?;
            stream.write_all(b"MIVO_FOCUS\n")?;
            let mut buf = [0u8; 64];
            let n = stream.read(&mut buf)?;
            Ok(&buf[..n] == b"MIVO_OK\n")
        })
        .unwrap_or(false)
}

/// Returns true if this process is the primary instance (listener
/// spawned), false if an existing instance was notified and this
/// process should exit immediately.
///
/// v1.3.0: an unrelated process squatting on 47829 no longer kills
/// startup. We probe every candidate port for a live Mivo first
/// (any Mivo anywhere wins, later launches find it), then bind the
/// first free port. Fail-closed only when every port is taken by
/// non-Mivo processes, where becoming another primary would
/// recreate the duplicate-window/log-corruption failure.
fn claim_single_instance() -> bool {
    use std::io::{Read, Write};
    for port in SINGLE_INSTANCE_PORTS {
        if probe_mivo_instance(port) {
            log_line("boot", &format!(
                "single-instance: existing instance on {port} notified; exiting this launch"));
            return false;
        }
    }
    for port in SINGLE_INSTANCE_PORTS {
        match std::net::TcpListener::bind(("127.0.0.1", port)) {
            Ok(listener) => {
                // Simultaneous-launch race: another Mivo may have
                // bound a lower port after our probe pass. It wins.
                for lower in SINGLE_INSTANCE_PORTS.iter().take_while(|&&q| q < port) {
                    if probe_mivo_instance(*lower) {
                        log_line("boot", &format!(
                            "single-instance: racing instance on {lower} wins; exiting"));
                        return false;
                    }
                }
                log_line("boot", &format!(
                    "single-instance: primary instance (rendezvous {port} bound)"));
                std::thread::spawn(move || {
                    for stream in listener.incoming() {
                        let Ok(mut stream) = stream else { continue };
                        let _ = stream.set_read_timeout(Some(std::time::Duration::from_millis(500)));
                        let mut buf = [0u8; 64];
                        let n = stream.read(&mut buf).unwrap_or(0);
                        if &buf[..n] == b"MIVO_FOCUS\n" {
                            let _ = stream.write_all(b"MIVO_OK\n");
                            log_line("boot", "single-instance: later launch asked us to present window");
                            if let Some(app) = APP_HANDLE.get() {
                                let app = app.clone();
                                let _ = app.clone().run_on_main_thread(move || {
                                    if let Err(e) = build_main_window(&app) {
                                        log_line("boot", &format!("single-instance present failed: {e}"));
                                    }
                                });
                            } else {
                                log_line("boot", "single-instance: app handle not ready yet");
                            }
                        }
                    }
                });
                return true;
            }
            Err(e) => {
                log_line("boot", &format!(
                    "single-instance: port {port} unavailable ({e}), not a live Mivo; trying next"));
            }
        }
    }
    log_line("boot",
        "single-instance: every rendezvous port taken by non-Mivo processes; exiting instead of becoming a second primary");
    false
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = LAUNCH_AT.set(std::time::Instant::now());
    install_panic_hook();
    log_line("boot", &format!(
        "launch v{} sid={} exe={} args={:?}",
        env!("CARGO_PKG_VERSION"),
        session_id(),
        std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| "?".into()),
        std::env::args().skip(1).collect::<Vec<_>>()
    ));
    if !claim_single_instance() {
        show_fatal_message(
            "Mivo could not start: its local ports (47829-47833) are in use by other programs.\nClose the program using them, or restart Windows, then open Mivo again.\n\nتعذر تشغيل Mivo: المنافذ المحلية مشغولة ببرامج أخرى. أغلق البرنامج اللي واخدها أو أعد تشغيل ويندوز وحاول تاني.");
        return;
    }
    // v0.5.5: force WebView2 software rendering. On the user's PC the
    // window builds maximized+visible and JS paints a first frame,
    // then the surface goes white and the process vanishes with no
    // exit/panic lines -- the classic WebView2 GPU-process crash on
    // some drivers. Disabling GPU compositing/acceleration trades a
    // little smoothness for a renderer that stays alive. Must be set
    // before the first webview is created; respect a user override.
    let env_override =
        std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_some();
    let (gpu_pref, gpu_effective, gpu_fallback) = decide_gpu_mode(env_override);
    let _ = GPU_RUNTIME.set((gpu_pref, gpu_effective.clone(), gpu_fallback));
    log_line("boot", &format!(
        "gpu preference={gpu_pref} effective={gpu_effective} fallback={gpu_fallback}"));
    if env_override {
        log_line("boot", "WebView2 browser arguments overridden by environment");
    } else if gpu_pref {
        // Explicit user opt-in (Settings -> Appearance): simply
        // not forcing --disable-gpu lets WebView2 use its default
        // GPU compositing/video decode. Default remains software
        // rendering for old-hardware stability.
        log_line("boot", "WebView2 GPU acceleration requested by user preference");
    } else {
        std::env::set_var(
            "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
            "--disable-gpu",
        );
        log_line("boot", "WebView2 software rendering forced (disable-gpu)");
    }
    // Single instance is enforced ONLY by our own rendezvous above.
    // The tauri single-instance plugin used to run as a second,
    // competing guard: if an old instance was still alive it exited
    // the new launch and focused the old window, which reads as
    // "opens white, then closes immediately". Do not re-add it.
    let builder = tauri::Builder::default();
    let app = builder
        .register_asynchronous_uri_scheme_protocol("mivo-stream", |_ctx, request, responder| {
            let uri = request.uri().to_string();
            let query = uri.split('?').nth(1).unwrap_or("").to_string();
            let stream = query_param(&query, "u").unwrap_or_default();
            let referer = query_param(&query, "r").unwrap_or_default();
            let stream_headers = parse_proxy_headers(
                &query_param(&query, "h").unwrap_or_default());
            let session_id = query_param(&query, "sid")
                .filter(|v| valid_session_id(v));
            let local_id = query_param(&query, "f").unwrap_or_default();
            let local_file = query_param(&query, "file").unwrap_or_default();
            let range = request
                .headers()
                .get("range")
                .and_then(|v| v.to_str().ok())
                .map(|v| v.to_string());
            tauri::async_runtime::spawn(async move {
                let (status, headers, body) = if !local_id.is_empty() {
                    downloads::serve_local(&local_id, &local_file, range)
                } else {
                    // Every proxied request is named on entry: without
                    // this line a refused request and a request that
                    // never arrived looked identical from the player
                    // side (both are one hls.js networkError).
                    let proxy_host = host_of(&stream);
                    let ranged = range.is_some();
                    // Whether a referer and a session jar travelled with
                    // the request decides which fix applies when a CDN
                    // answers 403 for a playlist it signed itself: no
                    // cookie jar and an IP-bound url look identical from
                    // the player side.
                    log_line("proxy", &format!(
                        "proxy-in host={proxy_host} range={} referer={} sid={}",
                        if ranged { "yes" } else { "no" },
                        if referer.is_empty() { "no" } else { "yes" },
                        if session_id.is_some() { "yes" } else { "no" }));
                    match proxy_fetch_h(&stream, &referer, range,
                        &stream_headers, session_id.as_deref(), SCHEME_BASE).await {
                    Ok(x) => x,
                    Err(e) => {
                        // The failure text carries the signed URL;
                        // collapse it to the host before logging.
                        let msg: String = e.replace(stream.as_str(), proxy_host.as_str())
                            .chars().take(140).collect();
                        log_line("proxy", &format!("proxy-fail host={proxy_host} err={msg}"));
                        // A 502 without CORS headers reaches a media
                        // element but not hls.js's XHR: the engine then
                        // reports an opaque networkError and the real
                        // cause is lost.
                        (502, vec![
                            ("Content-Type".to_string(), "text/plain".to_string()),
                            ("Access-Control-Allow-Origin".to_string(), "*".to_string()),
                        ], e.into_bytes())
                    }
                } };
                let mut builder = tauri::http::Response::builder().status(status);
                for (k, v) in headers {
                    builder = builder.header(k, v);
                }
                let response = builder.body(body).unwrap_or_else(|_| {
                    tauri::http::Response::builder()
                        .status(502)
                        .body(Vec::new())
                        .expect("static response")
                });
                responder.respond(response);
            });
        })
        .setup(|app| {
            log_line("boot", "setup entered");
            let handle = app.handle().clone();
            let _ = APP_HANDLE.set(handle.clone());
            // Where the installer put libmpv-2.dll. Recorded before the
            // window exists: the first play can happen the moment it does.
            // A failure here is not fatal, the loader has its own list.
            {
                use tauri::Manager;
                match handle.path().resource_dir() {
                    Ok(dir) => {
                        let dir = dir.to_string_lossy().into_owned();
                        log_line("native", &format!("resource dir={dir}"));
                        mpv_window::set_resource_dir(dir);
                    }
                    Err(e) => log_line("native", &format!("no resource dir: {e}")),
                }
            }
            // Window first, everything else after it is on screen.
            // A setup error here used to exit the process silently
            // via .expect(); now the failure is logged verbatim.
            build_main_window(&handle).map_err(|e| {
                log_line("boot", &format!("FATAL: could not build main window: {e}"));
                e
            })?;
            #[cfg(all(target_os = "windows", feature = "devtools-port"))]
            if std::env::var("MIVO_NATIVE_OVERLAY_PROOF").ok().as_deref() == Some("1") {
                overlay_proof::start(&handle).map_err(|e| {
                    log_line("overlay-proof", &format!("setup failed: {e}"));
                    std::io::Error::new(std::io::ErrorKind::Other, e)
                })?;
            }
            // The native player reaches this proxy through a real socket.
            // A failure here leaves the custom scheme as the only front
            // door, which is today's behaviour, not a boot failure.
            loopback::start();
            log_line("boot", "main window on screen; deferring downloads init");
            spawn_render_watchdog(handle.clone());
            spawn_process_ticker();
            // Downloads init (disk index scan) runs off the startup
            // path, after the window exists, and can never block or
            // kill window creation.
            let dl_handle = handle.clone();
            std::thread::spawn(move || {
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    downloads::init(&dl_handle)
                }));
                match result {
                    Ok(()) => log_line("boot", "downloads init done"),
                    Err(_) => log_line("boot", "downloads init panicked (caught, app continues)"),
                }
            });
            log_line("boot", "setup done");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![app_log, crash_log_tail, stream_base, boot_args, save_brand_evidence, export_brand_evidence, render_heartbeat, set_gpu_pref, get_home, get_catalog_page, search_titles, get_details, get_manifest, get_streams, provider_search, provider_links, provider_search_ext, provider_links_ext, fetch_plugin_bytes, provider_specs, extract_stream, register_stream_session, probe_stream_size, find_season_trailer, mal_details, fetch_repository, fetch_mega_repositories, cast_photos, search_subtitles, download_subtitle, search_subtitles_free, download_subtitle_free, download_subtitle_url, search_subtitles_wyzie, download_subtitle_wyzie, download_subtitle_subf2m, google_sign_in, google_refresh, google_token_store, google_token_delete, subtitle_key_store, subtitle_key_load, subtitle_key_delete, google_drive_load, google_drive_save, open_external, app_info, check_update, download_update, install_update, downloads::download_start, downloads::download_list, downloads::download_pause, downloads::download_resume, downloads::download_cancel, downloads::download_delete, downloads::download_get_dir, downloads::download_set_dir, downloads::download_open_dir, page_text, mpv_window::mpv_play, mpv_window::mpv_stop, mpv_window::mpv_place, mpv_window::mpv_send, mpv_window::mpv_command, mpv_window::mpv_cursor, mpv_window::mpv_status, mpv_window::mpv_dll_path, subs_pick::subs_load_file, frame_export::frame_image_bytes, frame_export::frame_write, mpv_window::mpv_shader_presets])
        .build(tauri::generate_context!());
    let app = match app {
        Ok(app) => app,
        Err(e) => {
            log_line("boot", &format!("FATAL: tauri build failed: {e}"));
            std::process::exit(1);
        }
    };
    log_line("boot", "entering event loop");
    let boot_at = std::time::Instant::now();
    app.run(move |app, event| match event {
        tauri::RunEvent::Ready => log_line("boot", "event loop ready"),
        tauri::RunEvent::ExitRequested { code, api, .. } => {
            let early = boot_at.elapsed() < std::time::Duration::from_secs(15);
            let user_close = USER_CLOSE_REQUESTED.load(std::sync::atomic::Ordering::SeqCst);
            log_line("boot", &format!(
                "exit requested code={code:?} early={early} user_close={user_close}"));
            if (!early || user_close)
                && downloads::has_active_workers()
                && !EXIT_WAIT_DONE.load(std::sync::atomic::Ordering::SeqCst)
            {
                // Defer exit until download workers have actually
                // paused (bounded wait, off the UI thread): flagging
                // pause and exiting in the same breath could kill
                // the process mid-chunk-write. Partials stay
                // resumable; the re-issued exit passes the gate.
                api.prevent_exit();
                EXIT_WAIT_DONE.store(true, std::sync::atomic::Ordering::SeqCst);
                log_line("boot", "exit deferred: pausing download workers");
                let handle = app.clone();
                let exit_code = code.unwrap_or(0);
                tauri::async_runtime::spawn(async move {
                    downloads::shutdown_and_wait(
                        std::time::Duration::from_secs(5)).await;
                    log_line("boot", "download workers paused; exiting");
                    handle.exit(exit_code);
                });
            } else if !early || user_close {
                downloads::shutdown();
            }
            if early && !user_close {
                // Nothing in Mivo asks to exit at boot. Refuse a
                // mystery early exit and re-present the window
                // instead of vanishing right after opening.
                api.prevent_exit();
                log_line("boot", "early exit prevented; re-presenting main window");
                let handle = app.clone();
                let _ = app.clone().run_on_main_thread(move || {
                    if let Err(e) = build_main_window(&handle) {
                        log_line("boot", &format!("early-exit re-present failed: {e}"));
                    }
                });
            }
        }
        tauri::RunEvent::Exit => log_line("boot", "event loop exited"),
        tauri::RunEvent::WindowEvent { label, event, .. } => match event {
            tauri::WindowEvent::CloseRequested { .. } => {
                USER_CLOSE_REQUESTED.store(true, std::sync::atomic::Ordering::SeqCst);
                if label == "main" {
                    use tauri::Manager;
                    if let Some(w) = app.get_webview_window("main") {
                        save_window_geom(&w);
                    }
                }
                log_line("window", &format!("close requested ({label})"))
            }
            tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => {
                // The native picture is an owned top-level window:
                // re-place it synchronously with the move/resize
                // (WM_MOVE/WM_SIZE on our own window) so a drag
                // does not trail; the mpv thread's tick is the net.
                if label == "main" {
                    mpv_window::follow_owner_now();
                }
                // Throttled geometry save so a crash/power cut does
                // not lose the user's window placement.
                static LAST_GEOM_SAVE: Mutex<Option<std::time::Instant>> = Mutex::new(None);
                let due = {
                    let mut g = LAST_GEOM_SAVE.lock()
                        .unwrap_or_else(|e| e.into_inner());
                    let due = g.map(|t| t.elapsed() > std::time::Duration::from_secs(2))
                        .unwrap_or(true);
                    if due { *g = Some(std::time::Instant::now()); }
                    due
                };
                if due && label == "main" {
                    use tauri::Manager;
                    if let Some(w) = app.get_webview_window("main") {
                        save_window_geom(&w);
                    }
                }
            }
            tauri::WindowEvent::Destroyed => {
                log_line("window", &format!("window destroyed ({label})"))
            }
            tauri::WindowEvent::Focused(focused) => {
                log_line("window", &format!("window focused={focused} ({label})"))
            }
            _ => {}
        },
        _ => {}
    });
    log_line("boot", "run() returned; process exiting normally");
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_signed_url_never_reaches_the_log() {
        // mpv echoes the URL it was given, and a provider URL carries its
        // token in the query. The host stays, the query does not.
        let line = "Playing: https://cdn.example/v.m3u8?token=secret&exp=1 failed";
        let out = super::strip_url_query(line);
        assert!(!out.contains("token=secret"), "query survived: {out}");
        assert!(!out.contains("exp=1"), "query survived: {out}");
        assert!(out.contains("https://cdn.example/v.m3u8"), "host lost: {out}");
        assert!(out.contains("failed"), "the rest of the line was cut: {out}");
    }

    #[test]
    fn a_line_without_a_url_keeps_its_punctuation() {
        let line = "cplayer: could not open the file (error -13)";
        assert_eq!(super::strip_url_query(line), line);
        // A bare '?' at the end of a sentence is not a query either.
        assert_eq!(super::strip_url_query("what now? "), "what now ");
    }

    #[test]
    fn the_render_slot_is_waited_for_but_never_forever() {
        // Free slot: taken at once, no waiting.
        assert_eq!(super::slot_decision(false, 0), super::SlotDecision::Acquired);
        // Busy: wait, right up to the limit.
        assert_eq!(super::slot_decision(true, 0), super::SlotDecision::Wait);
        assert_eq!(super::slot_decision(true, 11_999), super::SlotDecision::Wait);
        // At the limit the attempt is given up rather than held.
        assert_eq!(super::slot_decision(true, 12_000), super::SlotDecision::GiveUp);
        assert_eq!(super::BROWSER_SLOT_WAIT_MS, 12_000);
    }

    #[test]
    fn the_render_budget_is_short_and_the_slot_waits_past_it() {
        // The budget is decided against the one-second start target, not
        // against the queue; the wait is longer than one render so a
        // caller can outlast the render ahead of it.
        assert_eq!(super::BROWSER_RENDER_BUDGET_MS, 8_000);
        assert!(super::BROWSER_SLOT_WAIT_MS > super::BROWSER_RENDER_BUDGET_MS);
    }

    #[test]
    fn a_walled_host_gets_its_webview_shot_back_after_ten_minutes() {
        let mut hosts = std::collections::HashMap::new();
        let t0 = std::time::Instant::now();
        let at = |s: u64| t0 + std::time::Duration::from_secs(s);
        assert!(super::host_attempt_allowed(&mut hosts, "sflix.to", at(0)));
        assert!(!super::host_attempt_allowed(&mut hosts, "sflix.to", at(60)));
        assert!(!super::host_attempt_allowed(&mut hosts, "sflix.to", at(599)));
        assert!(super::host_attempt_allowed(&mut hosts, "sflix.to", at(601)));
        // A different host has its own shot.
        assert!(super::host_attempt_allowed(&mut hosts, "hydrahd.app", at(0)));
        assert!(!super::host_attempt_allowed(&mut hosts, "hydrahd.app", at(30)));
        // Aged-out entries are pruned, not merely ignored: a host that
        // has not been tried in ten minutes is gone from the map.
        assert!(super::host_attempt_allowed(&mut hosts, "other.site", at(1300)));
        assert!(!hosts.contains_key("sflix.to"));
        assert!(!hosts.contains_key("hydrahd.app"));
        assert!(hosts.contains_key("other.site"));
    }

    #[test]
    fn evidence_stem_is_a_safe_file_name() {
        assert_eq!(super::evidence_stem("Akwam|720p|ar"), "Akwam-720p-ar");
        assert_eq!(super::evidence_stem("../../etc/passwd"), "etc-passwd");
        assert_eq!(super::evidence_stem(""), "record");
        assert_eq!(super::evidence_stem("///"), "record");
        assert_eq!(super::evidence_stem(&"x".repeat(200)).len(), 80);
    }

    use super::*;

    /// v1.8.54: a provider whose search redirects to another host used to
    /// yield nothing, because every result link lives on the new host and
    /// the same-site check compared against the spec base. The page's own
    /// canonical names the host it actually lives on.
    #[test]
    fn a_page_that_moved_hosts_still_yields_its_results() {
        let html = r#"<html><head><link rel="canonical" href="https://w.example.com" /></head>
<body><a href="https://w.example.com/%d9%81%d9%8a%d9%84%d9%85-up-2009-%d9%85%d8%aa%d8%b1%d8%ac%d9%85/">فيلم Up 2009 مترجم</a>
<a href="https://w.example.com/category/action/">اكشن</a></body></html>"#;
        let moved = parse_results(html, "https://example.com", "Example", "Up 2009");
        assert_eq!(moved.len(), 1, "the film row is kept: {moved:?}");
        assert!(moved[0].url.contains("up-2009"), "kept the row: {:?}", moved[0].url);
        // Without the canonical the same page yields nothing: that is the
        // bug, not a site that renders nothing.
        let bare = html.replace(
            "<link rel=\"canonical\" href=\"https://w.example.com\" />", "");
        assert!(parse_results(&bare, "https://example.com", "Example", "Up 2009").is_empty());
    }

    #[test]
    fn canonical_host_reads_both_shapes_and_refuses_junk() {
        assert_eq!(canonical_host(r#"<link rel="canonical" href="https://w.example.com/x">"#).as_deref(),
            Some("w.example.com"));
        assert_eq!(canonical_host(r#"<meta property="og:url" content="https://example.tv">"#).as_deref(),
            Some("example.tv"));
        assert_eq!(canonical_host("<html><body>no canonical</body></html>"), None);
        assert_eq!(canonical_host(r#"<link rel="canonical" href="/relative/path">"#), None);
    }

    #[test]
    fn fetch_retry_only_for_dropped_connections() {
        assert!(fetch_error_retryable("connection closed before message completed"));
        assert!(fetch_error_retryable("Connection reset by peer (os error 10054)"));
        assert!(!fetch_error_retryable("operation timed out"));
        assert!(!fetch_error_retryable("dns error: failed to lookup address"));
        assert!(!fetch_error_retryable("error sending request: client error (Connect)"));
    }

    #[test]
    fn cast_mononym_never_resolves_to_a_king() {
        // Bittersweet cast credit "Edward" is the Egyptian actor;
        // Wikipedia's exact-title page is Edward I with a painting.
        assert!(!cast_lookup_eligible("Edward"));
        assert!(cast_lookup_eligible("Ahmed Helmy"));
        assert!(cast_lookup_eligible("Mamoru Miyano"));
    }

    #[test]
    fn onclick_server_buttons_are_extracted() {
        // 2embed Gladiator page shape: servers behind go('…').
        let html = r#"<button onclick="go('https://vidsrc.buzz/embed/movie/98')">1</button>
            <button onclick="go('https://videm.buzz/embed/movie/98')">2</button>
            <iframe data-src="https://vidsrc.buzz/embed/movie/98"></iframe>"#;
        let out = extract_streams(html, "https://www.2embed.cc/embed/tt0172495", "srv");
        let urls: Vec<&str> = out.iter().map(|x| x.url.as_str()).collect();
        assert!(urls.contains(&"https://vidsrc.buzz/embed/movie/98"), "{urls:?}");
        assert!(urls.contains(&"https://videm.buzz/embed/movie/98"), "{urls:?}");
    }

    #[test]
    fn api_endpoint_is_embed_and_tmdb_recovery() {
        // AniWatch/Anikage JSON answer must route to extraction.
        let html = r#"<script>var c={"file":"https://anikage.example/api/stream?token=abc"};</script>"#;
        let out = extract_streams(html, "https://aniwatch.cx/watch/x", "srv");
        assert!(out.iter().all(|x| x.kind == "embed"), "{out:?}");
        assert_eq!(tmdb_id_in_page(r#"{"tmdb_id": 671}"#).as_deref(), Some("671"));
        assert_eq!(tmdb_id_in_page(r#"<div data-tmdb="603"></div>"#).as_deref(), Some("603"));
        assert_eq!(vidrift_embed("671", None, None),
            "https://embed.vidrift.net/embed/movie/671");
    }

    #[test]
    fn buzz_race_refs_and_url() {
        // Shape of the live vidsrc.buzz Gladiator player page.
        let html = r#"<base href="/pl/"><script>var Q = {"type":"movie","id":"tt0172495","ssr":{"status":"ok","servers":[{"ref":"aaaaaaaaaaaaaaaaaaaaaaaaaaaa","name":"Server VRS2-English"},{"ref":"bbbbbbbbbbbbbbbbbbbbbbbbbbbb","name":"Server VRH1-English"}]}};fetch('api.php?a=race&refs='+refs)</script>"#;
        let refs = buzz_refs(html);
        assert_eq!(refs.len(), 2);
        let api = buzz_race_url(html, "https://vidsrc.buzz/embed/movie/98", &refs).unwrap();
        assert!(api.starts_with("https://vidsrc.buzz/pl/api.php?a=race&refs="), "{api}");
        assert!(buzz_refs("<html>no player</html>").is_empty());
    }

    #[test]
    fn public_url_guard() {
        assert!(is_public_http_url("https://example.com/repo.json"));
        assert!(is_public_http_url("http://cdn.example.com:8080/v.m3u8"));
        assert!(!is_public_http_url("http://127.0.0.1:11470/manifest.json"));
        assert!(!is_public_http_url("http://localhost/admin"));
        assert!(!is_public_http_url("http://192.168.1.1/x"));
        assert!(!is_public_http_url("http://10.0.0.5/x"));
        assert!(!is_public_http_url("http://[::1]/x"));
        assert!(!is_public_http_url("https://user:pass@example.com/x"));
        assert!(!is_public_http_url("file:///etc/passwd"));
        assert!(!is_public_http_url("https://host.internal/x"));
        // v1.8.18 hardening ranges + numeric-host bypass forms.
        assert!(!is_public_http_url("http://100.64.0.1/x")); // CGNAT
        assert!(!is_public_http_url("http://198.18.0.1/x")); // benchmarking
        assert!(!is_public_http_url("http://240.0.0.1/x")); // reserved
        assert!(!is_public_http_url("http://[::ffff:127.0.0.1]/x"));
        assert!(!is_public_http_url("http://[2001:db8::1]/x"));
        assert!(!is_public_http_url("http://2130706433/x")); // decimal
        assert!(!is_public_http_url("http://0x7f000001/x")); // hex
        assert!(!is_public_http_url("http://127.1/x")); // short form
        assert!(is_public_http_url("https://8.8.8.8/x"));
    }

    #[test]
    fn range_parsing() {
        assert_eq!(parse_range("bytes=0-99", 1000), Some((0, 99)));
        assert_eq!(parse_range("bytes=900-", 1000), Some((900, 999)));
        assert_eq!(parse_range("bytes=-100", 1000), Some((900, 999)));
        assert_eq!(parse_range("bytes=1000-", 1000), None); // 416 case
        assert_eq!(parse_range("bytes=500-400", 1000), None);
        assert_eq!(parse_range("bytes=0-", 0), None);
        assert_eq!(parse_range("nonsense", 1000), None);
    }

    #[test]
    fn proxy_window_policy() {
        // Progressive files: small first-frame window.
        // First window (no range / range from 0) is the small
        // first-frame window; later windows stay 4 MB.
        assert_eq!(proxy_body_cap("https://cdn.example.com/v.mp4?sig=x", "video/mp4", false, None),
            MAX_FIRST_WINDOW);
        assert_eq!(proxy_body_cap("https://cdn.example.com/v.mp4", "video/mp4", false, Some(0)),
            MAX_FIRST_WINDOW);
        assert_eq!(proxy_body_cap("https://cdn.example.com/v.mp4", "video/mp4", false, Some(1048576)),
            MAX_FILE_WINDOW);
        assert_eq!(proxy_body_cap("https://cdn.example.com/watch", "video/webm", false, None),
            MAX_FIRST_WINDOW);
        // HLS segments stay whole; playlists never truncate.
        assert_eq!(proxy_body_cap("https://cdn.example.com/seg12.ts", "video/mp2t", false, None),
            MAX_SEGMENT_BODY);
        assert_eq!(proxy_body_cap("https://cdn.example.com/master.m3u8", "application/vnd.apple.mpegurl", true, None),
            MAX_PLAYLIST_BODY);
        // v1.8.35: resume ranges and extension-less direct reads
        // are bounded windows, never the 64 MB segment cap.
        assert_eq!(proxy_body_cap("https://cdn.example.com/watch", "application/octet-stream", false, Some(4_000_000)),
            MAX_FILE_WINDOW);
        assert_eq!(MAX_FIRST_WINDOW, 512 * 1024);
        // v1.8.45: mid-file (seek) windows are 4 MB: 1 MB meant one
        // upstream round trip per megabyte of seek read-ahead.
        assert_eq!(MAX_FILE_WINDOW, 4 * 1024 * 1024);
        // Upstream range is bounded to the window; small exact
        // ranges, suffix ranges and segments pass through.
        assert_eq!(proxy_request_range("https://cdn.example.com/v.mp4", Some("bytes=4000000-")).as_deref(),
            Some("bytes=4000000-8194303"));
        assert_eq!(proxy_request_range("https://cdn.example.com/v.mp4", Some("bytes=0-")).as_deref(),
            Some("bytes=0-524287"));
        assert_eq!(proxy_request_range("https://cdn.example.com/v.mp4", Some("bytes=100-199")).as_deref(),
            Some("bytes=100-199"));
        assert_eq!(proxy_request_range("https://cdn.example.com/v.mp4", Some("bytes=-500")).as_deref(),
            Some("bytes=-500"));
        assert_eq!(proxy_request_range("https://cdn.example.com/v.mp4", None).as_deref(),
            Some("bytes=0-524287"));
        assert_eq!(proxy_request_range("https://cdn.example.com/seg1.ts", Some("bytes=0-")).as_deref(),
            Some("bytes=0-"));
        assert_eq!(proxy_request_range("https://cdn.example.com/master.m3u8", None), None);
    }

    #[test]
    fn signature_policy_rules() {
        assert!(signature_policy("Valid", false).is_ok());
        assert!(signature_policy("Valid", true).is_ok());
        // Unsigned builds: accepted until signing lands, rejected
        // in strict mode.
        assert!(signature_policy("NotSigned", false).is_ok());
        assert!(signature_policy("NotSigned", true).is_err());
        // Signed but tampered/untrusted: always rejected.
        for bad in ["HashMismatch", "NotTrusted", "UnknownError", ""] {
            assert!(signature_policy(bad, false).is_err(), "{bad}");
            assert!(signature_policy(bad, true).is_err(), "{bad}");
        }
    }

    #[test]
    fn update_error_categories() {
        assert_eq!(update_error_category("operation timed out"), "timeout");
        assert_eq!(update_error_category("dns error: failed to lookup address"), "dns");
        assert_eq!(update_error_category("tls handshake eof"), "tls");
        assert_eq!(update_error_category("http status 403 Forbidden"), "http");
        assert_eq!(update_error_category("error decoding response body: expected value"), "invalid-response");
        assert_eq!(update_error_category("error sending request"), "network");
    }

    #[test]
    fn update_initial_url_allowlist() {
        // Run-pinned artifact + this repo's release installer only.
        assert!(classify_update_url(
            "https://nightly.link/mo12st/mivo/actions/runs/49792379214/mivo-desktop-windows.zip").is_ok());
        assert!(classify_update_url(
            "https://github.com/mo12st/mivo/releases/download/v1.6.0/Mivo_1.6.0_x64-setup.exe").is_ok());
        for bad in [
            // branch-latest (unpinned), other repo, lookalikes,
            // downgrade, credentials, odd port, direct blob hand-in
            "https://nightly.link/mo12st/mivo/workflows/mivo-desktop-windows/main/mivo-desktop-windows.zip",
            "https://nightly.link/evil/mivo/actions/runs/1/mivo-desktop-windows.zip",
            "https://nightly.link.evil.com/mo12st/mivo/actions/runs/1/mivo-desktop-windows.zip",
            "https://github.com/evil/mivo/releases/download/v1/Mivo-setup.exe",
            "http://nightly.link/mo12st/mivo/actions/runs/1/mivo-desktop-windows.zip",
            "https://user:pass@nightly.link/mo12st/mivo/actions/runs/1/mivo-desktop-windows.zip",
            "https://nightly.link:8443/mo12st/mivo/actions/runs/1/mivo-desktop-windows.zip",
            "https://productionresultssa3.blob.core.windows.net/actions-results/x/y.zip?sig=z",
        ] {
            assert!(classify_update_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn update_redirect_allowlist() {
        // The exact live chain that failed at 12:03/12:04.
        assert!(validate_update_redirect(UpdateKind::BuildArtifact,
            "https://productionresultssa3.blob.core.windows.net/actions-results/abc/artifacts/def.zip?sig=x").is_ok());
        assert!(validate_update_redirect(UpdateKind::BuildArtifact,
            "https://productionresultssa199.blob.core.windows.net/actions-results/abc/def.zip").is_ok());
        for bad in [
            "https://evil.blob.core.windows.net/actions-results/abc/def.zip",
            "https://productionresultssa3.blob.core.windows.net.evil.com/actions-results/abc/def.zip",
            "https://productionresultssa3.blob.core.windows.net/other/def.zip",
            "https://productionresultssa.blob.core.windows.net/actions-results/abc/def.zip",
            "http://productionresultssa3.blob.core.windows.net/actions-results/abc/def.zip",
            "https://release-assets.githubusercontent.com/x.zip",
        ] {
            assert!(validate_update_redirect(UpdateKind::BuildArtifact, bad).is_err(), "{bad}");
        }
        assert!(validate_update_redirect(UpdateKind::ReleaseAsset,
            "https://release-assets.githubusercontent.com/github-production-release-asset/1/x.exe?sig=y").is_ok());
        assert!(validate_update_redirect(UpdateKind::ReleaseAsset,
            "https://objects.githubusercontent.com/x.exe").is_ok());
        assert!(validate_update_redirect(UpdateKind::ReleaseAsset,
            "https://productionresultssa3.blob.core.windows.net/actions-results/a/b.zip").is_err());
    }

    #[test]
    fn update_digest_and_title_version() {
        assert!(is_sha256_hex(&"a".repeat(64)));
        assert!(!is_sha256_hex(&"a".repeat(63)));
        assert!(!is_sha256_hex(&"g".repeat(64)));
        assert_eq!(update_title_version("Desktop design v1.5.7").as_deref(), Some("1.5.7"));
        assert_eq!(update_title_version("Desktop v1.6.0: update pipeline").as_deref(), Some("1.6.0"));
        assert_eq!(update_title_version("no version here"), None);
    }

    #[test]
    fn proxy_rejects_non_media_behaviorally() {
        // JSON on a .mp4 URL and HTML on a playlist URL reject;
        // real media magic passes regardless of lying type.
        assert_eq!(proxy_reject_category(br#"{"error":"expired"}"#, "application/json"),
            Some("invalid-response"));
        assert_eq!(proxy_reject_category(b"<html>blocked</html>", "text/html"),
            Some("html-response"));
        assert_eq!(manifest_reject_category(b"<html>blocked</html>"),
            Some("html-response"));
        assert_eq!(proxy_reject_category(b"\0\0\0\x18ftypisom\0\0\0\0", "application/json"), None);
        assert_eq!(proxy_reject_category(b"#EXTM3U\n#EXTINF:6,\nseg.ts", "application/vnd.apple.mpegurl"), None);
        // Mid-file range slice starting on '{' is media, not JSON.
        assert_eq!(proxy_reject_category_at(b"{\x00\x01media", "video/mp4", Some(1048576)), None);
        assert_eq!(proxy_reject_category_at(b"{\"error\":1}", "application/json", Some(0)), Some("invalid-response"));
        // XML/image error bodies are not media.
        assert_eq!(proxy_reject_category(b"<?xml version=\"1.0\"?><Error><Code>AccessDenied</Code></Error>", "application/xml"), Some("invalid-response"));
        assert_eq!(proxy_reject_category(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A], "image/png"), Some("invalid-response"));
        // TS magic beats a lying image type.
        assert_eq!(proxy_reject_category(&[0x47, 0x40, 0x11, 0x10], "image/jpeg"), None);
        // XML root-element verdicts: comment/title mentions and
        // <errors> are not error bodies; doctype/unterminated
        // declarations cannot smuggle one past.
        assert_eq!(classify_proxy_body(b"<?xml?><!-- <error --><MPD/>"),
            Some("unsupported-manifest"));
        assert_eq!(classify_proxy_body(b"<!--c--><Error><Code>x</Code></Error>"),
            Some("invalid-response"));
        assert_eq!(classify_proxy_body(b"<errors><item/></errors>"), None);
        assert_eq!(classify_proxy_body(b"<!DOCTYPE x><Error/>"),
            Some("invalid-response"));
        assert_eq!(classify_proxy_body(b"<?xml version=\"1.0\""),
            Some("invalid-response"));
    }

    #[test]
    fn proxy_media_type_sniff() {
        let mp4 = b"\0\0\0\x18ftypisom\0\0\0\0";
        assert_eq!(effective_media_type("application/octet-stream", mp4,
            "https://cdn.example/v"), Some("video/mp4"));
        assert_eq!(effective_media_type("text/html", mp4,
            "https://cdn.example/v"), Some("video/mp4"));
        assert_eq!(effective_media_type("", &[0x1A, 0x45, 0xDF, 0xA3],
            "https://cdn.example/v"), Some("video/webm"));
        // A real upstream video type always wins over sniffing.
        assert_eq!(effective_media_type("video/webm", mp4,
            "https://cdn.example/v.mp4"), Some("video/webm"));
        // MPEG-TS served as image/jpeg from a .jpg path: header
        // and extension lie, sync bytes at 188 boundaries decide.
        let mut ts = vec![0u8; 564];
        ts[0] = 0x47; ts[1] = 0x40; ts[188] = 0x47; ts[376] = 0x47;
        assert_eq!(effective_media_type("image/jpeg", &ts,
            "https://cdn.example/seg1.jpg"), Some("video/mp2t"));
        assert_eq!(sniff_media_magic(&ts), Some("video/mp2t"));
        // Mid-file range slice: extension fallback.
        assert_eq!(effective_media_type("application/octet-stream",
            &[1, 2, 3], "https://cdn.example/movie.mkv?sig=x"),
            Some("video/webm"));
        assert_eq!(effective_media_type("", &[1, 2, 3],
            "https://cdn.example/page"), None);
        // v1.8.4: HTML/JSON masquerading as .mp4 is classified,
        // never dressed as video by the extension fallback.
        let html = b"<!DOCTYPE html><html><body>blocked</body></html>";
        assert_eq!(classify_proxy_body(html), Some("html-response"));
        assert_eq!(effective_media_type("application/octet-stream",
            html, "https://cdn.example/movie.mp4"), Some("text/html"));
        let json = br#"{"error":"expired"}"#;
        assert_eq!(classify_proxy_body(json), Some("invalid-response"));
        assert_eq!(effective_media_type("",
            json, "https://cdn.example/movie.mp4"),
            Some("application/json"));
        // Real media magic beats a lying text/html type.
        assert_eq!(classify_proxy_body(mp4), None);
        assert_eq!(classify_proxy_body(b"#EXTM3U\n#EXT-X-VERSION:3"),
            None);
        // v1.8.9: empty body and bare playlist header are invalid,
        // never playable HLS by MIME type alone.
        assert_eq!(classify_proxy_body(b""), Some("invalid-response"));
        assert_eq!(classify_proxy_body(b"#EXTM3U"),
            Some("unsupported-manifest"));
        assert_eq!(effective_media_type("application/vnd.apple.mpegurl",
            b"#EXTM3U", "https://cdn.example/master.m3u8"),
            Some("text/plain"));
        // v1.8.10: DASH manifests are unsupported-manifest, and
        // the header allowlist drops credentials/injection.
        assert_eq!(classify_proxy_body(
            b"<?xml version=\"1.0\"?><MPD><AdaptationSet/></MPD>"),
            Some("unsupported-manifest"));
        let raw = std::collections::BTreeMap::from([
            ("Origin".to_string(), "https://site.example/watch".to_string()),
            ("Cookie".to_string(), "session=secret".to_string()),
            ("Authorization".to_string(), "Bearer x".to_string()),
            ("User-Agent".to_string(), "UA\r\nInjected: 1".to_string()),
            ("Host".to_string(), "evil.example".to_string()),
        ]);
        let clean = sanitize_stream_headers(&raw);
        assert_eq!(clean.get("Origin").map(String::as_str),
            Some("https://site.example"));
        assert!(!clean.contains_key("Cookie"));
        assert!(!clean.contains_key("Authorization"));
        assert!(!clean.contains_key("Host"));
        assert!(!clean["User-Agent"].contains('\n'));
        let url = proxy_url_h("https://cdn.example/v.m3u8",
            "https://site.example/watch", &raw, None);
        assert!(url.contains("&h=") && !url.contains("secret"));
        let parsed = parse_proxy_headers(
            &query_param(url.split('?').nth(1).unwrap(), "h")
                .unwrap_or_default());
        assert_eq!(parsed.get("Origin").map(String::as_str),
            Some("https://site.example"));
        // Playlist segments/keys inherit the same context.
        let pl = rewrite_playlist_h(
            "#EXTM3U\n#EXTINF:4,\nseg1.ts\n",
            "https://cdn.example/master.m3u8",
            "https://site.example/watch", &raw, None);
        assert!(pl.contains("seg1.ts") && pl.contains("&h="));
    }


    #[test]
    fn declared_referer_beats_embed_page_url() {
        // AniWatch/Overgeared 2026-12-21: embed page declares the
        // stream host root as referer; sending the embed URL got
        // 200 text/html for the .m3u8. Declared wins, generically.
        let html = r#"<script>window.cfg={"file":"https://play.anien.top/hls/x/index.m3u8","referer":"https://play.anien.top/","needsProxy":true}</script>"#;
        let out = extract_streams(html,
            "https://anisrc.com/anilist/212888/1/sub", "AniWatch");
        let direct: Vec<_> = out.iter()
            .filter(|x| x.kind == "direct").collect();
        assert_eq!(direct.len(), 1);
        assert_eq!(direct[0].referer.as_deref(),
            Some("https://play.anien.top/"));
        // Headers-object shape, bare key, single declaration.
        let html2 = r#"<script>var c={headers:{Referer:"https://cdn.example/"},src:"https://media.example/v.m3u8"}</script>"#;
        let out2 = extract_streams(html2,
            "https://embed.example/e/1", "srv");
        assert_eq!(out2[0].referer.as_deref(),
            Some("https://cdn.example/"));
        // Several unrelated declarations: host match wins, no
        // guessing another server's referer for a third host.
        let declared = declared_referers(
            r#"{"referer":"https://a.example/","referer":"https://b.example/"}"#);
        assert_eq!(pick_declared_referer(&declared,
            "https://b.example/v.m3u8").as_deref(),
            Some("https://b.example/"));
        assert_eq!(pick_declared_referer(&declared,
            "https://c.example/v.m3u8"), None);
        // Live page shape: entity-escaped JSON in an attribute
        // (&quot;referer&quot;:&quot;https://play.anien.top/&quot;).
        assert_eq!(declared_referers(
            "&quot;referer&quot;:&quot;https://play.anien.top/&quot;"),
            vec!["https://play.anien.top/".to_string()]);
        // JS-escaped JSON config shape resolves too.
        assert_eq!(declared_referers(
            r#"{\"referer\":\"https:\/\/play.anien.top\/\"}"#),
            vec!["https://play.anien.top/".to_string()]);
        // No declaration / JS expression: nothing invented, the
        // caller keeps the embed page URL as before.
        assert!(declared_referers(
            "referer: document.referrer").is_empty());
        let out3 = extract_streams(
            r#"<video src="https://media.example/v.mp4">"#,
            "https://embed.example/e/1", "srv");
        assert_eq!(out3[0].referer, None);
    }

    #[test]
    fn html_is_never_an_hls_playlist() {
        // Wrong-referer CDN answer: 200 text/html for a .m3u8 URL.
        assert_eq!(manifest_reject_category(
            b"<!DOCTYPE html><html><body>blocked</body></html>"),
            Some("html-response"));
        assert_eq!(manifest_reject_category(
            br#"{"error":"bad referer"}"#),
            Some("invalid-response"));
        assert_eq!(manifest_reject_category(b""),
            Some("invalid-response"));
        assert_eq!(manifest_reject_category(b"#EXTM3U"),
            Some("unsupported-manifest"));
        assert_eq!(manifest_reject_category(
            b"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8\n"),
            None);
        assert_eq!(manifest_reject_category(
            b"\xef\xbb\xbf#EXTM3U\n#EXTINF:4,\nseg.ts\n"), None);
        // Binary segment bytes are not a manifest either (the
        // proxy only rejects them on a .m3u8 path).
        assert_eq!(manifest_reject_category(
            b"\x47\x40\x11\x10segmentbytes"),
            Some("unsupported-manifest"));
    }

    #[test]
    fn provider_session_cookies_are_scoped_and_isolated() {
        // v1.8.16: jar replay obeys Domain/Path/Secure/expiry,
        // providers cannot read each other's cookies, explicit
        // add-on secrets stay exact-host, and only the opaque id
        // ever rides a proxy URL / rewritten playlist.
        let provider = "test-provider-1816";
        let other = "test-other-1816";
        let mut headers = reqwest::header::HeaderMap::new();
        headers.append(reqwest::header::SET_COOKIE,
            "sess=abc; Domain=example.com; Path=/watch; Secure; Max-Age=3600"
                .parse().unwrap());
        headers.append(reqwest::header::SET_COOKIE,
            "hostonly=xyz; Path=/; Max-Age=3600".parse().unwrap());
        headers.append(reqwest::header::SET_COOKIE,
            "evil=no; Domain=other.com; Path=/".parse().unwrap());
        headers.append(reqwest::header::SET_COOKIE,
            "wide=no; Domain=com; Path=/".parse().unwrap());
        assert!(capture_set_cookies(provider,
            "https://www.example.com/watch/1", &headers));
        assert_eq!(cookie_header_for(provider,
            "https://cdn.example.com/watch/seg.ts").as_deref(),
            Some("sess=abc"));
        assert_eq!(cookie_header_for(provider,
            "https://www.example.com/watch/seg.ts").as_deref(),
            Some("sess=abc; hostonly=xyz"));
        assert_eq!(cookie_header_for(provider,
            "http://www.example.com/watch/seg.ts").as_deref(),
            Some("hostonly=xyz")); // Secure cookie withheld on http
        assert_eq!(cookie_header_for(provider,
            "https://www.example.com/other/seg.ts").as_deref(),
            Some("hostonly=xyz")); // Path scope
        assert_eq!(cookie_header_for(other,
            "https://www.example.com/watch/seg.ts"), None);
        assert_eq!(cookie_header_for(provider,
            "https://example.com.evil.com/watch/seg.ts"), None);
        // Deletion + expiry are honoured.
        let mut del = reqwest::header::HeaderMap::new();
        del.append(reqwest::header::SET_COOKIE,
            "sess=gone; Domain=example.com; Path=/watch; Max-Age=0"
                .parse().unwrap());
        assert!(capture_set_cookies(provider,
            "https://www.example.com/watch/1", &del));
        assert_eq!(cookie_header_for(provider,
            "https://cdn.example.com/watch/seg.ts"), None);
        assert_eq!(parse_http_date("Wed, 21 Oct 2015 07:28:00 GMT"),
            Some(1445412480));
        // Explicit add-on context: exact host/scheme only.
        let sid = register_explicit_session(provider,
            "https://cdn.example.com/v.m3u8",
            Some("tok=secret; theme=dark"), Some("Bearer hidden"))
            .expect("session id");
        assert_eq!(sid.len(), 32);
        assert!(cookie_header_for(provider,
            "https://cdn.example.com/seg.ts").unwrap()
            .contains("tok=secret"));
        assert!(!cookie_header_for(provider,
            "https://other.example.com/seg.ts").unwrap_or_default()
            .contains("tok=secret"));
        assert_eq!(secret_headers_for(provider,
            "https://cdn.example.com/seg.ts").len(), 1);
        assert!(secret_headers_for(provider,
            "https://other.example.com/seg.ts").is_empty());
        assert!(secret_headers_for(provider,
            "http://cdn.example.com/seg.ts").is_empty());
        let url = proxy_url_h("https://cdn.example.com/v.m3u8",
            "https://site.example/watch", &Default::default(),
            Some(&sid));
        assert!(url.contains(&format!("&sid={sid}")));
        assert!(!url.contains("secret") && !url.contains("hidden"));
        let pl = rewrite_playlist_h(
            "#EXTM3U\n#EXTINF:4,\nseg1.ts\n",
            "https://cdn.example.com/v.m3u8",
            "https://site.example/watch", &Default::default(),
            Some(&sid));
        assert!(pl.contains(&format!("&sid={sid}")));
        assert!(!pl.contains("secret"));
    }

    #[test]
    fn attr_of_reads_escaped_json_html() {
        // HiAnime/Anikoto API shape (live 2026-12-20, Overgeared):
        // HTML inside escaped JSON. Plain shape still works, and
        // data-src must not satisfy a src lookup either way.
        let esc = r#"{\"html\":\"<a data-number=\"1\" data-id=\"149892\" data-hash=\"aHR0cHM6Ly94L3N1Yg==\" data-ids=\"ab\/cd\">\"}"#;
        assert_eq!(attr_of(esc, "data-number").as_deref(), Some("1"));
        assert_eq!(attr_of(esc, "data-id").as_deref(), Some("149892"));
        assert_eq!(attr_of(esc, "data-hash").as_deref(),
            Some("aHR0cHM6Ly94L3N1Yg=="));
        assert_eq!(attr_of(esc, "data-ids").as_deref(), Some("ab/cd"));
        assert_eq!(attr_of("<a data-number=\"2\">", "data-number")
            .as_deref(), Some("2"));
        assert_eq!(attr_of(r#"<img data-src=\"x.png\">"#, "src"), None);
    }

    #[test]
    fn episode_anchor_follows_series_index() {
        // AnimeGG series page shape (Steins;Gate, live 2026-12-16):
        // search lands on /series/steins-gate, episodes are anchors.
        let html = r#"<a href="/steins-gate-episode-4">Episode 4</a>
            <a href="/steins-gate-episode-5">Episode 5</a>
            <a href="/steins-gate-episode-5#subbed">sub</a>
            <a href="/steins-gate-episode-15">Episode 15</a>
            <a href="/series/steins-gate">all</a>"#;
        let out = episode_anchor_targets(html,
            "https://www.animegg.org/series/steins-gate", Some(1), 5, None);
        assert_eq!(out, vec!["https://www.animegg.org/steins-gate-episode-5"]);
        // Wrong explicit season is rejected, bare ids never count.
        assert_eq!(explicit_episode_number("https://hianime.fm/watch/steinsgate-872"), None);
        assert_eq!(explicit_episode_number("https://x/watch/show?ep=5"), Some(5));
        assert_eq!(explicit_episode_number("الحلقة 5"), Some(5));
        assert_eq!(explicit_season_number("https://x/show-season-2-episode-5"), Some(2));
        let s2 = r#"<a href="/show-season-2-episode-5">Episode 5</a>"#;
        assert!(episode_anchor_targets(s2, "https://x/show", Some(1), 5, None).is_empty());
        assert_eq!(episode_anchor_targets(s2, "https://x/show", Some(2), 5, None).len(), 1);
        // v1.8.8 Grand Blue: season-3 index page with bare
        // episode anchors must not serve S1E10; ordinal and bare
        // sN season forms are explicit seasons too.
        assert_eq!(explicit_season_number("https://x/grand-blue-3rd-season"), Some(3));
        assert_eq!(explicit_season_number("https://x/grand-blue-s3-episode-10"), Some(3));
        let bare = r#"<a href="/episode-10">Episode 10</a>"#;
        assert!(episode_anchor_targets(bare,
            "https://x/anime/grand-blue-season-3", Some(1), 10, None).is_empty());
        assert_eq!(episode_anchor_targets(bare,
            "https://x/anime/grand-blue-season-3", Some(3), 10, None).len(), 1);
        // Link text naming the wrong season rejects too, and an
        // explicit right-season anchor outranks a bare one.
        let mixed = r#"<a href="/ep-10">Season 3 Episode 10</a>
            <a href="/grand-blue-season-1-episode-10">Episode 10</a>
            <a href="/episode-10">Episode 10</a>"#;
        let out = episode_anchor_targets(mixed, "https://x/anime/grand-blue",
            Some(1), 10, None);
        // v1.8.38 Attack on Titan: Final Season / Part 2 anchors
        // never serve S1E1 / S3E1; with a proven alternate
        // numbering the same anchors are the wanted episode.
        let fin = r#"<a href="/attack-on-titan-the-final-season-episode-1">Episode 1</a>"#;
        assert!(episode_anchor_targets(fin, "https://x/show", Some(1), 1, None).is_empty());
        assert_eq!(episode_anchor_targets(fin, "https://x/show", Some(4), 1, Some(17)).len(), 1);
        let part2 = r#"<a href="/attack-on-titan-season-3-part-2-episode-1">Episode 1</a>
            <a href="/attack-on-titan-season-3-episode-13">Episode 13</a>"#;
        assert!(episode_anchor_targets(part2, "https://x/show", Some(3), 1, None).is_empty());
        assert_eq!(episode_anchor_targets(part2, "https://x/show", Some(3), 1, Some(13)).len(), 2);
        assert_eq!(explicit_part_number("https://x/show-season-3-part-2"), Some(2));
        assert!(names_final_season("https://x/show-the-final-season"));
        assert_eq!(out.first().map(String::as_str),
            Some("https://x/grand-blue-season-1-episode-10"));
        assert!(!out.iter().any(|u| u.ends_with("/ep-10")));
        // v1.8.114 Apothecary Diaries Season 3 frame: recommended
        // other-work episode anchors on the picked page must not
        // be followed; only this work's own anchor survives.
        let rec = r#"<a href="/reborn-as-a-vending-machine-episode-3">Episode 3</a>
            <a href="/the-apothecary-diaries-season-3-episode-3">Episode 3</a>
            <a href="/some-other-show-episode-3">Episode 3</a>"#;
        let out = episode_anchor_targets(rec,
            "https://x/anime/the-apothecary-diaries-season-3",
            Some(3), 3, None);
        assert_eq!(out, vec![
            "https://x/the-apothecary-diaries-season-3-episode-3"]);
        // Opaque-id anchors with no identity anywhere still work.
        let opaque = r#"<a href="/watch/918273-episode-3">Episode 3</a>"#;
        assert_eq!(episode_anchor_targets(opaque,
            "https://x/anime/the-apothecary-diaries-season-3",
            Some(3), 3, None).len(), 1);
        // Watch anchors: recommended other works drop the same way.
        let watch = r#"<a href="/watch/reborn-as-a-vending-machine">w</a>
            <a href="/watch/the-apothecary-diaries-season-3">w</a>"#;
        assert_eq!(watch_anchor_targets(watch,
            "https://x/title/the-apothecary-diaries-season-3"),
            vec!["https://x/watch/the-apothecary-diaries-season-3"]);
    }

    #[test]
    fn zoko_config_decodes_to_direct_hls() {
        // window.__P shape from the live ZokoAnime player: base64 of
        // JSON XOR "otaku-embed-v1" (site's own obfuscate.js).
        use base64::Engine;
        let json = r#"{"src":"https://hls.example/master.m3u8?v=1","backup_src":"https://hls2.example/master.m3u8"}"#;
        let key = b"otaku-embed-v1";
        let xored: Vec<u8> = json.bytes().enumerate()
            .map(|(i, b)| b ^ key[i % key.len()]).collect();
        let blob = base64::engine::general_purpose::STANDARD.encode(xored);
        let html = format!(r#"<script>window.__P="{blob}"</script>"#);
        let out = zoko_streams(&html, "https://zokoanime.video/stream/mal/9253/5/sub", "HiAnime");
        assert_eq!(out.len(), 2);
        assert!(out[0].url.contains("master.m3u8"));
        assert_eq!(out[0].kind, "direct");
        assert!(zoko_streams("<html>none</html>", "https://x/", "y").is_empty());
    }

    #[test]
    fn dub_embeds_are_tagged_and_kept_inside_the_cap() {
        assert_eq!(dub_kind_of_embed(
            "https://zokoanime.video/stream/mal/9253/5/dub").as_deref(),
            Some("en"));
        assert_eq!(dub_kind_of_embed(
            "https://megaplay.buzz/stream/s-2/123/sub"), None);
        assert_eq!(dub_kind_of_embed(
            "https://example.com/watch/dubbed/5").as_deref(), Some("dub"));
        // Eight sub servers must not crowd the dub out of the cap.
        let mut urls: Vec<String> = (0..8)
            .map(|i| format!("https://zokoanime.video/stream/mal/1/1/sub?{i}"))
            .collect();
        urls.push("https://zokoanime.video/stream/mal/1/1/dub".into());
        let picked = select_sub_dub_embeds(urls);
        assert_eq!(picked.len(), 5);
        assert!(picked.iter().any(|u| u.ends_with("/dub")));
    }

    #[test]
    fn version_compare() {
        assert!(version_newer("1.3.0", "1.2.9"));
        assert!(!version_newer("1.2.9", "1.3.0"));
        assert!(!version_newer("1.3.0", "1.3.0"));
        assert!(version_newer("v2.0", "1.9.9"));
    }
    #[test]
    fn provider_adapter_kinds_are_explicit() {
        // v1.7.5 compatibility foundation: every curated spec
        // declares how it talks to its site; dispatch is by kind,
        // never by internal-name string matching.
        assert!(spec_of("Anim3rb").is_none());
        assert!(spec_of("Anime3rb").is_none());
        assert_eq!(spec_of("HiAnime").unwrap().kind, ProviderKind::Api);
        assert!(spec_of("Wecima").is_none()); // v1.8.103 no Arabic sources
        assert_eq!(spec_of("SFlix").unwrap().kind, ProviderKind::Generic);
        assert_eq!(PROVIDERS.len(), 10);
        assert!(PROVIDERS.iter().all(|p| !p.search.is_empty()));
        assert!(excluded_source_name("Anim3rb"));
        assert!(excluded_source_name("Anime3rbProvider"));
        assert!(excluded_source_url("https://video.vid3rb.com/player/x"));
        assert!(excluded_source_url("https://anime3rb.com:443/watch"));
        assert!(excluded_source_url("https://user@www.anime3rb.com/watch"));
        assert_eq!(host_of("https://user@cdn.example.com:8443/v.mp4"),
            "cdn.example.com");
        assert!(excluded_source_url("https://witanime.site/watch"));
    }

    #[test]
    fn direct_media_urls_skip_html_extraction() {
        assert_eq!(direct_media_kind("https://cdn.example/v/master.m3u8?tok=1"),
            Some("m3u8"));
        assert_eq!(direct_media_kind("https://cdn.example/movie.MP4"), Some("mp4"));
        assert_eq!(direct_media_kind("https://doodstream.com/e/abc123"), None);
        // A query value naming a file is not a direct stream.
        assert_eq!(direct_media_kind("https://x.example/watch?file=a.mp4"), None);
    }

    #[test]
    fn redirect_guard_refuses_private_hosts() {
        // The policy itself is reqwest plumbing; its decision fn is
        // is_public_http_url, exercised here for the redirect cases:
        // loopback/LAN/link-local/credential authorities refused,
        // ordinary public mirrors and CDNs allowed.
        for bad in ["http://127.0.0.1:8080/admin", "http://192.168.1.1/",
                    "http://10.0.0.5/x", "http://169.254.169.254/latest",
                    "http://localhost:47829/", "https://user:pass@evil.example/",
                    "http://[::1]/", "ftp://files.example/x"] {
            assert!(!is_public_http_url(bad), "{bad}");
        }
        for good in ["https://wecima.cc/watch/1",
                     "https://productionresultssa3.blob.core.windows.net/a.zip",
                     "http://cdn.example.net:8080/v.mp4"] {
            assert!(is_public_http_url(good), "{good}");
        }
    }

    #[test]
    fn report_fixes_episode_drive_and_subtitle_encoding() {
        // Explicit wrong episode/season in URL or <title> rejects;
        // unknown evidence stays allowed.
        assert!(wrong_episode_page(
            "https://x/show/episode-11",
            "<title>Show Episode 1</title>", Some(1), Some(1), None));
        assert!(wrong_episode_page(
            "https://x/show/watch",
            "<title>Show Season 3 Episode 10</title>",
            Some(1), Some(10), None));
        assert!(!wrong_episode_page(
            "https://x/show/watch",
            "<title>Show</title>", Some(1), Some(1), None));
        assert!(!wrong_episode_page(
            "https://x/show/episode-1",
            "<title>Show Episode 1</title>", Some(1), Some(1), None));
        // Drive revision changes when another device writes.
        let a = serde_json::json!({"id":"f","version":"1",
            "modifiedTime":"t1"});
        let b = serde_json::json!({"id":"f","version":"2",
            "modifiedTime":"t2"});
        assert_ne!(drive_revision(&a), drive_revision(&b));
        // ISO-8859-6 Arabic decodes as Arabic, not Windows-1252.
        let raw = [0xC7u8, 0xE1, 0xD3, 0xE1, 0xC7, 0xE5];
        let text = decode_subtitle_text(&raw, Some("ISO-8859-6"));
        assert!(text.chars().any(|c| ('\u{0600}'..='\u{06ff}')
            .contains(&c)), "{text}");
    }
}

#[cfg(test)]
mod subf2m_match_tests {
    use super::*;

    // What subf2m actually answered on the night of 24 Dec: every result the
    // search page listed for each title, the count it stated for that page,
    // and how many Arabic files the page itself held when asked.
    struct Fixture {
        title: &'static str,
        year: Option<i32>,
        season: Option<i64>,
        episodic: bool,
        cands: &'static [(&'static str, &'static str, usize)],
        arabic: &'static [(&'static str, usize)],
        legacy: Option<&'static str>,
        fixed: Option<&'static str>,
    }

    static FIXTURES: [Fixture; 8] = [
        Fixture {
            title: "Naruto Shippuden",
            year: Some(2007),
            season: Some(1),
            episodic: true,
            cands: &[
            ("naruto-shippuden", "Naruto Shippuden (2007)", 2016),
            ("naruto-shippuden-movie-4-the-lost-tower", "Naruto Shippuden Movie 4 - The Lost Tower (2009)", 17),
            ("naruto-shippuden-the-movie-bonds-2008", "Naruto Shippuden: The Movie - Bonds (2008)", 4),
            ("naruto-shippuden-ova-hashirama-senju-vs-madara-uchiha", "Naruto Shippuden: OVA Hashirama Senju vs Madara Uchiha (2012)", 1),
            ("naruto-shippden-the-movie", "Naruto Shippûden: The Movie (2007)", 1),
            ("naruto-shippuden-384-a-heart-filled-with-comrades-2014-1", "Naruto Shippuden 384 A Heart Filled With Comrades (2014)", 0),
            ("naruto-shippuden-384-a-heart-filled-with-comrades-2014", "Naruto Shippuden 384 A Heart Filled With Comrades (2014)", 0),
            ("naruto-shippuden-dance-of-war-live-action-short-film", "Naruto Shippuden - Dance of War (Live Action Short Film) (2015)", 1),
            ("naruto-shippuden-384-a-heart-filled-with-comrades", "Naruto Shippuden 384 A Heart Filled With Comrades (2014)", 0),
            ("naruto-shippuden-movie-5-blood-prison", "Naruto Shippuuden: Movie 5 - Blood Prison (2011)", 28),
            ],
            arabic: &[
            ("naruto-shippuden", 857),
            ("naruto-shippuden-movie-4-the-lost-tower", 3),
            ("naruto-shippuden-the-movie-bonds-2008", 0),
            ("naruto-shippuden-ova-hashirama-senju-vs-madara-uchiha", 0),
            ("naruto-shippden-the-movie", 0),
            ("naruto-shippuden-384-a-heart-filled-with-comrades-2014-1", 0),
            ("naruto-shippuden-384-a-heart-filled-with-comrades-2014", 0),
            ("naruto-shippuden-dance-of-war-live-action-short-film", 1),
            ("naruto-shippuden-384-a-heart-filled-with-comrades", 0),
            ("naruto-shippuden-movie-5-blood-prison", 3),
            ],
            legacy: Some("naruto-shippuden"),
            fixed: Some("naruto-shippuden"),
        },
        Fixture {
            title: "Spy x Family",
            year: Some(2022),
            season: Some(1),
            episodic: true,
            cands: &[
            ("spy-x-family", "SPY x FAMILY (2022)", 405),
            ("spy-x-family-season-2", "Spy x Family Season 2 (2023)", 174),
            ("spy-x-family-code-white-2023", "Spy x Family Code: White (2023) (2023)", 19),
            ("spy-x-family-part-2", "SPY x FAMILY Part 2 (2022)", 248),
            ("spy-x-family-season-3", "SPY x FAMILY - Season 3 (2022)", 93),
            ("spy-second-season", "SPY - Second Season (2012)", 10),
            ("spy-kids-armageddon", "Spy Kids: Armageddon (2023)", 88),
            ("spy-first-season", "Spy - First Season (2011)", 18),
            ("spy-2015", "Spy (2011)", 0),
            ("spy-2023", "Spy (2023)", 11),
            ],
            arabic: &[
            ("spy-x-family", 94),
            ("spy-x-family-season-2", 40),
            ("spy-x-family-code-white-2023", 2),
            ("spy-x-family-part-2", 59),
            ("spy-x-family-season-3", 0),
            ("spy-second-season", 1),
            ("spy-kids-armageddon", 4),
            ("spy-first-season", 8),
            ("spy-2015", 0),
            ("spy-2023", 3),
            ],
            legacy: Some("spy-x-family"),
            fixed: Some("spy-x-family"),
        },
        Fixture {
            title: "One Piece",
            year: Some(1999),
            season: Some(1),
            episodic: true,
            cands: &[
            ("one-piece-complete-series-wan-piisu-one-piece", "One Piece (1999)", 3631),
            ("one-piece-first-season", "One Piece - First Season (2023)", 160),
            ("one-piece-season-2", "ONE PIECE - Season 2 (2023)", 25),
            ("one-piece-episode-of-luffy", "One Piece: Episode of Luffy - Hand Island no Bouken (2012)", 6),
            ("one-piece-the-movie-9-episode-of-chopper-bloom-in-the-winter-miracle-sakura-episodo-obu-choppa-fuyu-ni-saku-kiseki-no-sakura", "One Piece Movie 9: Episode of Chopper Plus - Fuyu ni Saku, Kiseki no Sakura (2007)", 17),
            ("one-piece-the-movie-6baron-omatsuri-and-the-secret-island-omatsuri-danshaku-to-himitsu-no-shima", "One Piece Movie 6: Omatsuri Danshaku to Himitsu no Shima (2005)", 13),
            ("one-piece-movie-13-gold", "One Piece Film Gold (2016)", 45),
            ("one-piece-3d-gekisou-trap-coaster", "One Piece 3D: Gekisou! Trap Coaster (2011)", 2),
            ("one-piece-the-movie-3-choppers-kingdom-on-the-island-of-strange-animals-chinjou-shima-no-chopper-oukoku", "One Piece Movie 3: Chinjuu-jima no Chopper Oukoku (2002)", 18),
            ("one-piece-promotion-reflection", "One Piece: Promotion Reflection (2010)", 1),
            ],
            arabic: &[
            ("one-piece-complete-series-wan-piisu-one-piece", 1977),
            ("one-piece-first-season", 6),
            ("one-piece-season-2", 0),
            ("one-piece-episode-of-luffy", 3),
            ("one-piece-the-movie-9-episode-of-chopper-bloom-in-the-winter-miracle-sakura-episodo-obu-choppa-fuyu-ni-saku-kiseki-no-sakura", 5),
            ("one-piece-the-movie-6baron-omatsuri-and-the-secret-island-omatsuri-danshaku-to-himitsu-no-shima", 3),
            ("one-piece-movie-13-gold", 10),
            ("one-piece-3d-gekisou-trap-coaster", 1),
            ("one-piece-the-movie-3-choppers-kingdom-on-the-island-of-strange-animals-chinjou-shima-no-chopper-oukoku", 3),
            ("one-piece-promotion-reflection", 0),
            ],
            legacy: Some("one-piece-complete-series-wan-piisu-one-piece"),
            fixed: Some("one-piece-complete-series-wan-piisu-one-piece"),
        },
        Fixture {
            title: "Jujutsu Kaisen",
            year: Some(2020),
            season: Some(1),
            episodic: true,
            cands: &[
            ("jujutsu-kaisen-season-3", "Jujutsu Kaisen - Season 3 (2020)", 122),
            ("jujutsu-kaisen", "Jujutsu Kaisen (2020)", 228),
            ("jujutsu-kaisen-season-0", "Jujutsu Kaisen - Others (2020)", 0),
            ("jujutsu-kaisen-first-season", "Jujutsu Kaisen - First Season (2020)", 122),
            ("jujutsu-kaisen-second-season", "Jujutsu Kaisen - Second Season (2023)", 502),
            ("jujutsu-kaisen-0", "Jujutsu Kaisen 0: The Movie (Gekijouban Jujutsu Kaisen 0 / 劇場版 呪術廻戦 0) (2021)", 81),
            ("jujutsu-kaisen-execution-shibuya-incident-x-the-culling-game-begins-2025", "JUJUTSU KAISEN: Execution -Shibuya Incident x The Culling Game Begins- (2025) (2025)", 2),
            ("jujutsu-kaisen-hidden-inventory-premature-death-the-movie-2025", "JUJUTSU KAISEN: Hidden Inventory / Premature Death - The Movie (2025) (2025)", 11),
            ],
            arabic: &[
            ("jujutsu-kaisen-season-3", 7),
            ("jujutsu-kaisen", 85),
            ("jujutsu-kaisen-season-0", 0),
            ("jujutsu-kaisen-first-season", 64),
            ("jujutsu-kaisen-second-season", 108),
            ("jujutsu-kaisen-0", 12),
            ("jujutsu-kaisen-execution-shibuya-incident-x-the-culling-game-begins-2025", 0),
            ("jujutsu-kaisen-hidden-inventory-premature-death-the-movie-2025", 1),
            ],
            legacy: Some("jujutsu-kaisen-season-3"),
            fixed: Some("jujutsu-kaisen"),
        },
        Fixture {
            title: "Attack on Titan",
            year: Some(2013),
            season: Some(1),
            episodic: true,
            cands: &[
            ("attack-on-titan-the-movie-the-last-attack-2024", "Attack on Titan the Movie: The Last Attack (2024)", 15),
            ("attack-on-titan-2013", "Attack On Titan (2013)", 0),
            ("attack-on-titan", "Attack on Titan (2022)", 7),
            ("attack-on-titan-fourth-season", "Shingeki no Kyojin: The Final Season (Attack on Titan The Final Season) (2020)", 2),
            ("attack-on-titan-completion-2013-23-english-dubbed-subtitles", "Attack On Titan Completion 2013-23 English Dubbed Subtitles (2013)", 1),
            ("attack-on-titan-requiem-2025-1-season-0", "Attack on Titan: Requiem - Others (2025)", 1),
            ("attack-on-titan-smoke-signal-of-fight-back", "Attack on Titan: Smoke Signal of Fight Back (2015)", 0),
            ("attack-on-titan-crimson-bow-and-arrow", "Attack on Titan: Crimson Bow and Arrow (2014)", 3),
            ("attack-on-titan-live-avtion-2adiboyheckin", "Attack on Titan live avtion 2(adiboy.heck.in) (2015)", 0),
            ("attack-on-titan-part-2-end-of-the-world", "Shingeki no Kyojin Movie Part 2 (Attack on Titan II: End of the World) (2015)", 47),
            ],
            arabic: &[
            ("attack-on-titan-the-movie-the-last-attack-2024", 3),
            ("attack-on-titan-2013", 0),
            ("attack-on-titan", 0),
            ("attack-on-titan-fourth-season", 1),
            ("attack-on-titan-completion-2013-23-english-dubbed-subtitles", 0),
            ("attack-on-titan-requiem-2025-1-season-0", 1),
            ("attack-on-titan-smoke-signal-of-fight-back", 0),
            ("attack-on-titan-crimson-bow-and-arrow", 1),
            ("attack-on-titan-live-avtion-2adiboyheckin", 0),
            ("attack-on-titan-part-2-end-of-the-world", 4),
            ],
            legacy: Some("attack-on-titan-the-movie-the-last-attack-2024"),
            fixed: Some("attack-on-titan-crimson-bow-and-arrow"),
        },
        Fixture {
            title: "Demon Slayer: Kimetsu no Yaiba",
            year: Some(2019),
            season: Some(1),
            episodic: true,
            cands: &[
            ("gekijo-ban-kimetsu-no-yaiba-mugen-jo-hen-2025", "Demon Slayer: Kimetsu no Yaiba Infinity Castle (2025) (2025)", 81),
            ("demon-slayer-kimetsu-no-yaiba-the-hashira-meeting-arc-2020", "Demon Slayer: Kimetsu no Yaiba - The Hashira Meeting Arc (2020) (2020)", 1),
            ("demon-slayer-kimetsu-no-yaiba-opening-full-gurenge-cover-by-shironeko-lisa", "Demon Slayer: Kimetsu no Yaiba Opening Full - Gurenge | Cover by ShiroNeko【鬼滅の刃 / LiSA 紅蓮華 】 (2019)", 3),
            ("demon-slayer-kimetsu-no-yaiba-2019-opening-full", "Demon Slayer (Kimetsu no Yaiba) 2019 Opening Full (2019)", 1),
            ("demon-slayer-kimetsu-no-yaiba-tsuzumi-mansion-arc-2022", "Demon Slayer: Kimetsu no Yaiba - Tsuzumi Mansion Arc (2022)", 1),
            ("demon-slayer-to-the-hashira-training-kimetsu-no-yaiba-hashira-geiko-hen", "Demon Slayer : To the Hashira Training (Kimetsu no Yaiba - Hashira Geiko Hen) (2024)", 3),
            ("demon-slayer-the-movie-mugen-train", "Kimetsu no Yaiba Movie: Mugen Ressha-hen (Demon Slayer the Movie: Mugen Train) (2020)", 99),
            ("kimetsu-no-yaiba", "Kimetsu no Yaiba (Demon Slayer) (2019)", 349),
            ("kimetsu-no-yaiba-katanakaji-no-sato-hen-demon-slayer-swordsmith-village-arc", "Kimetsu no Yaiba: Katanakaji no Sato-hen (Demon Slayer: Swordsmith Village Arc) (2023)", 267),
            ("kimetsu-no-yaiba-yuukaku-hen-demon-slayer-entertainment-district-arc", "Kimetsu no Yaiba: Yuukaku-hen (Demon Slayer: Entertainment District Arc) (2021)", 365),
            ],
            arabic: &[
            ("gekijo-ban-kimetsu-no-yaiba-mugen-jo-hen-2025", 19),
            ("demon-slayer-kimetsu-no-yaiba-the-hashira-meeting-arc-2020", 0),
            ("demon-slayer-kimetsu-no-yaiba-opening-full-gurenge-cover-by-shironeko-lisa", 0),
            ("demon-slayer-kimetsu-no-yaiba-2019-opening-full", 0),
            ("demon-slayer-kimetsu-no-yaiba-tsuzumi-mansion-arc-2022", 0),
            ("demon-slayer-to-the-hashira-training-kimetsu-no-yaiba-hashira-geiko-hen", 1),
            ("demon-slayer-the-movie-mugen-train", 12),
            ("kimetsu-no-yaiba", 100),
            ("kimetsu-no-yaiba-katanakaji-no-sato-hen-demon-slayer-swordsmith-village-arc", 49),
            ("kimetsu-no-yaiba-yuukaku-hen-demon-slayer-entertainment-district-arc", 111),
            ],
            legacy: Some("demon-slayer-kimetsu-no-yaiba-the-hashira-meeting-arc-2020"),
            fixed: Some("kimetsu-no-yaiba"),
        },
        Fixture {
            title: "Kaiju No. 8",
            year: Some(2024),
            season: Some(1),
            episodic: true,
            cands: &[
            ("kaiju-no-8-season-2", "Kaiju No. 8 - Season 2 (2024)", 102),
            ("kaiju-no-8-hoshinas-day-off-season-0-2025", "Kaiju No. 8: Hoshina&#39;s Day Off - Extras (Complete Series) (2025)", 2),
            ("kaiju-no-8-mission-recon-2025", "Kaiju No. 8: Mission Recon (2025)", 4),
            ("kaijuu-8-gou-kaiju-no-8", "Kaijuu 8-gou (Kaiju No. 8) (2024)", 102),
            ("the-war-of-the-gargantuas", "The War of the Gargantuas (Furankenshutain no kaijû: Sanda tai Gaira) (1966)", 2),
            ("children-of-the-sea", "Kaijuu no Kodomo (Children of the Sea) (2019)", 24),
            ("son-of-godzilla-kaijt-no-kessen-gojira-no-musuko", "Son of Godzilla (Kaijûtô no kessen: Gojira no musuko) (1967)", 7),
            ("kaiju-girl-caramelise-season-1-2026", "KAIJU GIRL CARAMELISE - Season 1 (2026)", 28),
            ("kaij-daisens", "Kaijû daisensô (1965)", 8),
            ("kaiju-club", "Kaiju Club (2017)", 1),
            ],
            arabic: &[
            ("kaiju-no-8-season-2", 10),
            ("kaiju-no-8-hoshinas-day-off-season-0-2025", 0),
            ("kaiju-no-8-mission-recon-2025", 1),
            ("kaijuu-8-gou-kaiju-no-8", 16),
            ("the-war-of-the-gargantuas", 0),
            ("children-of-the-sea", 6),
            ("son-of-godzilla-kaijt-no-kessen-gojira-no-musuko", 1),
            ("kaiju-girl-caramelise-season-1-2026", 1),
            ("kaij-daisens", 3),
            ("kaiju-club", 0),
            ],
            legacy: Some("kaiju-no-8-season-2"),
            fixed: Some("kaijuu-8-gou-kaiju-no-8"),
        },
        Fixture {
            title: "Oshi no Ko",
            year: Some(2023),
            season: Some(1),
            episodic: true,
            cands: &[
            ("oshi-no-ko-the-final-act-2024", "Oshi no Ko: The Final Act (2024)", 7),
            ("oshi-no-ko-my-star", "Oshi no Ko (My Star / [推しの子]) (2023)", 164),
            ("oshi-no-ko-season-3", "【OSHI NO KO】 - Season 3 (2023)", 38),
            ("oshinoko-2024-season-1-2024", "Oshinoko (推しの子) - Season 1 (2024)", 6),
            ("my-fair-prince-prince-of-push-oshi-no-ojisama", "My Fair Prince (Prince of Push / Oshi no Ojisama / 推しの王子様) (2021)", 27),
            ("watashi-no-oshi-wa-akuyaku-reijou-im-in-love-with-the-villainess", "Watashi no Oshi wa Akuyaku Reijou. (I&#39;m in Love with the Villainess) (2023)", 35),
            ("oshi-ga-budoukan-ittekuretara-shinu", "Oshi ga Budoukan Ittekuretara Shinu (2020)", 13),
            ("oshi-is-fully-in-bloom-2024", "Oshi Is Fully in Bloom (2024) (2024)", 1),
            ("mute-samurai-oshi-samurai", "Mute Samurai (Oshi Samurai) (1973)", 1),
            ],
            arabic: &[
            ("oshi-no-ko-the-final-act-2024", 1),
            ("oshi-no-ko-my-star", 29),
            ("oshi-no-ko-season-3", 0),
            ("oshinoko-2024-season-1-2024", 1),
            ("my-fair-prince-prince-of-push-oshi-no-ojisama", 7),
            ("watashi-no-oshi-wa-akuyaku-reijou-im-in-love-with-the-villainess", 6),
            ("oshi-ga-budoukan-ittekuretara-shinu", 9),
            ("oshi-is-fully-in-bloom-2024", 0),
            ("mute-samurai-oshi-samurai", 0),
            ],
            legacy: Some("oshi-no-ko-the-final-act-2024"),
            fixed: Some("oshi-no-ko-my-star"),
        },
    ];

    fn html_of(f: &Fixture) -> String {
        let mut s = String::new();
        for (slug, name, count) in f.cands {
            s.push_str(&format!(
                "<li>\n<div class=\"title\"> <a href=\"/subtitles/{slug}\">{name} </a> </div>\n\
                 <div class=\"subtle count\"> {count} subtitles </div>\n</li>\n"));
        }
        s
    }

    // The matcher as it shipped: the highest word count wins, and the one
    // page it lands on is the only one it ever asks for.
    fn legacy_pick(html: &str, title: &str) -> Option<String> {
        let words: Vec<String> = title.to_lowercase()
            .split(|ch: char| !ch.is_alphanumeric())
            .filter(|w| w.chars().count() > 2).map(|w| w.to_string()).collect();
        let mut best: Option<(usize, String)> = None;
        for href in hrefs_under(html, "/subtitles/") {
            let slug = href.trim_start_matches("/subtitles/").to_string();
            if slug.is_empty() || slug.contains('/') { continue; }
            let score = words.iter().filter(|w| slug.contains(w.as_str())).count();
            if score > 0 && best.as_ref().map(|(b, _)| score > *b).unwrap_or(true) {
                best = Some((score, slug));
            }
        }
        best.map(|(_, s)| s)
    }

    // The count the search page states for a result: every language, not
    // Arabic. Read from the candidate table, which is where the page's own
    // number lives.
    fn stated_count(f: &Fixture, slug: &str) -> usize {
        f.cands.iter().find(|(s, _, _)| *s == slug).map(|(_, _, n)| *n).unwrap_or(0)
    }

    // The Arabic files that same page answered: a different fact, from a
    // different field.
    fn arabic_files(f: &Fixture, slug: &str) -> usize {
        f.arabic.iter().find(|(s, _)| *s == slug).map(|(_, n)| *n).unwrap_or(0)
    }

    // Rank, then walk until a page answers with files, exactly as the
    // command does; only the network is replaced by the recorded counts.
    fn fixed_pick(f: &Fixture) -> Option<String> {
        let cands = subf2m_candidates(&html_of(f));
        let ranked = subf2m_rank(&cands, f.title, f.year, f.season, f.episodic);
        for cand in subf2m_walk(&ranked, SUBF2M_WALK_PRIMARY) {
            if arabic_files(f, &cand.slug) > 0 { return Some(cand.slug); }
        }
        None
    }

    fn cand(slug: &str, name: &str, count: usize) -> Subf2mCandidate {
        Subf2mCandidate {
            slug: slug.to_string(),
            name: name.to_string(),
            year: subf2m_name_year(name),
            count,
        }
    }

    // The parser reads the page as the results it lists: one candidate per
    // result, with the name, the year and the count the page prints. The
    // count here is the page's own total, which is the candidate field.
    #[test]
    fn the_search_page_reads_as_its_results() {
        let f = &FIXTURES[4];
        let slug = "attack-on-titan-the-movie-the-last-attack-2024";
        let cands = subf2m_candidates(&html_of(f));
        assert_eq!(cands.len(), f.cands.len(), "one candidate per result");
        let film = cands.iter().find(|c| c.slug == slug)
            .expect("the 2024 film is one of the results");
        assert_eq!(film.name, "Attack on Titan the Movie: The Last Attack (2024)",
            "the name the page prints");
        assert_eq!(film.year, Some(2024), "the year the page prints");
        assert_eq!(film.count, stated_count(f, slug), "the count the page states");
    }

    // The page states its total across every language, and the Arabic field
    // is what the walk has to judge by. For this page they disagree, which is
    // why they are two fields and two tests: its total looks fat and its
    // Arabic page is thin.
    #[test]
    fn the_arabic_count_is_judged_apart_from_the_stated_total() {
        let f = &FIXTURES[4];
        let slug = "attack-on-titan-the-movie-the-last-attack-2024";
        let stated = stated_count(f, slug);
        let arabic = arabic_files(f, slug);
        assert!(arabic < stated, "this page holds fewer Arabic files than its stated total");
        assert!(subf2m_should_try_alt(arabic), "a thin Arabic page is a reason to ask again");
        assert!(!subf2m_should_try_alt(stated), "the stated total alone would have looked fat");
    }

    // The acceptance table. Before: what the shipped matcher picked for each
    // title. After: what the fixed one picks.
    #[test]
    fn the_six_titles_before_and_after() {
        let expected = [
            ("Naruto Shippuden", "naruto-shippuden", "naruto-shippuden"),
            ("Spy x Family", "spy-x-family", "spy-x-family"),
            ("One Piece", "one-piece-complete-series-wan-piisu-one-piece",
             "one-piece-complete-series-wan-piisu-one-piece"),
            ("Jujutsu Kaisen", "jujutsu-kaisen-season-3", "jujutsu-kaisen"),
            ("Attack on Titan", "attack-on-titan-the-movie-the-last-attack-2024",
             "attack-on-titan-crimson-bow-and-arrow"),
            ("Demon Slayer: Kimetsu no Yaiba",
             "demon-slayer-kimetsu-no-yaiba-the-hashira-meeting-arc-2020",
             "kimetsu-no-yaiba"),
        ];
        for (title, before, after) in expected {
            let f = FIXTURES.iter().find(|f| f.title == title).expect("in the table");
            assert_eq!(legacy_pick(&html_of(f), f.title).as_deref(), Some(before),
                "{title}: the old matcher's page");
            assert_eq!(fixed_pick(f).as_deref(), Some(after), "{title}: the fixed matcher's page");
            assert!(arabic_files(f, after) > 0, "{title}: the page it lands on holds Arabic files");
        }
    }

    #[test]
    fn the_three_that_were_right_keep_their_counts() {
        let want = [("Naruto Shippuden", 857), ("Spy x Family", 94),
                    ("One Piece", 1977)];
        for (title, files) in want {
            let f = FIXTURES.iter().find(|f| f.title == title).unwrap();
            assert_eq!(arabic_files(f, f.fixed.unwrap()), files, "{title}");
        }
    }

    #[test]
    fn the_three_that_were_wrong_lose_their_page() {
        let f = FIXTURES.iter().find(|f| f.title == "Jujutsu Kaisen").unwrap();
        assert_eq!(arabic_files(f, "jujutsu-kaisen-season-3"), 7);
        assert_eq!(arabic_files(f, "jujutsu-kaisen"), 85);
        let f = FIXTURES.iter()
            .find(|f| f.title == "Demon Slayer: Kimetsu no Yaiba").unwrap();
        assert_eq!(arabic_files(f, "demon-slayer-kimetsu-no-yaiba-the-hashira-meeting-arc-2020"), 0);
        assert_eq!(arabic_files(f, "kimetsu-no-yaiba"), 100);
    }

    // Attack on Titan is the one title the fix cannot give the series page:
    // both pages that are the series answered 0 Arabic files, so no ranking
    // reaches them. What the fix does is take the 2024 film out of the top
    // spot instead of presenting it as the match.
    #[test]
    fn attack_on_titan_series_pages_hold_no_arabic() {
        let f = FIXTURES.iter().find(|f| f.title == "Attack on Titan").unwrap();
        assert_eq!(arabic_files(f, "attack-on-titan"), 0);
        assert_eq!(arabic_files(f, "attack-on-titan-2013"), 0);
        let picked = fixed_pick(f).expect("some page answers");
        assert_ne!(picked, "attack-on-titan-the-movie-the-last-attack-2024");
        assert!(arabic_files(f, &picked) > 0);
    }

    // Two titles that are not in the table, run cold through the same code.
    #[test]
    fn two_cold_titles() {
        for (title, before, after) in [
            ("Kaiju No. 8", "kaiju-no-8-season-2", "kaijuu-8-gou-kaiju-no-8"),
            ("Oshi no Ko", "oshi-no-ko-the-final-act-2024", "oshi-no-ko-my-star"),
        ] {
            let f = FIXTURES.iter().find(|f| f.title == title).unwrap();
            assert_eq!(legacy_pick(&html_of(f), f.title).as_deref(), Some(before), "{title}: before");
            assert_eq!(fixed_pick(f).as_deref(), Some(after), "{title}: after");
            assert!(arabic_files(f, after) > 0, "{title}: files on the page it picks");
        }
    }

    #[test]
    fn an_empty_page_does_not_end_the_search() {
        let cands = vec![
            cand("some-show-2019", "Some Show (2019)", 0),
            cand("some-show-season-1", "Some Show - Season 1 (2022)", 40),
        ];
        let ranked = subf2m_rank(&cands, "Some Show", Some(2019), Some(1), true);
        assert_eq!(ranked[0].slug, "some-show-2019", "the series page still ranks first");
        let walk = subf2m_walk(&ranked, SUBF2M_WALK_PRIMARY);
        assert_eq!(walk[0].slug, "some-show-season-1",
            "the walk skips the page the site itself says holds nothing");
    }

    #[test]
    fn a_film_or_a_season_does_not_outrank_the_series() {
        let cands = vec![
            cand("some-show-the-movie-2024", "Some Show: The Movie (2024)", 30),
            cand("some-show-season-3", "Some Show - Season 3 (2022)", 50),
            cand("some-show", "Some Show (2019)", 5),
        ];
        let ranked = subf2m_rank(&cands, "Some Show", Some(2019), Some(1), true);
        let order: Vec<&str> = ranked.iter().map(|c| c.slug.as_str()).collect();
        assert_eq!(order[0], "some-show", "the series page leads");
        let series = order.iter().position(|s| *s == "some-show").unwrap();
        assert!(series < order.iter().position(|s| *s == "some-show-the-movie-2024").unwrap());
        assert!(series < order.iter().position(|s| *s == "some-show-season-3").unwrap());
    }

    // The depth is a contract, so the test proves the number the command
    // actually walks with: four pages, and a fifth that is only reachable
    // when the depth itself is raised.
    #[test]
    fn the_walk_depth_is_the_one_the_command_uses() {
        assert_eq!(SUBF2M_WALK_PRIMARY, 4);
        assert_eq!(SUBF2M_WALK_ALT, 2);
        let mut cands: Vec<Subf2mCandidate> = Vec::new();
        for i in 1..=5 {
            cands.push(cand(
                &format!("some-show-season-{i}"),
                &format!("Some Show - Season {i} (2019)"),
                10,
            ));
        }
        let ranked = subf2m_rank(&cands, "Some Show", Some(2019), Some(1), true);
        let walk = subf2m_walk(&ranked, SUBF2M_WALK_PRIMARY);
        assert_eq!(walk.len(), SUBF2M_WALK_PRIMARY, "the walk stops at the named depth");
        assert_eq!(subf2m_walk(&ranked, SUBF2M_WALK_PRIMARY + 1).len(),
            SUBF2M_WALK_PRIMARY + 1, "and the depth is what stops it, not the list");
    }

    #[test]
    fn a_matching_year_still_beats_a_near_miss() {
        let cands = vec![
            cand("some-show-season-2-2023", "Some Show - Season 2 (2023)", 20),
            cand("some-show-season-2-2019", "Some Show - Season 2 (2019)", 20),
        ];
        let ranked = subf2m_rank(&cands, "Some Show", Some(2019), Some(2), true);
        assert_eq!(ranked[0].slug, "some-show-season-2-2019");
    }
}

#[cfg(test)]
mod subf2m_romaji_tests {
    use super::*;

    // The same night's answers, for two names of each title: the one the
    // catalogue shows and the romaji one the AniList identity step supplies.
    struct Query {
        name: &'static str,
        year: Option<i32>,
        season: Option<i64>,
        cands: &'static [(&'static str, &'static str, usize)],
        arabic: &'static [(&'static str, usize)],
    }

    static QUERIES: [Query; 8] = [
        Query {
            name: "Attack on Titan",
            year: Some(2013),
            season: Some(3),
            cands: &[
            ("attack-on-titan-the-movie-the-last-attack-2024", "Attack on Titan the Movie: The Last Attack (2024)", 15),
            ("attack-on-titan-2013", "Attack On Titan (2013)", 0),
            ("attack-on-titan", "Attack on Titan (2022)", 7),
            ("attack-on-titan-fourth-season", "Shingeki no Kyojin: The Final Season (Attack on Titan The Final Season) (2020)", 2),
            ("attack-on-titan-completion-2013-23-english-dubbed-subtitles", "Attack On Titan Completion 2013-23 English Dubbed Subtitles (2013)", 1),
            ("attack-on-titan-requiem-2025-1-season-0", "Attack on Titan: Requiem - Others (2025)", 1),
            ("attack-on-titan-smoke-signal-of-fight-back", "Attack on Titan: Smoke Signal of Fight Back (2015)", 0),
            ("attack-on-titan-crimson-bow-and-arrow", "Attack on Titan: Crimson Bow and Arrow (2014)", 3),
            ("attack-on-titan-live-avtion-2adiboyheckin", "Attack on Titan live avtion 2(adiboy.heck.in) (2015)", 0),
            ("attack-on-titan-part-2-end-of-the-world", "Shingeki no Kyojin Movie Part 2 (Attack on Titan II: End of the World) (2015)", 47),
            ],
            arabic: &[
            ("attack-on-titan-the-movie-the-last-attack-2024", 3),
            ("attack-on-titan-2013", 0),
            ("attack-on-titan", 0),
            ("attack-on-titan-fourth-season", 1),
            ("attack-on-titan-completion-2013-23-english-dubbed-subtitles", 0),
            ("attack-on-titan-requiem-2025-1-season-0", 1),
            ("attack-on-titan-smoke-signal-of-fight-back", 0),
            ("attack-on-titan-crimson-bow-and-arrow", 1),
            ("attack-on-titan-live-avtion-2adiboyheckin", 0),
            ("attack-on-titan-part-2-end-of-the-world", 4),
            ],
        },
        Query {
            name: "Shingeki no Kyojin",
            year: Some(2013),
            season: Some(3),
            cands: &[
            ("shingeki-no-kyojin-kuinaki-sentaku", "Shingeki no Kyojin: Kuinaki Sentaku (2014)", 28),
            ("shingeki-no-kyojin-attack-on-titan-third-season-2018", "Shingeki no Kyojin Season 3 (Attack on Titan Season 3) (2018)", 396),
            ("shingeki-no-kyojin-movie-3-kakusei-no-houkou", "Shingeki no Kyojin Movie 3 Kakusei no Houkou (2018)", 2),
            ("shingeki-no-kyojin-attack-on-titan-fourth-season", "Shingeki no Kyojin: The Final Season (Attack on Titan The Final Season) (2020)", 408),
            ("shingeki-no-kyojin-the-final-season-part-2-attack-on-titan-the-final-season-part-2", "Shingeki no Kyojin: The Final Season Part 2 (Attack on Titan The Final Season Part 2) (2022)", 362),
            ("attack-on-titan-fourth-season", "Shingeki no Kyojin: The Final Season (Attack on Titan The Final Season) (2020)", 2),
            ("shingeki-no-kyojin-attack-on-titan-hangeki-no-noroshi", "Shingeki no Kyojin - Hangeki no Noroshi (Attack on Titan: Counter Rockets) (2015)", 4),
            ("shingeki-no-kyojin-movie-2-jiyuu-no-tsubasa", "Shingeki no Kyojin Movie 2: Jiyuu no Tsubasa (2015)", 0),
            ("shingeki-no-kyojin-attack-on-titan-2015", "Shingeki no Kyojin Movie Part 1 (Attack on Titan: The Movie) (2015)", 49),
            ("shingeki-no-kyojin-season-3-specials-attack-on-titan-season-3-specials", "Shingeki no Kyojin Season 3 Specials (Attack on Titan Season 3 Specials)", 2),
            ],
            arabic: &[
            ("shingeki-no-kyojin-kuinaki-sentaku", 8),
            ("shingeki-no-kyojin-attack-on-titan-third-season-2018", 154),
            ("shingeki-no-kyojin-movie-3-kakusei-no-houkou", 2),
            ("shingeki-no-kyojin-attack-on-titan-fourth-season", 75),
            ("shingeki-no-kyojin-the-final-season-part-2-attack-on-titan-the-final-season-part-2", 62),
            ("attack-on-titan-fourth-season", 1),
            ("shingeki-no-kyojin-attack-on-titan-hangeki-no-noroshi", 0),
            ("shingeki-no-kyojin-movie-2-jiyuu-no-tsubasa", 0),
            ("shingeki-no-kyojin-attack-on-titan-2015", 4),
            ("shingeki-no-kyojin-season-3-specials-attack-on-titan-season-3-specials", 0),
            ],
        },
        Query {
            name: "My Hero Academia",
            year: Some(2016),
            season: Some(1),
            cands: &[
            ("my-hero-academia-vigilantes-season-2", "My Hero Academia: Vigilantes - Season 2 (2025)", 17),
            ("my-hero-academia-youre-next-2024", "My Hero Academia: You&#39;re Next (2024)", 10),
            ("my-hero-academia-vigilantes-season-1-2025", "My Hero Academia: Vigilantes - Season 1 (2025)", 69),
            ("my-hero-academia-heroes-rising", "Boku no Hero Academia the Movie 2: Heroes:Rising (My Hero Academia: Heroes Rising) (2019)", 34),
            ("boku-no-hiro-akademia-season-8", "My Hero Academia - Season 8 (2016)", 61),
            ("boku-no-hero-academia-my-hero-academia", "Boku no Hero Academia (My Hero Academia) (2016)", 0),
            ("boku-no-hero-academia-tv-2016", "Boku no Hero Academia (My Hero Academia) - First Season (2016)", 112),
            ("boku-no-hero-academia-yuuei-heroes-battle-my-hero-academia-ua-heroes-battle", "Boku no Hero Academia: Yuuei Heroes Battle (My Hero Academia: UA Heroes Battle) (2023)", 8),
            ("boku-no-hero-academia-the-movie-futari-no-hero-my-hero-academia-the-movie-two-heroes", "Boku no Hero Academia The Movie: Futari no Hero (My Hero Academia The Movie: Two Heroes) (2018)", 44),
            ("boku-no-hero-academia-all-might-rising-the-animation", "Boku no Hero Academia the Movie: Futari no Hero Specials (My Hero Academia: All Might Rising) (2019)", 13),
            ],
            arabic: &[
            ("my-hero-academia-vigilantes-season-2", 1),
            ("my-hero-academia-youre-next-2024", 1),
            ("my-hero-academia-vigilantes-season-1-2025", 16),
            ("my-hero-academia-heroes-rising", 4),
            ("boku-no-hiro-akademia-season-8", 12),
            ("boku-no-hero-academia-my-hero-academia", 0),
            ("boku-no-hero-academia-tv-2016", 47),
            ("boku-no-hero-academia-yuuei-heroes-battle-my-hero-academia-ua-heroes-battle", 4),
            ("boku-no-hero-academia-the-movie-futari-no-hero-my-hero-academia-the-movie-two-heroes", 11),
            ("boku-no-hero-academia-all-might-rising-the-animation", 7),
            ],
        },
        Query {
            name: "Boku no Hero Academia",
            year: Some(2016),
            season: Some(1),
            cands: &[
            ("boku-no-hero-academia-fifth-season", "Boku no Hero Academia - Fifth Season (2021)", 245),
            ("boku-no-hero-academia-5th-season-ona", "Boku no hero Academia 5th Season (ONA) (2022)", 6),
            ("boku-no-hero-academia-seventh-season", "Boku no Hero Academia - Seventh Season (2024)", 79),
            ("boku-no-hero-academia-sixth-season", "Boku no Hero Academia - Sixth Season (2022)", 383),
            ("boku-no-hero-academia-hlb", "Boku no Hero Academia HLB (2022)", 5),
            ("boku-no-hero-academia-the-movie-futari-no-hero-my-hero-academia-the-movie-two-heroes", "Boku no Hero Academia The Movie: Futari no Hero (My Hero Academia The Movie: Two Heroes) (2018)", 44),
            ("boku-no-hero-academia-2nd-season-2017", "Boku no Hero Academia - Second Season (2017)", 126),
            ("boku-no-hero-academia-memories", "Boku no Hero Academia: Memories (2024)", 6),
            ("boku-no-hero-academia-my-hero-academia", "Boku no Hero Academia (My Hero Academia) (2016)", 0),
            ("boku-no-hero-academia-ova1-save-rescue-training", "Boku no Hero Academia: Sukue! Kyuujo Kunren! (2016)", 12),
            ],
            arabic: &[
            ("boku-no-hero-academia-fifth-season", 135),
            ("boku-no-hero-academia-5th-season-ona", 4),
            ("boku-no-hero-academia-seventh-season", 24),
            ("boku-no-hero-academia-sixth-season", 76),
            ("boku-no-hero-academia-hlb", 1),
            ("boku-no-hero-academia-the-movie-futari-no-hero-my-hero-academia-the-movie-two-heroes", 11),
            ("boku-no-hero-academia-2nd-season-2017", 84),
            ("boku-no-hero-academia-memories", 6),
            ("boku-no-hero-academia-my-hero-academia", 0),
            ("boku-no-hero-academia-ova1-save-rescue-training", 3),
            ],
        },
        Query {
            name: "That Time I Got Reincarnated as a Slime",
            year: Some(2018),
            season: Some(1),
            cands: &[
            ("that-time-i-got-reincarnated-as-a-slime-season-4", "That Time I Got Reincarnated as a Slime - Season 4 (2018)", 106),
            ("that-time-i-got-reincarnated-as-a-slime-the-movie-tears-of-the-azure-sea-2026", "That Time I Got Reincarnated as a Slime the Movie: Tears of the Azure Sea (2026) (2026)", 6),
            ("tensei-shitara-slime-datta-ken-2nd-season-that-time-i-got-reincarnated-as-a-slime-season-2", "Tensei shitara Slime Datta Ken 2nd Season (That Time I Got Reincarnated as a Slime Season 2) (2021)", 68),
            ("tensei-shitara-slime-datta-ken-ova", "Tensei shitara Slime Datta Ken OAD (That Time I Got Reincarnated as a Slime OAD) (2019)", 8),
            ("tensei-shitara-slime-datta-ken", "Tensei shitara Slime Datta Ken (That Time I Got Reincarnated as a Slime) (2018)", 159),
            ("tensei-shitara-slime-datta-ken-3rd-season-that-time-i-got-reincarnated-as-a-slime-season-3", "Tensei shitara Slime Datta Ken 3rd Season (That Time I Got Reincarnated as a Slime Season 3) (2024)", 86),
            ("tensei-shitara-slime-datta-ken-coleus-no-yume-that-time-i-got-reincarnated-as-a-slime-coleus-dream", "Tensei shitara Slime Datta Ken: Coleus no Yume (That Time I Got Reincarnated as a Slime: Coleus&amp;#39; Dream) (2023)", 14),
            ("tensura-nikki-tensei-shitara-slime-datta-ken-the-slime-diaries-that-time-i-got-reincarnated-as-a-slime", "Tensura Nikki: Tensei shitara Slime Datta Ken (The Slime Diaries: That Time I Got Reincarnated as a Slime) (2021)", 49),
            ("tensei-shitara-slime-datta-ken-2nd-season-part-2", "Tensei shitara Slime Datta Ken 2nd Season Part 2 (That Time I Got Reincarnated as a Slime Season 2 Part 2) (2021)", 73),
            ("tensei-shitara-slime-datta-ken-movie-guren-no-kizuna-hen-that-time-i-got-reincarnated-as-a-slime-the-movie-scarlet-bond", "Tensei shitara Slime Datta Ken Movie: Guren no Kizuna-hen (That Time I Got Reincarnated as a Slime: The Movie - Scarlet Bond) (2022)", 26),
            ],
            arabic: &[
            ("that-time-i-got-reincarnated-as-a-slime-season-4", 1),
            ("that-time-i-got-reincarnated-as-a-slime-the-movie-tears-of-the-azure-sea-2026", 0),
            ("tensei-shitara-slime-datta-ken-2nd-season-that-time-i-got-reincarnated-as-a-slime-season-2", 20),
            ("tensei-shitara-slime-datta-ken-ova", 2),
            ("tensei-shitara-slime-datta-ken", 91),
            ("tensei-shitara-slime-datta-ken-3rd-season-that-time-i-got-reincarnated-as-a-slime-season-3", 10),
            ("tensei-shitara-slime-datta-ken-coleus-no-yume-that-time-i-got-reincarnated-as-a-slime-coleus-dream", 8),
            ("tensura-nikki-tensei-shitara-slime-datta-ken-the-slime-diaries-that-time-i-got-reincarnated-as-a-slime", 14),
            ("tensei-shitara-slime-datta-ken-2nd-season-part-2", 34),
            ("tensei-shitara-slime-datta-ken-movie-guren-no-kizuna-hen-that-time-i-got-reincarnated-as-a-slime-the-movie-scarlet-bond", 6),
            ],
        },
        Query {
            name: "Tensei Shitara Slime Datta Ken",
            year: Some(2018),
            season: Some(1),
            cands: &[
            ("tensei-shitara-slime-datta-ken", "Tensei shitara Slime Datta Ken (That Time I Got Reincarnated as a Slime) (2018)", 159),
            ("tensei-shitara-slime-datta-ken-2nd-season-that-time-i-got-reincarnated-as-a-slime-season-2", "Tensei shitara Slime Datta Ken 2nd Season (That Time I Got Reincarnated as a Slime Season 2) (2021)", 68),
            ("tensei-shitara-slime-datta-ken-coleus-no-yume-that-time-i-got-reincarnated-as-a-slime-coleus-dream", "Tensei shitara Slime Datta Ken: Coleus no Yume (That Time I Got Reincarnated as a Slime: Coleus&amp;#39; Dream) (2023)", 14),
            ("tensei-shitara-slime-datta-ken-2024", "Tensei Shitara Slime Datta Ken (2024) (2024)", 2),
            ("tensei-shitara-slime-datta-ken-movie-guren-no-kizuna-hen-that-time-i-got-reincarnated-as-a-slime-the-movie-scarlet-bond", "Tensei shitara Slime Datta Ken Movie: Guren no Kizuna-hen (That Time I Got Reincarnated as a Slime: The Movie - Scarlet Bond) (2022)", 26),
            ("tensei-shitara-slime-datta-ken-2nd-season-part-2", "Tensei shitara Slime Datta Ken 2nd Season Part 2 (That Time I Got Reincarnated as a Slime Season 2 Part 2) (2021)", 73),
            ("tensei-shitara-slime-datta-ken-ova", "Tensei shitara Slime Datta Ken OAD (That Time I Got Reincarnated as a Slime OAD) (2019)", 8),
            ("tensei-shitara-slime-datta-ken-season-3", "Tensei shitara Slime Datta Ken Season 3 (2024)", 8),
            ("tensei-shitara-slime-datta-ken-3rd-season-that-time-i-got-reincarnated-as-a-slime-season-3", "Tensei shitara Slime Datta Ken 3rd Season (That Time I Got Reincarnated as a Slime Season 3) (2024)", 86),
            ("tensura-nikki-tensei-shitara-slime-datta-ken-the-slime-diaries-that-time-i-got-reincarnated-as-a-slime", "Tensura Nikki: Tensei shitara Slime Datta Ken (The Slime Diaries: That Time I Got Reincarnated as a Slime) (2021)", 49),
            ],
            arabic: &[
            ("tensei-shitara-slime-datta-ken", 91),
            ("tensei-shitara-slime-datta-ken-2nd-season-that-time-i-got-reincarnated-as-a-slime-season-2", 20),
            ("tensei-shitara-slime-datta-ken-coleus-no-yume-that-time-i-got-reincarnated-as-a-slime-coleus-dream", 8),
            ("tensei-shitara-slime-datta-ken-2024", 1),
            ("tensei-shitara-slime-datta-ken-movie-guren-no-kizuna-hen-that-time-i-got-reincarnated-as-a-slime-the-movie-scarlet-bond", 6),
            ("tensei-shitara-slime-datta-ken-2nd-season-part-2", 34),
            ("tensei-shitara-slime-datta-ken-ova", 2),
            ("tensei-shitara-slime-datta-ken-season-3", 0),
            ("tensei-shitara-slime-datta-ken-3rd-season-that-time-i-got-reincarnated-as-a-slime-season-3", 10),
            ("tensura-nikki-tensei-shitara-slime-datta-ken-the-slime-diaries-that-time-i-got-reincarnated-as-a-slime", 14),
            ],
        },
        Query {
            name: "Kaguya-sama: Love is War",
            year: Some(2019),
            season: Some(1),
            cands: &[
            ("kaguya-sama-love-is-war", "Kaguya-sama: Love Is War (2019)", 6),
            ("kaguya-sama-love-is-war-season-2-kaguya-sama-wa-kokurasetai-tensai-tachi-no-renai-zunousen", "Kaguya-sama wa Kokurasetai? Tensai-tachi no Renai Zunousen (Kaguya-sama: Love Is War Season 2) (2020)", 65),
            ("kaguya-sama-love-is-war-final", "Kaguya-sama: Love Is War - Final (2021)", 4),
            ("kaguya-sama-love-is-war-mini", "Kaguya-sama: Love is War - Mini (Kaguya-sama wa Kokurasetai: Tensaitachi no Renai Zunosen - Mini) (2021)", 1),
            ("kaguya-sama-wa-kokurasetai-ultra-romantic-kaguya-sama-love-is-war-ultra-romantic", "Kaguya-sama wa Kokurasetai: Ultra Romantic (Kaguya-sama: Love Is War - Ultra Romantic) (2022)", 89),
            ("kaguya-sama-wa-kokurasetai-tensai-tachi-no-renai-zunousen", "Kaguya-sama wa Kokurasetai: Tensai-tachi no Renai Zunousen (Kaguya-sama: Love is War) (2019)", 85),
            ("kaguya-sama-wa-kokurasetai-tensai-tachi-no-renai-zunousen-ova", "Kaguya-sama wa Kokurasetai: Tensai-tachi no Renai Zunousen OVA (2021)", 6),
            ("kaguya-sama-wa-kokurasetai-first-kiss-wa-owaranai", "Kaguya-sama wa Kokurasetai: First Kiss wa Owaranai (2022)", 36),
            ("kaguya-sama-wa-kokurasetai-otona-e-no-kaidan-2025", "Kaguya-sama wa Kokurasetai: Otona e no Kaidan (2025) (2025)", 3),
            ("cosmic-princess-kaguya-2026", "Cosmic Princess Kaguya! (2026) (2026)", 9),
            ],
            arabic: &[
            ("kaguya-sama-love-is-war", 1),
            ("kaguya-sama-love-is-war-season-2-kaguya-sama-wa-kokurasetai-tensai-tachi-no-renai-zunousen", 37),
            ("kaguya-sama-love-is-war-final", 0),
            ("kaguya-sama-love-is-war-mini", 0),
            ("kaguya-sama-wa-kokurasetai-ultra-romantic-kaguya-sama-love-is-war-ultra-romantic", 39),
            ("kaguya-sama-wa-kokurasetai-tensai-tachi-no-renai-zunousen", 20),
            ("kaguya-sama-wa-kokurasetai-tensai-tachi-no-renai-zunousen-ova", 2),
            ("kaguya-sama-wa-kokurasetai-first-kiss-wa-owaranai", 9),
            ("kaguya-sama-wa-kokurasetai-otona-e-no-kaidan-2025", 0),
            ("cosmic-princess-kaguya-2026", 2),
            ],
        },
        Query {
            name: "Kaguya-sama wa Kokurasetai",
            year: Some(2019),
            season: Some(1),
            cands: &[
            ("kaguya-sama-love-is-war-season-2-kaguya-sama-wa-kokurasetai-tensai-tachi-no-renai-zunousen", "Kaguya-sama wa Kokurasetai? Tensai-tachi no Renai Zunousen (Kaguya-sama: Love Is War Season 2) (2020)", 65),
            ("kaguya-sama-wa-kokurasetai-tensai-tachi-no-renai-zunousen", "Kaguya-sama wa Kokurasetai: Tensai-tachi no Renai Zunousen (Kaguya-sama: Love is War) (2019)", 85),
            ("kaguya-sama-wa-kokurasetai-tensai-tachi-no-renai-zunousen-ova", "Kaguya-sama wa Kokurasetai: Tensai-tachi no Renai Zunousen OVA (2021)", 6),
            ("kaguya-sama-wa-kokurasetai-ultra-romantic-kaguya-sama-love-is-war-ultra-romantic", "Kaguya-sama wa Kokurasetai: Ultra Romantic (Kaguya-sama: Love Is War - Ultra Romantic) (2022)", 89),
            ("kaguya-sama-wa-kokurasetai-first-kiss-wa-owaranai", "Kaguya-sama wa Kokurasetai: First Kiss wa Owaranai (2022)", 36),
            ("kaguya-sama-wa-kokurasetai-otona-e-no-kaidan-2025", "Kaguya-sama wa Kokurasetai: Otona e no Kaidan (2025) (2025)", 3),
            ("kaguya-sama-love-is-war-mini", "Kaguya-sama: Love is War - Mini (Kaguya-sama wa Kokurasetai: Tensaitachi no Renai Zunosen - Mini) (2021)", 1),
            ("kaguya-sama-love-is-war", "Kaguya-sama: Love Is War (2019)", 6),
            ("kaguya-sama-love-is-war-final", "Kaguya-sama: Love Is War - Final (2021)", 4),
            ("cosmic-princess-kaguya-2026", "Cosmic Princess Kaguya! (2026) (2026)", 9),
            ],
            arabic: &[
            ("kaguya-sama-love-is-war-season-2-kaguya-sama-wa-kokurasetai-tensai-tachi-no-renai-zunousen", 37),
            ("kaguya-sama-wa-kokurasetai-tensai-tachi-no-renai-zunousen", 20),
            ("kaguya-sama-wa-kokurasetai-tensai-tachi-no-renai-zunousen-ova", 2),
            ("kaguya-sama-wa-kokurasetai-ultra-romantic-kaguya-sama-love-is-war-ultra-romantic", 39),
            ("kaguya-sama-wa-kokurasetai-first-kiss-wa-owaranai", 9),
            ("kaguya-sama-wa-kokurasetai-otona-e-no-kaidan-2025", 0),
            ("kaguya-sama-love-is-war-mini", 0),
            ("kaguya-sama-love-is-war", 1),
            ("kaguya-sama-love-is-war-final", 0),
            ("cosmic-princess-kaguya-2026", 2),
            ],
        },
    ];

    fn html_of(q: &Query) -> String {
        let mut s = String::new();
        for (slug, name, count) in q.cands {
            s.push_str(&format!(
                "<li>\n<div class=\"title\"> <a href=\"/subtitles/{slug}\">{name} </a> </div>\n\
                 <div class=\"subtle count\"> {count} subtitles </div>\n</li>\n"));
        }
        s
    }

    fn files(q: &Query, slug: &str) -> usize {
        q.arabic.iter().find(|(s, _)| *s == slug).map(|(_, n)| *n).unwrap_or(0)
    }

    // Rank and walk one name exactly as the command does.
    fn pick(q: &Query, limit: usize) -> Option<String> {
        let cands = subf2m_candidates(&html_of(q));
        let ranked = subf2m_rank(&cands, q.name, q.year, q.season, true);
        for cand in subf2m_walk(&ranked, limit) {
            if files(q, &cand.slug) > 0 { return Some(cand.slug); }
        }
        None
    }

    fn query(name: &str) -> &'static Query {
        QUERIES.iter().find(|q| q.name == name).expect("in the fixture")
    }

    // The whole chain: the name the catalogue shows, then the romaji name
    // when that answer was thin, keeping whichever answered with more.
    fn resolve(primary: &str, alt: &str) -> Option<(String, usize)> {
        let a = pick(query(primary), SUBF2M_WALK_PRIMARY);
        let a_files = a.as_deref().map(|s| files(query(primary), s)).unwrap_or(0);
        if !subf2m_should_try_alt(a_files) {
            return a.map(|s| (s, a_files));
        }
        let b = pick(query(alt), SUBF2M_WALK_ALT);
        let b_files = b.as_deref().map(|s| files(query(alt), s)).unwrap_or(0);
        if b_files > a_files {
            b.map(|s| (s, b_files))
        } else {
            a.map(|s| (s, a_files))
        }
    }

    // The acceptance for this change: Attack on Titan, third season, the
    // English name answers with one file, the romaji name with 154.
    #[test]
    fn attack_on_titan_reaches_the_154_file_page() {
        let en = query("Attack on Titan");
        assert_eq!(pick(en, SUBF2M_WALK_PRIMARY).as_deref(),
            Some("attack-on-titan-crimson-bow-and-arrow"));
        assert_eq!(files(en, "attack-on-titan-crimson-bow-and-arrow"), 1);
        let ro = query("Shingeki no Kyojin");
        assert_eq!(pick(ro, SUBF2M_WALK_ALT).as_deref(),
            Some("shingeki-no-kyojin-attack-on-titan-third-season-2018"));
        assert_eq!(files(ro, "shingeki-no-kyojin-attack-on-titan-third-season-2018"), 154);
        assert_eq!(resolve("Attack on Titan", "Shingeki no Kyojin").map(|(s, _)| s).as_deref(),
            Some("shingeki-no-kyojin-attack-on-titan-third-season-2018"));
    }

    // Three cold anime, romaji-named, not in the matcher's table.
    #[test]
    fn three_cold_romaji_titles() {
        let cases = [
            ("My Hero Academia", "Boku no Hero Academia",
             "boku-no-hero-academia-tv-2016", 47),
            ("That Time I Got Reincarnated as a Slime", "Tensei Shitara Slime Datta Ken",
             "tensei-shitara-slime-datta-ken", 91),
            ("Kaguya-sama: Love is War", "Kaguya-sama wa Kokurasetai",
             "kaguya-sama-wa-kokurasetai-tensai-tachi-no-renai-zunousen", 20),
        ];
        for (en, ro, want, want_files) in cases {
            let got = resolve(en, ro).expect("a page answers");
            assert_eq!(got.0, want, "{en}");
            assert_eq!(got.1, want_files, "{en}");
        }
    }

    // The romaji name is not always better, which is why the fat answer from
    // the first name is kept rather than replaced.
    #[test]
    fn a_fat_answer_from_the_first_name_is_kept() {
        let en = query("My Hero Academia");
        assert_eq!(pick(en, SUBF2M_WALK_PRIMARY).as_deref(),
            Some("boku-no-hero-academia-tv-2016"));
        assert_eq!(files(en, "boku-no-hero-academia-tv-2016"), 47);
        let ro = query("Boku no Hero Academia");
        assert_eq!(pick(ro, SUBF2M_WALK_ALT).as_deref(), Some("boku-no-hero-academia-ova1-save-rescue-training"));
        assert_eq!(files(ro, "boku-no-hero-academia-ova1-save-rescue-training"), 3);
        assert_eq!(resolve("My Hero Academia", "Boku no Hero Academia").map(|(s, _)| s).as_deref(),
            Some("boku-no-hero-academia-tv-2016"));
    }

    #[test]
    fn a_thin_answer_is_the_only_reason_to_ask_again() {
        assert!(subf2m_should_try_alt(0));
        assert!(subf2m_should_try_alt(1));
        assert!(subf2m_should_try_alt(5));
        assert!(!subf2m_should_try_alt(6));
        assert!(!subf2m_should_try_alt(12));
    }

    // "season-2018" is a year in the slug, not a season: reading it as one is
    // what kept the 154-file page out of the walk in the first place.
    #[test]
    fn a_year_after_the_word_season_is_not_a_season() {
        assert_eq!(subf2m_slug_season(&["show", "third", "season", "2018"]), Some(3));
        assert_eq!(subf2m_slug_season(&["show", "season", "3"]), Some(3));
        assert_eq!(subf2m_slug_season(&["show", "season", "2018"]), None);
        assert_eq!(subf2m_slug_season(&["show", "2019"]), None);
    }
    #[test]
    fn probe_verdict_needs_the_first_segment_not_the_manifest() {
        let media = "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\n#EXTINF:4,\nseg1.ts\n#EXTINF:4,\nseg2.ts\n";
        assert_eq!(first_segment_uri(media).as_deref(), Some("seg1.ts"));
        assert_eq!(first_bytes_category(&[0x47, 0x40, 0x11]), "media");
        assert_eq!(first_bytes_category(b"<html>no</html>"), "html");
        assert_eq!(first_bytes_category(b"{\"error\":1}"), "json-or-empty");
        assert_eq!(first_bytes_category(b""), "empty");
        assert_eq!(first_bytes_category(b"#EXTM3U\n#EXTINF:4,"), "manifest");
    }

    #[test]
    fn miruro_api_urls_drop_but_extensionless_streams_survive() {
        let html = "tracks:[{track:\"ssub\",providers:[{servers:[{headers:{Referer:\"https://miruro.to/\"},streams:[{url:\"https://a.example/api/watch?token=1\"}]},{headers:{Referer:\"https://miruro.to/\"},streams:[{url:\"https://b.example/v.m3u8?token=1\"}]},{headers:{Referer:\"https://miruro.to/\"},streams:[{url:\"https://c.example/stream/abc123?token=1\"}]}]}]}]";
        let out = miruro_streams(html, "Miruro");
        assert_eq!(out.len(), 2, "api dropped, m3u8 + extensionless kept");
        assert!(out.iter().all(|st| st.kind == "direct"));
        assert!(!out.iter().any(|st| st.url.contains("/api/")));
    }

}
