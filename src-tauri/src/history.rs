//! Reverse byte patches. The current note never needs history to open.
//! Wire format shared with server/src/History.php, see docs/HISTORY.md.
use base64::{engine::general_purpose::STANDARD, Engine};
use flate2::{read::ZlibDecoder, write::ZlibEncoder, Compression};
use rusqlite::{params, Connection, OptionalExtension};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};

type Result<T> = std::result::Result<T, String>;
const MAGIC: &str = "\0NT1:";
const LIMIT: usize = 32 << 20;
const WINDOW: u64 = 300_000_000_000;
const INVALID: &str = "Не удалось проверить версию заметки. Текущий текст не изменён.";
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn literal(out: &mut Vec<u8>, bytes: &[u8]) {
    if !bytes.is_empty() {
        out.extend((bytes.len() as u32).to_be_bytes());
        out.extend(bytes);
    }
}
fn copy(out: &mut Vec<u8>, offset: usize, len: usize) {
    if len != 0 {
        out.extend((0x80000000 | len as u32).to_be_bytes());
        out.extend((offset as u32).to_be_bytes());
    }
}
// Recover unchanged islands between distant edits without quadratic text diff.
fn diff(out: &mut Vec<u8>, old: &[u8], new: &[u8], offset: usize, level: u8) {
    let left = old.iter().zip(new).take_while(|(a, b)| a == b).count();
    let right = old[left..]
        .iter()
        .rev()
        .zip(new[left..].iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    copy(out, offset, left);
    let a = &old[left..old.len() - right];
    let b = &new[left..new.len() - right];
    let mid = a.len() / 2;
    let anchor = if level < 5 && a.len() >= 1024 && b.len() >= 64 {
        memchr::memmem::find(b, &a[mid..mid + 64])
    } else {
        None
    };
    if let Some(i) = anchor {
        diff(out, &a[..mid], &b[..i], offset + left, level + 1);
        copy(out, offset + left + i, 64);
        diff(
            out,
            &a[mid + 64..],
            &b[i + 64..],
            offset + left + i + 64,
            level + 1,
        );
    } else {
        literal(out, a)
    }
    copy(out, offset + new.len() - right, right);
}
fn encode(old: &str, new: &str, depth: u8, group: &str) -> Result<String> {
    let mut bytes = Vec::new();
    if depth == 0 {
        literal(&mut bytes, old.as_bytes())
    } else {
        diff(&mut bytes, old.as_bytes(), new.as_bytes(), 0, 0)
    }
    let mut z = ZlibEncoder::new(Vec::new(), Compression::fast());
    z.write_all(&bytes).map_err(err)?;
    Ok(format!(
        "{MAGIC}{depth}:{group}:{:x}:{}",
        Sha256::digest(old),
        STANDARD.encode(z.finish().map_err(err)?)
    ))
}
fn header(value: &str) -> Result<(u8, &str, &str, &str)> {
    let Some(encoded) = value.strip_prefix(MAGIC) else {
        return Ok((0, "-", "", ""));
    };
    let mut parts = encoded.splitn(4, ':');
    let depth = parts
        .next()
        .and_then(|d| d.parse::<u8>().ok())
        .filter(|d| *d < 20)
        .ok_or(INVALID)?;
    Ok((
        depth,
        parts.next().ok_or(INVALID)?,
        parts.next().ok_or(INVALID)?,
        parts.next().ok_or(INVALID)?,
    ))
}
fn number(input: &mut &[u8]) -> Result<usize> {
    let mut buf = [0; 4];
    input.read_exact(&mut buf).map_err(|_| INVALID)?;
    Ok(u32::from_be_bytes(buf) as usize)
}
fn apply(value: &str, new: &str) -> Result<String> {
    if !value.starts_with(MAGIC) {
        return Ok(value.to_owned());
    }
    let (depth, _, digest, data) = header(value)?;
    if data.len() > 46 << 20 {
        return Err(INVALID.into());
    }
    let compressed = STANDARD.decode(data).map_err(|_| INVALID)?;
    let mut bytes = Vec::new();
    ZlibDecoder::new(&compressed[..])
        .take((LIMIT + 4097) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| INVALID)?;
    if bytes.len() > LIMIT + 4096 {
        return Err(INVALID.into());
    }
    let mut input = &bytes[..];
    let mut output = Vec::new();
    for _ in 0..512 {
        if input.is_empty() {
            break;
        }
        let code = number(&mut input)?;
        let len = code & 0x7fff_ffff;
        if len == 0 || output.len() + len > LIMIT {
            return Err(INVALID.into());
        }
        if code != len {
            if depth == 0 {
                return Err(INVALID.into());
            }
            let start = number(&mut input)?;
            output.extend_from_slice(
                new.as_bytes()
                    .get(start..start.checked_add(len).ok_or(INVALID)?)
                    .ok_or(INVALID)?,
            );
        } else {
            output.extend_from_slice(input.get(..len).ok_or(INVALID)?);
            input = &input[len..];
        }
    }
    if !input.is_empty() || format!("{:x}", Sha256::digest(&output)) != digest {
        return Err(INVALID.into());
    }
    String::from_utf8(output).map_err(|_| INVALID.into())
}

pub fn record(
    db: &Connection,
    id: i64,
    old: (&str, &str, i64),
    next: (&str, &str),
    now: &str,
    group: Option<&str>,
) -> Result<()> {
    let group = group
        .filter(|g| g.len() == 32 && g.bytes().all(|c| c.is_ascii_hexdigit()))
        .unwrap_or("-");
    let last = db
        .query_row(
            "SELECT id,title,substr(CAST(html AS BLOB),1,112),saved_at FROM revisions WHERE note_id=? ORDER BY id DESC LIMIT 1",
            [id],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<Vec<u8>>>(2)?.unwrap_or_default(),
                    r.get::<_, String>(3)?,
                ))
            },
        )
        .optional()
        .map_err(err)?;
    let mut saved_at = now.to_owned();
    let mut depth = 1;
    if let Some((rid, title, body, start)) = last {
        let (previous, key, _, _) = if body.starts_with(MAGIC.as_bytes()) {
            header(std::str::from_utf8(&body).map_err(|_| INVALID)?)?
        } else {
            (0, "-", "", "")
        };
        let age = now
            .parse::<u64>()
            .ok()
            .zip(start.parse::<u64>().ok())
            .and_then(|(a, b)| a.checked_sub(b));
        if group != "-" && group == key && age.is_some_and(|age| age < WINDOW) {
            let body: String = db
                .query_row(
                    "SELECT html FROM revisions WHERE id=? AND note_id=?",
                    params![rid, id],
                    |row| row.get(0),
                )
                .map_err(err)?;
            let base = apply(&body, old.1)?;
            if title == next.0 && base == next.1 {
                db.execute(
                    "DELETE FROM revisions WHERE id=? AND note_id=?",
                    params![rid, id],
                )
                .map_err(err)?;
            } else if previous != 0 {
                db.execute(
                    "UPDATE revisions SET html=? WHERE id=? AND note_id=?",
                    params![encode(&base, next.1, previous, group)?, rid, id],
                )
                .map_err(err)?;
            }
            return Ok(());
        }
        // Retention must only ever cut the oldest end, even after clock rollback.
        if age.is_none() && start.parse::<i64>().is_ok() {
            saved_at = start;
        }
        depth = (previous + 1) % 20;
    }
    db.execute(
        "INSERT INTO revisions(note_id,title,html,native,saved_at) VALUES(?,?,?,?,?)",
        params![
            id,
            old.0,
            encode(old.1, next.1, depth, group)?,
            old.2,
            saved_at
        ],
    )
    .map_err(err)?;
    Ok(())
}

