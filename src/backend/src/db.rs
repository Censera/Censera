use crate::{
    state::{ChatIdentity, ChatMessage},
    util::generated_name,
};
use rusqlite::{Connection, OptionalExtension, params};
use std::{
    path::Path,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::task::spawn_blocking;

pub(crate) const MAX_STORED_MESSAGES: i64 = 50_000;
pub(crate) type Db = Arc<Mutex<Connection>>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ModerationResult {
    Updated,
    NotFound,
    OwnerProtected,
    NameTaken,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum RenameResult {
    Renamed { identity_hash: String },
    NotFound,
    NameTaken,
}

pub(crate) fn open_database(path: &Path) -> rusqlite::Result<Connection> {
    let db = Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(5))?;
    db.pragma_update(None, "journal_mode", "WAL")?;
    db.pragma_update(None, "foreign_keys", "ON")?;

    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS visitors (
            id TEXT PRIMARY KEY,
            first_seen INTEGER NOT NULL
        ) WITHOUT ROWID;

        CREATE TABLE IF NOT EXISTS page_views (
            path TEXT PRIMARY KEY,
            views INTEGER NOT NULL DEFAULT 0,
            last_seen INTEGER NOT NULL
        ) WITHOUT ROWID;

        CREATE TABLE IF NOT EXISTS chat_users (
            identity_hash TEXT PRIMARY KEY,
            display_name TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            banned_until INTEGER,
            permanently_banned INTEGER NOT NULL DEFAULT 0
        ) WITHOUT ROWID;

        CREATE TABLE IF NOT EXISTS chat_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            identity_hash TEXT NOT NULL,
            body TEXT NOT NULL CHECK(length(body) <= 500),
            created_at INTEGER NOT NULL,
            FOREIGN KEY(identity_hash) REFERENCES chat_users(identity_hash)
        );

        CREATE TABLE IF NOT EXISTS chat_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        ) WITHOUT ROWID;

        CREATE INDEX IF NOT EXISTS chat_users_display_name
            ON chat_users(display_name);

        CREATE INDEX IF NOT EXISTS chat_messages_identity
            ON chat_messages(identity_hash);",
    )?;

    Ok(db)
}

