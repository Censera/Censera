use crate::{
    db::{self, ModerationResult, RenameResult, call},
    state::{AppState, ChatIdentity, ConnectionGuard, ServerEvent},
    util::{
        CHAT_COOKIE, CHAT_COOKIE_AGE, client_ip, hash_token, new_chat_token, read_cookie, unix_time,
    },
};
use axum::{
    Json, Router,
    extract::{
        Query, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use futures_util::{SinkExt, StreamExt, stream::SplitSink};
use serde::Deserialize;
use std::{
    sync::Arc,
    time::{Duration, Instant},
};
use subtle::ConstantTimeEq;
use tokio::{
    sync::broadcast,
    time::{MissedTickBehavior, interval},
};

const MAX_MESSAGE_CHARS: usize = 500;
const MAX_MESSAGE_BYTES: usize = 2_000;
const MAX_WS_BYTES: usize = 4_096;
const MAX_COMMAND_BYTES: usize = 512;
const HISTORY_LIMIT: usize = 100;
const MESSAGE_INTERVAL: Duration = Duration::from_secs(3);
const MESSAGE_BURST: usize = 5;
const MESSAGE_WINDOW: Duration = Duration::from_secs(30);
const COMMAND_INTERVAL: Duration = Duration::from_secs(1);
const COMMAND_BURST: usize = 8;
const COMMAND_WINDOW: Duration = Duration::from_secs(60);
const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(25);
const HEARTBEAT_TIMEOUT: Duration = Duration::from_secs(70);
const DEFAULT_BAN_SECONDS: u64 = 60 * 60;
const MAX_BAN_SECONDS: u64 = 60 * 60 * 24 * 365;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ClientCommand {
    #[serde(rename = "type")]
    kind: String,
    body: Option<String>,
}

#[derive(Deserialize)]
struct HistoryQuery {
    before: Option<i64>,
    limit: Option<usize>,
}

#[derive(Deserialize)]
struct DeleteRequest {
    id: i64,
}

#[derive(Deserialize)]
struct BanRequest {
    name: String,
    seconds: Option<u64>,
    permanent: Option<bool>,
}

#[derive(Deserialize)]
struct NameRequest {
    name: String,
}

#[derive(serde::Serialize)]
struct HistoryResponse {
    messages: Vec<crate::state::ChatMessage>,
    has_more: bool,
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/chat/session", get(session))
        .route("/api/chat/messages", get(history))
        .route("/api/chat/ws", get(websocket))
        .route("/api/chat/owner/claim", post(claim_owner))
        .route("/api/chat/admin/delete", post(delete_message))
        .route("/api/chat/admin/ban", post(ban))
        .route("/api/chat/admin/unban", post(unban))
}

async fn session(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let ip = client_ip(&headers);
    if !state.rate_limits.allow(
        format!("session:{ip}"),
        Duration::from_millis(100),
        30,
        Duration::from_secs(60),
    ) {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    }

    let existing_token = read_cookie(&headers, CHAT_COOKIE, 64);
    let new_cookie = existing_token.is_none();
    let token = existing_token.unwrap_or_else(new_chat_token);
    let hash = hash_token(&token);
    let Some(now) = unix_time() else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };

    let db = Arc::clone(&state.db);
    let identity_hash = hash;
    let identity_token = token.clone();
    let identity = match call(db, move |connection| {
        db::ensure_identity(connection, &identity_hash, &identity_token, now)
    })
    .await
    {
        Ok(identity) => identity,
        Err(error) => {
            eprintln!("chat identity database error: {error}");
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        }
    };

    let mut response = Json(serde_json::json!({
        "name": identity.name,
        "banned": identity.is_banned(now),
        "owner": identity.is_owner
    }))
    .into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));

    if new_cookie {
        let cookie = format!(
            "{CHAT_COOKIE}={token}; Path=/; Max-Age={CHAT_COOKIE_AGE}; HttpOnly; Secure; SameSite=Lax"
        );
        if let Ok(value) = HeaderValue::from_str(&cookie) {
            response.headers_mut().insert(header::SET_COOKIE, value);
        }
    }

    response
}

