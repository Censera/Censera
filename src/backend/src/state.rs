use crate::db::Db;
use serde::Serialize;
use std::{
    collections::{HashMap, VecDeque},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::sync::broadcast;

pub(crate) const MAX_CONNECTIONS: usize = 200;
pub(crate) const MAX_CONNECTIONS_PER_IP: usize = 12;

#[derive(Clone)]
pub(crate) struct AppState {
    pub db: Db,
    pub events: broadcast::Sender<ServerEvent>,
    pub connections: Arc<ConnectionTracker>,
    pub rate_limits: Arc<RateLimiter>,
    pub admin_token: Option<Arc<str>>,
    pub allowed_origin: Arc<str>,
}

#[derive(Debug, Clone)]
pub(crate) struct ChatIdentity {
    pub hash: String,
    pub name: String,
    pub banned_until: Option<i64>,
    pub permanently_banned: bool,
    pub is_owner: bool,
}

impl ChatIdentity {
    pub fn is_banned(&self, now: i64) -> bool {
        !self.is_owner
            && (self.permanently_banned || self.banned_until.is_some_and(|until| until > now))
    }
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct ChatMessage {
    pub id: i64,
    pub name: String,
    pub body: String,
    pub created_at: i64,
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub(crate) enum ServerEvent {
    Ready {
        name: String,
        can_send: bool,
        is_owner: bool,
    },
    Message {
        message: ChatMessage,
    },
    Notice {
        body: String,
        level: String,
        created_at: i64,
    },
    Deleted {
        id: i64,
    },
    Renamed {
        old_name: String,
        new_name: String,
    },
    Banned {
        name: String,
    },
    Unbanned {
        name: String,
    },
    Cleared,
    Error {
        code: String,
        message: String,
    },
}

pub(crate) struct RateLimiter {
    buckets: Mutex<HashMap<String, VecDeque<Instant>>>,
}

impl RateLimiter {
    pub fn new() -> Self {
        Self {
            buckets: Mutex::new(HashMap::new()),
        }
    }

    pub fn allow(
        &self,
        key: String,
        minimum_interval: Duration,
        maximum: usize,
        window: Duration,
    ) -> bool {
        let now = Instant::now();
        let Ok(mut buckets) = self.buckets.lock() else {
            return false;
        };

        let allowed = {
            let bucket = buckets.entry(key).or_default();
            while bucket
                .front()
                .is_some_and(|time| now.duration_since(*time) >= window)
            {
                bucket.pop_front();
            }

            let too_soon = bucket
                .back()
                .is_some_and(|time| now.duration_since(*time) < minimum_interval);

            if too_soon || bucket.len() >= maximum {
                false
            } else {
                bucket.push_back(now);
                true
            }
        };

        if buckets.len() > 20_000 {
            buckets.retain(|_, bucket| {
                bucket
                    .back()
                    .is_some_and(|time| now.duration_since(*time) < window)
            });
        }

        allowed
    }
}

struct ActiveConnection {
    id: u64,
    ip: String,
}

pub(crate) struct ConnectionTracker {
    active: Mutex<HashMap<String, ActiveConnection>>,
    next_id: AtomicU64,
}

impl ConnectionTracker {
    pub fn new() -> Self {
        Self {
            active: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
        }
    }

    pub fn register(
        self: &Arc<Self>,
        identity: &str,
        ip: &str,
    ) -> Result<ConnectionGuard, &'static str> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| "connection tracker unavailable")?;

        if active.contains_key(identity) {
            return Err("this identity already has an active connection");
        }
        if active.len() >= MAX_CONNECTIONS {
            return Err("the party is full, come back later");
        }

        let per_ip = active
            .values()
            .filter(|entry| entry.ip.as_str() == ip)
            .count();
        if per_ip >= MAX_CONNECTIONS_PER_IP {
            return Err("too many connections from this network");
        }

        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        active.insert(
            identity.to_owned(),
            ActiveConnection {
                id,
                ip: ip.to_owned(),
            },
        );

        Ok(ConnectionGuard {
            tracker: Arc::clone(self),
            identity: identity.to_owned(),
            id,
        })
    }
}

pub(crate) struct ConnectionGuard {
    tracker: Arc<ConnectionTracker>,
    identity: String,
    id: u64,
}

impl Drop for ConnectionGuard {
    fn drop(&mut self) {
        if let Ok(mut active) = self.tracker.active.lock() {
            if active
                .get(&self.identity)
                .is_some_and(|entry| entry.id == self.id)
            {
                active.remove(&self.identity);
            }
        }
    }
}