pub(crate) async fn call<T, F>(db: Db, operation: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(&mut Connection) -> rusqlite::Result<T> + Send + 'static,
{
    spawn_blocking(move || {
        let mut connection = db.lock().map_err(|_| "database lock poisoned".to_owned())?;
        operation(&mut connection).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| format!("database worker failed: {error}"))?
}

pub(crate) fn ensure_identity(
    connection: &mut Connection,
    hash: &str,
    token: &str,
    now: i64,
) -> rusqlite::Result<ChatIdentity> {
    connection.execute(
        "INSERT OR IGNORE INTO chat_users (identity_hash, display_name, created_at)
         VALUES (?1, ?2, ?3)",
        params![hash, generated_name(token), now],
    )?;
    load_identity(connection, hash)?.ok_or(rusqlite::Error::QueryReturnedNoRows)
}

pub(crate) fn load_identity(
    connection: &Connection,
    hash: &str,
) -> rusqlite::Result<Option<ChatIdentity>> {
    connection
        .query_row(
            "SELECT
                u.identity_hash,
                u.display_name,
                u.banned_until,
                u.permanently_banned,
                EXISTS (
                    SELECT 1 FROM chat_meta
                    WHERE key = 'owner_identity_hash'
                      AND value = u.identity_hash
                )
             FROM chat_users AS u
             WHERE u.identity_hash = ?1",
            params![hash],
            |row| {
                Ok(ChatIdentity {
                    hash: row.get(0)?,
                    name: row.get(1)?,
                    banned_until: row.get(2)?,
                    permanently_banned: row.get::<_, i64>(3)? != 0,
                    is_owner: row.get::<_, i64>(4)? != 0,
                })
            },
        )
        .optional()
}

pub(crate) fn claim_owner(
    connection: &mut Connection,
    identity_hash: &str,
) -> rusqlite::Result<bool> {
    let transaction = connection.transaction()?;
    let exists: bool = transaction.query_row(
        "SELECT EXISTS(SELECT 1 FROM chat_users WHERE identity_hash = ?1)",
        params![identity_hash],
        |row| row.get(0),
    )?;

    if !exists {
        return Ok(false);
    }

    transaction.execute(
        "INSERT OR IGNORE INTO chat_meta (key, value)
         VALUES ('owner_identity_hash', ?1)",
        params![identity_hash],
    )?;

    let owner_hash: String = transaction.query_row(
        "SELECT value FROM chat_meta WHERE key = 'owner_identity_hash'",
        [],
        |row| row.get(0),
    )?;

    transaction.commit()?;
    Ok(owner_hash == identity_hash)
}

pub(crate) fn load_messages(
    connection: &mut Connection,
    before: Option<i64>,
    limit: usize,
) -> rusqlite::Result<(Vec<ChatMessage>, bool)> {
    let mut statement = connection.prepare(
        "SELECT m.id, u.display_name, m.body, m.created_at
         FROM chat_messages AS m
         JOIN chat_users AS u ON u.identity_hash = m.identity_hash
         WHERE (?1 IS NULL OR m.id < ?1)
         ORDER BY m.id DESC
         LIMIT ?2",
    )?;
    let rows = statement.query_map(params![before, (limit + 1) as i64], |row| {
        Ok(ChatMessage {
            id: row.get(0)?,
            name: row.get(1)?,
            body: row.get(2)?,
            created_at: row.get(3)?,
        })
    })?;
    let mut messages = rows.collect::<rusqlite::Result<Vec<_>>>()?;
    let has_more = messages.len() > limit;
    if has_more {
        messages.pop();
    }
    messages.reverse();
    Ok((messages, has_more))
}

pub(crate) fn insert_message(
    connection: &mut Connection,
    identity_hash: &str,
    body: &str,
    now: i64,
) -> rusqlite::Result<Option<ChatMessage>> {
    let transaction = connection.transaction()?;
    let inserted = transaction.execute(
        "INSERT INTO chat_messages (identity_hash, body, created_at)
         SELECT ?1, ?2, ?3
         WHERE EXISTS (
             SELECT 1 FROM chat_users
             WHERE identity_hash = ?1
               AND (
                   identity_hash = (
                       SELECT value FROM chat_meta
                       WHERE key = 'owner_identity_hash'
                   )
                   OR (
                       permanently_banned = 0
                       AND (banned_until IS NULL OR banned_until <= ?3)
                   )
               )
         )",
        params![identity_hash, body, now],
    )?;

    if inserted == 0 {
        return Ok(None);
    }

    let id = transaction.last_insert_rowid();
    let name = transaction.query_row(
        "SELECT display_name FROM chat_users WHERE identity_hash = ?1",
        params![identity_hash],
        |row| row.get(0),
    )?;

    if id % 100 == 0 {
        transaction.execute(
            "DELETE FROM chat_messages
             WHERE id < (
                 SELECT id FROM chat_messages ORDER BY id DESC LIMIT 1 OFFSET ?1
             )",
            params![MAX_STORED_MESSAGES - 1],
        )?;
    }

    transaction.commit()?;
    Ok(Some(ChatMessage {
        id,
        name,
        body: body.to_owned(),
        created_at: now,
    }))
}

pub(crate) fn ban_user(
    connection: &mut Connection,
    name: &str,
    banned_until: Option<i64>,
    permanent: bool,
) -> rusqlite::Result<ModerationResult> {
    let target_hash: Option<String> = connection
        .query_row(
            "SELECT identity_hash FROM chat_users WHERE display_name = ?1",
            params![name],
            |row| row.get(0),
        )
        .optional()?;

    let Some(target_hash) = target_hash else {
        return Ok(ModerationResult::NotFound);
    };

    let is_owner: bool = connection.query_row(
        "SELECT EXISTS(
            SELECT 1 FROM chat_meta
            WHERE key = 'owner_identity_hash' AND value = ?1
         )",
        params![target_hash],
        |row| row.get(0),
    )?;

    if is_owner {
        return Ok(ModerationResult::OwnerProtected);
    }

    connection.execute(
        "UPDATE chat_users
         SET banned_until = ?1, permanently_banned = ?2
         WHERE identity_hash = ?3",
        params![
            banned_until,
            if permanent { 1_i64 } else { 0_i64 },
            target_hash
        ],
    )?;

    Ok(ModerationResult::Updated)
}

pub(crate) fn unban_user(
    connection: &mut Connection,
    name: &str,
) -> rusqlite::Result<ModerationResult> {
    let target_hash: Option<String> = connection
        .query_row(
            "SELECT identity_hash FROM chat_users WHERE display_name = ?1",
            params![name],
            |row| row.get(0),
        )
        .optional()?;

    let Some(target_hash) = target_hash else {
        return Ok(ModerationResult::NotFound);
    };

    let is_owner: bool = connection.query_row(
        "SELECT EXISTS(
            SELECT 1 FROM chat_meta
            WHERE key = 'owner_identity_hash' AND value = ?1
         )",
        params![target_hash],
        |row| row.get(0),
    )?;

    if is_owner {
        return Ok(ModerationResult::OwnerProtected);
    }

    connection.execute(
        "UPDATE chat_users
         SET banned_until = NULL, permanently_banned = 0
         WHERE identity_hash = ?1",
        params![target_hash],
    )?;

    Ok(ModerationResult::Updated)
}

