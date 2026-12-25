mod chat;
mod db;
mod state;
mod util;
mod visitors;

use axum::{Router, extract::DefaultBodyLimit};
use state::{AppState, ConnectionTracker, RateLimiter};
use std::{
    env,
    error::Error,
    fs,
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tokio::{net::TcpListener, sync::broadcast};

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error + Send + Sync>> {
    let address = env::var("VISITORS_ADDR").unwrap_or_else(|_| "127.0.0.1:8787".to_owned());
    let database =
        PathBuf::from(env::var_os("VISITORS_DB").unwrap_or_else(|| "visitors.sqlite3".into()));

    if let Some(parent) = database
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
    {
        fs::create_dir_all(parent)?;
    }

    let db = Arc::new(Mutex::new(db::open_database(&database)?));
    let (events, _) = broadcast::channel(256);
    let admin_token = env::var("CHAT_ADMIN_TOKEN")
        .ok()
        .filter(|token| token.len() >= 32)
        .map(|token| Arc::<str>::from(token));

    let state = AppState {
        db,
        events,
        connections: Arc::new(ConnectionTracker::new()),
        rate_limits: Arc::new(RateLimiter::new()),
        admin_token,
        allowed_origin: Arc::from(
            env::var("CHAT_ALLOWED_ORIGIN").unwrap_or_else(|_| "https://censera.space".to_owned()),
        ),
    };

    if state.admin_token.is_none() {
        eprintln!(
            "warning: CHAT_ADMIN_TOKEN is unset or too short, moderation endpoints are disabled"
        );
    }

    let app = Router::new()
        .merge(visitors::routes())
        .merge(chat::routes())
        .layer(DefaultBodyLimit::max(1_024))
        .with_state(state);

    let listener = TcpListener::bind(&address).await?;
    println!("Censera backend listening on {address}");

    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;

    Ok(())
}
