use crate::{
    db::{self, call},
    state::AppState,
    util::{VISITOR_COOKIE, VISITOR_COOKIE_AGE, canonical_path, read_cookie, unix_time},
};
use axum::{
    Json, Router,
    extract::State,
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use uuid::Uuid;

#[derive(Deserialize)]
struct VisitRequest {
    path: String,
}

#[derive(Serialize)]
struct VisitorStats {
    uniques: i64,
    total: i64,
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/visit", post(record_visit))
        .route("/api/visitors", get(stats))
}

async fn record_visit(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<VisitRequest>,
) -> Response {
    let Some(path) = canonical_path(&input.path) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let existing_id = read_cookie(&headers, VISITOR_COOKIE, 32);
    let new_cookie = existing_id.is_none();
    let visitor_id = existing_id.unwrap_or_else(|| Uuid::new_v4().simple().to_string());
    let Some(now) = unix_time() else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };

    let db = Arc::clone(&state.db);
    let id = visitor_id.clone();
    if let Err(error) = call(db, move |connection| {
        db::write_visit(connection, &id, path, now)
    })
    .await
    {
        eprintln!("visitor database error: {error}");
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }

    let mut response = StatusCode::NO_CONTENT.into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    if new_cookie {
        let cookie = format!(
            "{VISITOR_COOKIE}={visitor_id}; Path=/; Max-Age={VISITOR_COOKIE_AGE}; HttpOnly; Secure; SameSite=Lax"
        );
        if let Ok(value) = HeaderValue::from_str(&cookie) {
            response.headers_mut().insert(header::SET_COOKIE, value);
        }
    }
    response
}

async fn stats(State(state): State<AppState>) -> Response {
    match call(Arc::clone(&state.db), db::query_stats).await {
        Ok((uniques, total)) => {
            let mut response = Json(VisitorStats { uniques, total }).into_response();
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(error) => {
            eprintln!("visitor stats database error: {error}");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}