async fn claim_owner(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let origin = headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok());
    if origin != Some(state.allowed_origin.as_ref()) {
        return StatusCode::FORBIDDEN.into_response();
    }

    if let Err(status) = authorize_admin(&state, &headers) {
        return status.into_response();
    }

    let Some(token) = read_cookie(&headers, CHAT_COOKIE, 64) else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let identity_hash = hash_token(&token);

    match call(Arc::clone(&state.db), move |connection| {
        db::claim_owner(connection, &identity_hash)
    })
    .await
    {
        Ok(true) => StatusCode::NO_CONTENT.into_response(),
        Ok(false) => StatusCode::CONFLICT.into_response(),
        Err(error) => {
            eprintln!("chat owner claim database error: {error}");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

async fn history(State(state): State<AppState>, Query(query): Query<HistoryQuery>) -> Response {
    if query.before.is_some_and(|id| id <= 0) {
        return StatusCode::BAD_REQUEST.into_response();
    }

    let limit = query.limit.unwrap_or(HISTORY_LIMIT).clamp(1, HISTORY_LIMIT);
    let before = query.before;

    match call(Arc::clone(&state.db), move |connection| {
        db::load_messages(connection, before, limit)
    })
    .await
    {
        Ok((messages, has_more)) => {
            let mut response = Json(HistoryResponse { messages, has_more }).into_response();
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(error) => {
            eprintln!("chat history database error: {error}");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

async fn websocket(
    State(state): State<AppState>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Response {
    let origin = headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok());
    if origin != Some(state.allowed_origin.as_ref()) {
        return StatusCode::FORBIDDEN.into_response();
    }

    let Some(token) = read_cookie(&headers, CHAT_COOKIE, 64) else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let hash = hash_token(&token);
    let db = Arc::clone(&state.db);
    let identity_hash = hash;
    let identity = match call(db, move |connection| {
        db::load_identity(connection, &identity_hash)
    })
    .await
    {
        Ok(Some(identity)) => identity,
        Ok(None) => return StatusCode::UNAUTHORIZED.into_response(),
        Err(error) => {
            eprintln!("chat websocket identity error: {error}");
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        }
    };

    let ip = client_ip(&headers);
    let guard = match state.connections.register(&identity.hash, &ip) {
        Ok(guard) => guard,
        Err(reason) => return (StatusCode::TOO_MANY_REQUESTS, reason).into_response(),
    };

    ws.max_message_size(MAX_WS_BYTES)
        .max_frame_size(MAX_WS_BYTES)
        .write_buffer_size(1_024)
        .max_write_buffer_size(16 * 1024)
        .on_upgrade(move |socket| handle_socket(socket, state, identity, guard))
}

async fn handle_socket(
    socket: WebSocket,
    state: AppState,
    mut identity: ChatIdentity,
    _guard: ConnectionGuard,
) {
    let (mut sender, mut receiver) = socket.split();
    let mut events = state.events.subscribe();
    let now = unix_time().unwrap_or_default();
    let ready = ServerEvent::Ready {
        name: identity.name.clone(),
        can_send: !identity.is_banned(now),
        is_owner: identity.is_owner,
    };
    if !send_event(&mut sender, &ready).await {
        return;
    }

    let mut heartbeat = interval(HEARTBEAT_INTERVAL);
    heartbeat.set_missed_tick_behavior(MissedTickBehavior::Delay);
    heartbeat.tick().await;
    let mut last_pong = Instant::now();

    loop {
        tokio::select! {
            _ = heartbeat.tick() => {
                if last_pong.elapsed() > HEARTBEAT_TIMEOUT {
                    break;
                }
                if sender.send(Message::Ping(Vec::new().into())).await.is_err() {
                    break;
                }
            }
            incoming = receiver.next() => {
                let Some(Ok(frame)) = incoming else { break; };
                match frame {
                    Message::Text(text) => {
                        if text.len() > MAX_WS_BYTES {
                            if !send_error(&mut sender, "message_too_large", "That message is too large, yap less").await { break; }
                            continue;
                        }

                        let command = match serde_json::from_str::<ClientCommand>(text.as_str()) {
                            Ok(command) => command,
                            Err(_) => {
                                if !send_error(&mut sender, "invalid_request", "Ayayay").await { break; }
                                continue;
                            }
                        };

                        if command.kind != "message" {
                            if !send_error(&mut sender, "unknown_operation", "What are you trying to do!!").await { break; }
                            continue;
                        }

                        let Some(raw_body) = command.body else {
                            if !send_error(&mut sender, "empty_message", "Write something first").await { break; }
                            continue;
                        };

                        let body = raw_body
                            .replace("\r\n", "\n")
                            .replace('\r', "\n")
                            .trim()
                            .to_owned();

                        if body.is_empty() {
                            if !send_error(&mut sender, "empty_message", "Write something first").await { break; }
                            continue;
                        }

                        if body.starts_with('/') {
                            if body.len() > MAX_COMMAND_BYTES {
                                if !send_error(&mut sender, "command_too_long", "That command is too long, 9ll lia mn lcommnads").await { break; }
                                continue;
                            }
                            if !handle_command(&mut sender, &state, &mut identity, &body).await {
                                break;
                            }
                            continue;
                        }

                        if body.len() > MAX_MESSAGE_BYTES || body.chars().count() > MAX_MESSAGE_CHARS {
                            if !send_error(&mut sender, "message_too_long", "Messages are limited to 500 characters ajmi").await { break; }
                            continue;
                        }
                        if body.chars().any(|character| {
                            character.is_control() && character != '\n' && character != '\t'
                        }) {
                            if !send_error(&mut sender, "invalid_characters", "The message contains unsupported control characters ;/").await { break; }
                            continue;
                        }

                        if !state.rate_limits.allow(
                            format!("message:{}", identity.hash),
                            MESSAGE_INTERVAL,
                            MESSAGE_BURST,
                            MESSAGE_WINDOW,
                        ) {
                            if !send_error(&mut sender, "rate_limited", "Tcalma o bchwia 3lik").await { break; }
                            continue;
                        }

                        let Some(created_at) = unix_time() else {
                            if !send_error(&mut sender, "clock_error", "S3a mkhdamach").await { break; }
                            continue;
                        };
                        let hash = identity.hash.clone();
                        let message_body = body.clone();
                        match call(Arc::clone(&state.db), move |connection| {
                            db::insert_message(connection, &hash, &message_body, created_at)
                        }).await {
                            Ok(Some(message)) => {
                                let _ = state.events.send(ServerEvent::Message { message });
                            }
                            Ok(None) => {
                                if !send_error(&mut sender, "banned", "You are banned because you pissed me off").await { break; }
                            }
                            Err(error) => {
                                eprintln!("chat message database error: {error}");
                                if !send_error(&mut sender, "database_error", "The message could not be saved, try again").await { break; }
                            }
                        }
                    }
                    Message::Pong(_) => last_pong = Instant::now(),
                    Message::Ping(_) => {}
                    Message::Close(_) => break,
                    Message::Binary(_) => {
                        if !send_error(&mut sender, "unsupported_frame", "Only text messages are accepted").await { break; }
                    }
                }
            }
            event = events.recv() => {
                match event {
                    Ok(event) => {
                        if !send_event(&mut sender, &event).await { break; }
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => break,
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
        }
    }
}

async fn handle_command(
    sender: &mut SplitSink<WebSocket, Message>,
    state: &AppState,
    identity: &mut ChatIdentity,
    body: &str,
) -> bool {
    let mut parts = body.split_whitespace();
    let Some(command) = parts.next() else {
        return true;
    };
    let args = parts.collect::<Vec<_>>();

    if !state.rate_limits.allow(
        format!("command:{}", identity.hash),
        COMMAND_INTERVAL,
        COMMAND_BURST,
        COMMAND_WINDOW,
    ) {
        return send_error(sender, "command_rate_limited", "Give commands a moment").await;
    }

    if command == "/help" {
        let help = if identity.is_owner {
            "Owner commands: /ban <name> [10m|2h|1d|perm], /unban <name>, /rename <old> <new>, /delete <id>, /delete-last, /clear confirm. A ban without a duration lasts 1 hour"
        } else {
            "Commands: /help"
        };
        return send_notice_to(sender, help, "info", unix_time().unwrap_or_default()).await;
    }

    if !identity.is_owner {
        return send_error(sender, "permission_denied", "Nta machi l Owener ajmi").await;
    }

    match command {
        "/ban" => {
            if !(1..=2).contains(&args.len()) || !valid_name(args[0]) {
                return send_error(sender, "usage", "Usage: /ban <name> [10m|2h|1d|perm]").await;
            }

            let (permanent, seconds) = match args.get(1) {
                Some(value) => match parse_ban_duration(value) {
                    Ok(None) => (true, None),
                    Ok(Some(seconds)) => (false, Some(seconds)),
                    Err(()) => {
                        return send_error(
                            sender,
                            "invalid_duration",
                            "Use a duration such as 10m, 2h, 1d, or perm",
                        )
                        .await;
                    }
                },
                None => (false, Some(DEFAULT_BAN_SECONDS)),
            };

            let banned_until = if permanent {
                None
            } else {
                let Some(now) = unix_time() else {
                    return send_error(sender, "clock_error", "Sa3a makhdamach").await;
                };
                let Some(seconds) = seconds else {
                    return send_error(sender, "invalid_duration", "Invalid ban duration").await;
                };
                let Ok(seconds) = i64::try_from(seconds) else {
                    return send_error(sender, "invalid_duration", "Invalid ban duration").await;
                };
                let Some(until) = now.checked_add(seconds) else {
                    return send_error(sender, "invalid_duration", "Invalid ban duration").await;
                };
                Some(until)
            };

            let target = args[0].to_owned();
            let result = call(Arc::clone(&state.db), move |connection| {
                db::ban_user(connection, &target, banned_until, permanent)
            })
            .await;

            match result {
                Ok(ModerationResult::Updated) => {
                    let target_name = args[0].to_owned();
                    let duration = if permanent {
                        "permanently".to_owned()
                    } else {
                        format!("for {}", format_duration(seconds.unwrap_or_default()))
                    };
                    let _ = state.events.send(ServerEvent::Banned {
                        name: target_name.clone(),
                    });
                    broadcast_notice(
                        state,
                        format!("{target_name} was banned {duration}."),
                        "warning",
                    );
                    true
                }
                Ok(ModerationResult::NotFound) => {
                    send_error(sender, "user_not_found", "huh? who?").await
                }
                Ok(ModerationResult::OwnerProtected) => {
                    send_error(sender, "owner_protected", "Wach mn nytk baghi tbanini").await
                }
                Ok(ModerationResult::NameTaken) => {
                    send_error(
                        sender,
                        "moderation_failed",
                        "That operation could not be completed",
                    )
                    .await
                }
                Err(error) => {
                    eprintln!("chat ban database error: {error}");
                    send_error(sender, "database_error", "The ban could not be saved").await
                }
            }
        }
        "/unban" => {
            if args.len() != 1 || !valid_name(args[0]) {
                return send_error(sender, "usage", "Usage: /unban <name>").await;
            }

            let target = args[0].to_owned();
            match call(Arc::clone(&state.db), move |connection| {
                db::unban_user(connection, &target)
            })
            .await
            {
                Ok(ModerationResult::Updated) => {
                    let target_name = args[0].to_owned();
                    let _ = state.events.send(ServerEvent::Unbanned {
                        name: target_name.clone(),
                    });
                    broadcast_notice(state, format!("{target_name} was unbanned"), "success");
                    true
                }
                Ok(ModerationResult::NotFound) => {
                    send_error(sender, "user_not_found", "I couldn't find that name").await
                }
                Ok(ModerationResult::OwnerProtected) => {
                    send_error(sender, "owner_protected", "Ry7").await
                }
                Ok(ModerationResult::NameTaken) => {
                    send_error(
                        sender,
                        "moderation_failed",
                        "That operation could not be completed",
                    )
                    .await
                }
                Err(error) => {
                    eprintln!("chat unban database error: {error}");
                    send_error(sender, "database_error", "The unban could not be saved").await
                }
            }
        }
        "/rename" | "/name" => {
            if args.len() != 2 || !valid_name(args[0]) || !valid_name(args[1]) {
                return send_error(sender, "usage", "Usage: /rename <current-name> <new-name>")
                    .await;
            }

            let current = args[0].to_owned();
            let new_name = args[1].to_owned();
            match call(Arc::clone(&state.db), move |connection| {
                db::rename_user(connection, &current, &new_name)
            })
            .await
            {
                Ok(RenameResult::Renamed { identity_hash }) => {
                    if identity_hash == identity.hash {
                        identity.name = args[1].to_owned();
                        let now = unix_time().unwrap_or_default();
                        let ready = ServerEvent::Ready {
                            name: identity.name.clone(),
                            can_send: !identity.is_banned(now),
                            is_owner: identity.is_owner,
                        };
                        if !send_event(sender, &ready).await {
                            return false;
                        }
                    }
                    let _ = state.events.send(ServerEvent::Renamed {
                        old_name: args[0].to_owned(),
                        new_name: args[1].to_owned(),
                    });
                    broadcast_notice(
                        state,
                        format!("{} is now known as {}.", args[0], args[1]),
                        "info",
                    );
                    true
                }
                Ok(RenameResult::NotFound) => {
                    send_error(sender, "user_not_found", "huh? who?").await
                }
                Ok(RenameResult::NameTaken) => {
                    send_error(sender, "name_taken", "That name is already in use").await
                }
                Err(error) => {
                    eprintln!("chat rename database error: {error}");
                    send_error(sender, "database_error", "The name could not be changed").await
                }
            }
        }
        "/delete" => {
            if args.len() != 1 {
                return send_error(sender, "usage", "Usage: /delete <message-id>").await;
            }
            let Ok(id) = args[0].parse::<i64>() else {
                return send_error(sender, "invalid_id", "That message ID is invalid").await;
            };
            if id <= 0 {
                return send_error(sender, "invalid_id", "That message ID is invalid").await;
            }

            match call(Arc::clone(&state.db), move |connection| {
                db::delete_message(connection, id)
            })
            .await
            {
                Ok(true) => {
                    let _ = state.events.send(ServerEvent::Deleted { id });
                    true
                }
                Ok(false) => {
                    send_error(sender, "message_not_found", "I couldn't find that message").await
                }
                Err(error) => {
                    eprintln!("chat delete database error: {error}");
                    send_error(sender, "database_error", "The message could not be deleted").await
                }
            }
        }
        "/delete-last" => {
            if !args.is_empty() {
                return send_error(sender, "usage", "Usage: /delete-last").await;
            }
            match call(Arc::clone(&state.db), db::delete_last_message).await {
                Ok(Some(id)) => {
                    let _ = state.events.send(ServerEvent::Deleted { id });
                    true
                }
                Ok(None) => {
                    send_error(
                        sender,
                        "message_not_found",
                        "There are no messages to delete",
                    )
                    .await
                }
                Err(error) => {
                    eprintln!("chat delete-last database error: {error}");
                    send_error(sender, "database_error", "The message could not be deleted").await
                }
            }
        }
        "/clear" => {
            if args.len() != 1 || args[0] != "confirm" {
                return send_error(
                    sender,
                    "confirmation_required",
                    "Use /clear confirm to delete the entire chat history",
                )
                .await;
            }
            match call(Arc::clone(&state.db), db::clear_messages).await {
                Ok(_) => {
                    let _ = state.events.send(ServerEvent::Cleared);
                    broadcast_notice(
                        state,
                        "The owner cleared the chat history".to_owned(),
                        "warning",
                    );
                    true
                }
                Err(error) => {
                    eprintln!("chat clear database error: {error}");
                    send_error(
                        sender,
                        "database_error",
                        "The chat history could not be cleared",
                    )
                    .await
                }
            }
        }
        _ => send_error(sender, "unknown_command", "Unknown command. Try /help").await,
    }
}

fn valid_name(name: &str) -> bool {
    (2..=64).contains(&name.len())
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

fn parse_ban_duration(value: &str) -> Result<Option<u64>, ()> {
    if matches!(value, "perm" | "permanent" | "forever") {
        return Ok(None);
    }

    let split = value
        .find(|character: char| !character.is_ascii_digit())
        .ok_or(())?;
    let (amount, unit) = value.split_at(split);
    let amount = amount.parse::<u64>().map_err(|_| ())?;
    let multiplier = match unit {
        "s" => 1,
        "m" => 60,
        "h" => 60 * 60,
        "d" => 60 * 60 * 24,
        _ => return Err(()),
    };
    let seconds = amount.checked_mul(multiplier).ok_or(())?;
    if !(60..=MAX_BAN_SECONDS).contains(&seconds) {
        return Err(());
    }
    Ok(Some(seconds))
}

fn format_duration(seconds: u64) -> String {
    if seconds % 86_400 == 0 {
        format!("{}d", seconds / 86_400)
    } else if seconds % 3_600 == 0 {
        format!("{}h", seconds / 3_600)
    } else if seconds % 60 == 0 {
        format!("{}m", seconds / 60)
    } else {
        format!("{seconds}s")
    }
}

fn broadcast_notice(state: &AppState, body: String, level: &str) {
    let _ = state.events.send(ServerEvent::Notice {
        body,
        level: level.to_owned(),
        created_at: unix_time().unwrap_or_default(),
    });
}

async fn send_notice_to(
    sender: &mut SplitSink<WebSocket, Message>,
    body: &str,
    level: &str,
    created_at: i64,
) -> bool {
    send_event(
        sender,
        &ServerEvent::Notice {
            body: body.to_owned(),
            level: level.to_owned(),
            created_at,
        },
    )
    .await
}

async fn send_event(sender: &mut SplitSink<WebSocket, Message>, event: &ServerEvent) -> bool {
    let Ok(json) = serde_json::to_string(event) else {
        return false;
    };
    sender.send(Message::Text(json.into())).await.is_ok()
}

async fn send_error(sender: &mut SplitSink<WebSocket, Message>, code: &str, message: &str) -> bool {
    send_event(
        sender,
        &ServerEvent::Error {
            code: code.to_owned(),
            message: message.to_owned(),
        },
    )
    .await
}

async fn delete_message(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<DeleteRequest>,
) -> Response {
    if let Err(status) = authorize_admin(&state, &headers) {
        return status.into_response();
    }
    if input.id <= 0 {
        return StatusCode::BAD_REQUEST.into_response();
    }

    match call(Arc::clone(&state.db), move |connection| {
        db::delete_message(connection, input.id)
    })
    .await
    {
        Ok(false) => StatusCode::NOT_FOUND.into_response(),
        Ok(true) => {
            let _ = state.events.send(ServerEvent::Deleted { id: input.id });
            StatusCode::NO_CONTENT.into_response()
        }
        Err(error) => {
            eprintln!("chat moderation database error: {error}");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

async fn ban(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<BanRequest>,
) -> Response {
    if let Err(status) = authorize_admin(&state, &headers) {
        return status.into_response();
    }
    if !valid_name(input.name.as_str()) {
        return StatusCode::BAD_REQUEST.into_response();
    }

    let permanent = input.permanent.unwrap_or(false);
    let banned_until = if permanent {
        None
    } else {
        let Some(seconds) = input
            .seconds
            .filter(|seconds| (60..=MAX_BAN_SECONDS).contains(seconds))
        else {
            return StatusCode::BAD_REQUEST.into_response();
        };
        let Some(now) = unix_time() else {
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        };
        let Ok(seconds) = i64::try_from(seconds) else {
            return StatusCode::BAD_REQUEST.into_response();
        };
        let Some(until) = now.checked_add(seconds) else {
            return StatusCode::BAD_REQUEST.into_response();
        };
        Some(until)
    };

    let event_name = input.name.clone();
    let name = input.name;
    match call(Arc::clone(&state.db), move |connection| {
        db::ban_user(connection, &name, banned_until, permanent)
    })
    .await
    {
        Ok(ModerationResult::Updated) => {
            let _ = state.events.send(ServerEvent::Banned { name: event_name });
            StatusCode::NO_CONTENT.into_response()
        }
        Ok(ModerationResult::NotFound) => StatusCode::NOT_FOUND.into_response(),
        Ok(ModerationResult::OwnerProtected) => StatusCode::FORBIDDEN.into_response(),
        Ok(ModerationResult::NameTaken) => StatusCode::CONFLICT.into_response(),
        Err(error) => {
            eprintln!("chat moderation database error: {error}");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

async fn unban(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<NameRequest>,
) -> Response {
    if let Err(status) = authorize_admin(&state, &headers) {
        return status.into_response();
    }
    if !valid_name(input.name.as_str()) {
        return StatusCode::BAD_REQUEST.into_response();
    }

    let event_name = input.name.clone();
    let name = input.name;
    match call(Arc::clone(&state.db), move |connection| {
        db::unban_user(connection, &name)
    })
    .await
    {
        Ok(ModerationResult::Updated) => {
            let _ = state
                .events
                .send(ServerEvent::Unbanned { name: event_name });
            StatusCode::NO_CONTENT.into_response()
        }
        Ok(ModerationResult::NotFound) => StatusCode::NOT_FOUND.into_response(),
        Ok(ModerationResult::OwnerProtected) => StatusCode::FORBIDDEN.into_response(),
        Ok(ModerationResult::NameTaken) => StatusCode::CONFLICT.into_response(),
        Err(error) => {
            eprintln!("chat moderation database error: {error}");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

fn authorize_admin(state: &AppState, headers: &HeaderMap) -> Result<(), StatusCode> {
    let Some(expected) = state.admin_token.as_deref() else {
        return Err(StatusCode::SERVICE_UNAVAILABLE);
    };
    let Some(provided) = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
    else {
        return Err(StatusCode::UNAUTHORIZED);
    };

    if provided.len() == expected.len()
        && bool::from(provided.as_bytes().ct_eq(expected.as_bytes()))
    {
        Ok(())
    } else {
        Err(StatusCode::UNAUTHORIZED)
    }
}
