use axum::http::{HeaderMap, header};
use sha2::{Digest, Sha256};
use std::{
    fmt::Write as FmtWrite,
    net::IpAddr,
    time::{SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

pub(crate) const VISITOR_COOKIE: &str = "visitor";
pub(crate) const CHAT_COOKIE: &str = "chat_session";
pub(crate) const VISITOR_COOKIE_AGE: u64 = 60 * 60 * 24 * 365 * 1000;
pub(crate) const CHAT_COOKIE_AGE: u64 = 60 * 60 * 24 * 365;

const ALLOWED_PAGES: &[&str] = &[
    "/",
    "/about",
    "/projects",
    "/visitors",
    "/chat",
    "/minecraft",
    "/tmp",
    "/tmp/game/memory",
    "/tmp/game/logic",
];

const ADJECTIVES: &[&str] = &[
    "Beldi",
    "Sidi",
    "Si",
    "Zwin",
    "Mchermel",
    "M9elle9",
    "Mkhlo3",
    "M3ellem",
    "M3e9ed",
    "Skouti",
    "Soussi",
    "Marrakchi",
    "Fassi",
    "Jebli",
    "Rifi",
    "Sahraoui",
    "AtayFueled",
    "MsemenPowered",
    "Derbwise",
    "Li",
    "Dba3",
    "StaSb3a",
    "Suspicious",
    "Unemployed",
    "Overcooked",
    "Unlicensed",
    "Crunchy",
    "Sleepy",
    "Confused",
    "Aggressive",
    "Damp",
    "Forbidden",
    "Illegal",
    "Radioactive",
    "Expired",
    "Unsupervised",
    "Questionable",
    "Accidental",
    "Disappointed",
    "Malfunctioning",
    "Unhinged",
    "Delusional",
    "Paranoid",
    "EmotionallyUnavailable",
    "Underpaid",
    "Overqualified",
    "Microscopic",
    "Invisible",
    "Ferocious",
    "Unseasoned",
    "Haunted",
    "Unwashed",
    "Cursed",
    "Sraj",
    "Chaotic",
    "Unstable",
    "Dubious",
    "Amber",
    "Arctic",
    "Autumn",
    "Brisk",
    "Calm",
    "Cedar",
    "Clever",
    "Cloudy",
    "Copper",
    "Curious",
    "Distant",
    "Dusty",
    "Faint",
    "Fern",
    "Golden",
    "Hidden",
    "Ivory",
    "Jolly",
    "Lunar",
    "Mellow",
    "Misty",
    "Mossy",
    "Neon",
    "Quiet",
    "Rusty",
    "Silver",
    "Solar",
    "Velvet",
    "Wandering",
    "Wild",
    "Winter",
    "Witty",
];

const NOUNS: &[&str] = &[
    "Fennec",
    "Macaque",
    "Camel",
    "Stork",
    "Sardine",
    "Lm3za",
    "Goat",
    "Mule",
    "Gecko",
    "Chameleon",
    "Msemen",
    "Briouat",
    "Tagine",
    "Bghrir",
    "Khobz",
    "Atay",
    "Harira",
    "KsKso",
    "Baboch",
    "Zelije",
    "Tajine",
    "Lben",
    "Goblin",
    "Gremlin",
    "Potato",
    "Menace",
    "Nsab",
    "Creature",
    "Cryptid",
    "Goblin",
    "Entity",
    "Parasite",
    "NPC",
    "Wizard",
    "Rat",
    "Fih",
    "Muppet",
    "Toaster",
    "TaxEvader",
    "Disaster",
    "Weasel",
    "Penguin",
    "Pigeon",
    "Possum",
    "Raccoon",
    "Badger",
    "Bear",
    "Beaver",
    "Bison",
    "Cat",
    "Cobra",
    "Crow",
    "Deer",
    "Dolphin",
    "Dragon",
    "Eagle",
    "Falcon",
    "Fox",
    "Heron",
    "Ibex",
    "Jaguar",
    "Koala",
    "Lynx",
    "Marten",
    "Moth",
    "Otter",
    "Owl",
    "Panda",
    "Panther",
    "Raven",
    "Seal",
    "Shark",
    "Sparrow",
    "Tiger",
    "Wolf",
    "Wren",
];

pub(crate) fn new_chat_token() -> String {
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}

pub(crate) fn generated_name(token: &str) -> String {
    let digest = Sha256::digest(token.as_bytes());
    let adjective = ADJECTIVES[digest[0] as usize % ADJECTIVES.len()];
    let animal = NOUNS[digest[1] as usize % NOUNS.len()];
    format!(
        "{adjective}{animal}-{:02X}{:02X}{:02X}{:02X}{:02X}{:02X}",
        digest[2], digest[3], digest[4], digest[5], digest[6], digest[7]
    )
}

pub(crate) fn hash_token(token: &str) -> String {
    let digest = Sha256::digest(token.as_bytes());
    let mut output = String::with_capacity(64);
    for byte in digest.iter() {
        let _ = write!(&mut output, "{byte:02x}");
    }
    output
}

pub(crate) fn read_cookie(
    headers: &HeaderMap,
    name: &str,
    expected_length: usize,
) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .find_map(|cookies| {
            cookies.split(';').find_map(|part| {
                let (key, value) = part.trim().split_once('=')?;
                if key != name
                    || value.len() != expected_length
                    || !value.bytes().all(|byte| byte.is_ascii_hexdigit())
                {
                    return None;
                }
                Some(value.to_ascii_lowercase())
            })
        })
}

pub(crate) fn client_ip(headers: &HeaderMap) -> String {
    headers
        .get("x-real-ip")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<IpAddr>().ok())
        .map(|ip| ip.to_string())
        .unwrap_or_else(|| "unknown".to_owned())
}

pub(crate) fn unix_time() -> Option<i64> {
    let seconds = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_secs();
    i64::try_from(seconds).ok()
}

pub(crate) fn canonical_path(path: &str) -> Option<&'static str> {
    let path = path.strip_suffix(".html").unwrap_or(path);
    let path = if path == "/index" { "/" } else { path };
    let path = if path.len() > 1 {
        path.trim_end_matches('/')
    } else {
        path
    };
    ALLOWED_PAGES.iter().copied().find(|page| *page == path)
}