pub(crate) fn rename_user(
    connection: &mut Connection,
    current_name: &str,
    new_name: &str,
) -> rusqlite::Result<RenameResult> {
    let transaction = connection.transaction()?;

    let target_hash: Option<String> = transaction
        .query_row(
            "SELECT identity_hash FROM chat_users WHERE display_name = ?1",
            params![current_name],
            |row| row.get(0),
        )
        .optional()?;

    let Some(target_hash) = target_hash else {
        return Ok(RenameResult::NotFound);
    };

    let name_taken: bool = transaction.query_row(
        "SELECT EXISTS(
            SELECT 1 FROM chat_users
            WHERE display_name = ?1 AND identity_hash != ?2
         )",
        params![new_name, target_hash],
        |row| row.get(0),
    )?;

    if name_taken {
        return Ok(RenameResult::NameTaken);
    }

    transaction.execute(
        "UPDATE chat_users SET display_name = ?1 WHERE identity_hash = ?2",
        params![new_name, target_hash],
    )?;

    transaction.commit()?;
    Ok(RenameResult::Renamed {
        identity_hash: target_hash,
    })
}

pub(crate) fn delete_message(connection: &mut Connection, id: i64) -> rusqlite::Result<bool> {
    Ok(connection.execute("DELETE FROM chat_messages WHERE id = ?1", params![id])? != 0)
}

pub(crate) fn delete_last_message(connection: &mut Connection) -> rusqlite::Result<Option<i64>> {
    let id: Option<i64> = connection
        .query_row(
            "SELECT id FROM chat_messages ORDER BY id DESC LIMIT 1",
            [],
            |row| row.get(0),
        )
        .optional()?;

    if let Some(id) = id {
        connection.execute("DELETE FROM chat_messages WHERE id = ?1", params![id])?;
    }

    Ok(id)
}

pub(crate) fn clear_messages(connection: &mut Connection) -> rusqlite::Result<usize> {
    connection.execute("DELETE FROM chat_messages", [])
}

pub(crate) fn write_visit(
    connection: &mut Connection,
    visitor_id: &str,
    path: &str,
    now: i64,
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    transaction.execute(
        "INSERT OR IGNORE INTO visitors (id, first_seen) VALUES (?1, ?2)",
        params![visitor_id, now],
    )?;
    transaction.execute(
        "INSERT INTO page_views (path, views, last_seen)
         VALUES (?1, 1, ?2)
         ON CONFLICT(path) DO UPDATE SET
             views = page_views.views + 1,
             last_seen = excluded.last_seen",
        params![path, now],
    )?;
    transaction.commit()
}

pub(crate) fn query_stats(connection: &mut Connection) -> rusqlite::Result<(i64, i64)> {
    let uniques = connection.query_row("SELECT COUNT(*) FROM visitors", [], |row| row.get(0))?;
    let total = connection.query_row(
        "SELECT COALESCE(SUM(views), 0) FROM page_views",
        [],
        |row| row.get(0),
    )?;
    Ok((uniques, total))
}