pub fn load(db: &Connection, id: i64, revision: i64) -> Result<String> {
    let mut q=db.prepare("SELECT id,substr(CAST(html AS BLOB),1,6) FROM revisions WHERE note_id=? AND id>=? ORDER BY id LIMIT 20").map_err(err)?;
    let mut rows = q.query(params![id, revision]).map_err(err)?;
    let mut ids = Vec::new();
    let mut full = false;
    while let Some(row) = rows.next().map_err(err)? {
        ids.push(row.get::<_, i64>(0).map_err(err)?);
        let prefix = row
            .get::<_, Option<Vec<u8>>>(1)
            .map_err(err)?
            .unwrap_or_default();
        if !prefix.starts_with(MAGIC.as_bytes()) || prefix == b"\0NT1:0" {
            full = true;
            break;
        }
    }
    if ids.first() != Some(&revision) {
        return Err("Версия не найдена.".into());
    }
    let mut html = if full {
        String::new()
    } else {
        db.query_row("SELECT html FROM notes WHERE id=?", [id], |r| r.get(0))
            .map_err(err)?
    };
    for rid in ids.into_iter().rev() {
        let body: String = db
            .query_row(
                "SELECT html FROM revisions WHERE id=? AND note_id=?",
                params![rid, id],
                |r| r.get(0),
            )
            .map_err(err)?;
        html = apply(&body, &html)?;
    }
    Ok(html)
}

pub fn validate(db: &Connection) -> Result<()> {
    let mut q = db
        .prepare("SELECT note_id,html FROM revisions ORDER BY note_id,id DESC")
        .map_err(err)?;
    let mut rows = q.query([]).map_err(err)?;
    let mut current = None;
    let mut html = String::new();
    let mut count = 0;
    while let Some(row) = rows.next().map_err(err)? {
        let id: i64 = row.get(0).map_err(err)?;
        if current != Some(id) {
            current = Some(id);
            count = 0;
            html = db
                .query_row("SELECT html FROM notes WHERE id=?", [id], |r| r.get(0))
                .map_err(err)?;
        }
        let body: String = row.get(1).map_err(err)?;
        count = if header(&body)?.0 == 0 { 0 } else { count + 1 };
        if count >= 20 {
            return Err(INVALID.into());
        }
        html = apply(&body, &html)?;
    }
    Ok(())
}
