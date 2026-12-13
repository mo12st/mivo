//! Mivo desktop core (Rust).
//!
//! Real catalog data from public Cinemeta catalogs (no key):
//!   https://v3-cinemeta.strem.io/catalog/movie/top.json
//!   https://v3-cinemeta.strem.io/catalog/series/top.json
//!   https://v3-cinemeta.strem.io/catalog/movie/top/genre=Action.json
//!   https://v3-cinemeta.strem.io/catalog/series/top/genre=Drama.json
//!   https://v3-cinemeta.strem.io/meta/{movie|series}/{imdb_id}.json
//! No source/provider name is ever sent to the frontend surface.

use serde::Serialize;
use serde_json::Value;
use std::sync::Mutex;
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
    pub cast: Vec<String>,
    pub runtime: Option<String>,
    pub trailer_youtube_id: Option<String>,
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
}

static HOME_CACHE: Mutex<Option<HomeData>> = Mutex::new(None);

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent("MivoDesktop/0.2")
        .build()
        .map_err(|e| e.to_string())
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

fn item_of(v: &Value) -> Option<Item> {
    let id = s(v, "imdb_id").or_else(|| s(v, "id"))?;
    let title = s(v, "name")?;
    let media_type = s(v, "type").unwrap_or_else(|| "movie".to_string());
    let kind = if media_type == "series" {
        "Series".to_string()
    } else {
        "Movie".to_string()
    };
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
        genres: str_list(v, "genre"),
        cast: str_list(v, "cast"),
        runtime: s(v, "runtime"),
        trailer_youtube_id: trailer_id(v),
    })
}

async fn fetch_json(url: &str) -> Result<Value, String> {
    let resp = client()?
        .get(url)
        .send()
        .await
        .map_err(|_| "Could not connect to the internet".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Server responded with {}", resp.status().as_u16()));
    }
    resp.json::<Value>()
        .await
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
        .take(30)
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
    if let Ok(cache) = HOME_CACHE.lock() {
        if let Some(home) = cache.as_ref() {
            return Ok(home.clone());
        }
    }
    let specs: [(&str, String); 5] = [
        ("Trending Movies", format!("{BASE}/catalog/movie/top.json")),
        ("Trending Series", format!("{BASE}/catalog/series/top.json")),
        ("Anime", format!("{BASE}/catalog/series/top/genre=Animation.json")),
        ("Action", format!("{BASE}/catalog/movie/top/genre=Action.json")),
        ("Drama", format!("{BASE}/catalog/series/top/genre=Drama.json")),
    ];
    let mut rails: Vec<Rail> = Vec::new();
    for (title, url) in specs.iter() {
        if let Some(rail) = fetch_rail(title, url).await {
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

#[tauri::command]
async fn get_details(id: String, media_type: String) -> Result<Item, String> {
    let kind = if media_type == "series" { "series" } else { "movie" };
    let url = format!("{BASE}/meta/{kind}/{id}.json");
    let data = fetch_json(&url).await?;
    let meta = data.get("meta").ok_or("Title not found")?;
    item_of(meta).ok_or_else(|| "Title not found".to_string())
}

#[tauri::command]
fn app_info() -> AppInfo {
    AppInfo {
        name: "Mivo".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS.to_string(),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_home, get_details, app_info])
        .run(tauri::generate_context!())
        .expect("error while running Mivo desktop");
}
