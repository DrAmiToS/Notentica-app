//! Shared personal backup. Stream fixed records, never extract ZIP paths or execute archive SQL.
use crate::store::Store;
use rusqlite::params;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::{BufRead, BufReader, Read, Write},
    path::Path,
};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const HEADER: &str = "notentica-web-data";
const FORMAT: &str = "notentica-web-backup";
const MAX: u64 = 128 * 1024 * 1024;
fn header(version:u64) -> Value {
    json!({"type":"header","format":HEADER,"version":version})
}
pub fn save(store: &Store, path: &Path) -> Result<()> {
    let tmp = tempfile::NamedTempFile::new_in(path.parent().ok_or("Нет папки")?)?;
    let mut z = ZipWriter::new(tmp.as_file());
    z.start_file("data.ndjson", SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).large_file(true))?;
    let mut hash = Sha256::new();
    let mut bytes = 0u64;
    let mut append = |record: Value| -> Result<()> {
        let mut line = serde_json::to_vec(&record)?;
        line.push(b'\n');
        bytes += line.len() as u64;
        if line.len() as u64 > MAX || bytes > 16 << 30 {
            return Err("Превышен размер переносимой копии".into());
        }
        hash.update(&line);
        z.write_all(&line)?;
        Ok(())
    };
    append(header(2))?;
    let tx = store.db.unchecked_transaction()?;
    for (kind,sql) in [
 ("folders","SELECT id,name,pinned,lower(hex(randomblob(16))) AS uuid,sort_order,import_id,source_json FROM folders ORDER BY id"),
 ("notes","SELECT id,folder_id,title,html,original_html,plain_text,modified_at AS version,deleted,pinned,lower(hex(randomblob(16))) AS uuid,sort_order,native,source_json FROM notes ORDER BY id"),
 ("revisions","SELECT id,note_id,title,html,saved_at,native FROM revisions ORDER BY id"),
 ("import","SELECT id,imported_at FROM imports ORDER BY id")]{
 let mut q=tx.prepare(sql)?;let mut rows=q.query([])?;
 while let Some(row)=rows.next()?{
 let mut obj=json!({});
 for (i,key) in row.as_ref().column_names().iter().enumerate(){
 use rusqlite::types::ValueRef::*;
 obj[*key]=match row.get_ref(i)?{Integer(v)=>json!(v),Text(v)=>json!(std::str::from_utf8(v)?),Null=>Value::Null,_=>return Err("Тип данных не поддерживается".into())};
 }
 if kind=="import"{append(json!({"type":kind,"key":row.get::<_,String>(0)?.get(..40).ok_or("Ошибка идентификатора")?,"row":obj}))?}
 else{append(json!({"type":kind,"row":obj}))?}
 }}
    tx.commit()?;
    z.start_file("manifest.json", SimpleFileOptions::default())?;
    let digest = format!("{:x}", hash.finalize());
    let manifest = json!({"format":FORMAT,"version":2,"sha256":digest});
    serde_json::to_writer(&mut z, &manifest)?;
    let file = z.finish()?;
    file.sync_all()?;
    if file.metadata()?.len() > 8 << 30 {
        return Err("ZIP больше 8 ГиБ".into());
    }
    // Check the finished archive before publishing it and rotating older copies.
    {
        let mut archive = ZipArchive::new(tmp.reopen()?)?;
        let meta: Value = serde_json::from_reader(archive.by_name("manifest.json")?.take(65536))?;
        let mut data = archive.by_name("data.ndjson")?.take(bytes + 1);
        let mut check = Sha256::new();
        let size = std::io::copy(&mut data, &mut check)?;
        if meta != manifest || size != bytes || format!("{:x}", check.finalize()) != digest {
            return Err("Не удалось проверить записанную резервную копию".into());
        }
    }
    tmp.persist_noclobber(path)?;
    #[cfg(unix)]
    File::open(path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new(".")))?.sync_all()?;
    Ok(())
}
pub fn restore(src: &Path, dest: &Path) -> Result<()> {
    let mut z = ZipArchive::new(File::open(src)?)?;
    if z.len() != 2 {
        return Err("Нужна личная копия Notentica".into());
    }
    let meta: Value = serde_json::from_reader(z.by_name("manifest.json")?.take(65536))?;
    if meta["format"] != FORMAT || !matches!(meta["version"].as_u64(),Some(1|2)) {
        return Err("Неверный формат".into());
    }
    let mut input = BufReader::new(z.by_name("data.ndjson")?);
    let mut db = Store::open(dest)?;
    let tx = db.db.transaction()?;
    tx.execute_batch("PRAGMA defer_foreign_keys=ON")?;
    let mut hash = Sha256::new();
    let mut size = 0u64;
    let mut stage = 0;
    loop {
        let mut line = Vec::new();
        let n = (&mut input).take(MAX + 1).read_until(b'\n', &mut line)? as u64;
        if n == 0 {
            break;
        }
        size += n;
        if n > MAX || size > 16 << 30 {
            return Err("Копия слишком большая".into());
        }
        hash.update(&line);
        let rec: Value = serde_json::from_slice(&line)?;
        if stage == 0 {
            if rec != header(meta["version"].as_u64().unwrap()) {
                return Err("Неверный заголовок".into());
            }
            stage = 1;
            continue;
        }
        let r = &rec["row"];
        let num = |key: &str| r[key].as_i64().filter(|v| *v > 0).ok_or("Неверный номер");
        let text = |key: &str| {
            r[key]
                .as_str()
                .filter(|s| s.len() <= 33554432)
                .ok_or("Некорректное поле")
        };
        let flag = |key: &str| {
            r[key]
                .as_i64()
                .filter(|v| matches!(v, 0 | 1))
                .ok_or("Неверный флаг")
        };
        let stamp = |key: &str| -> Result<String> {
            let s = r[key]
                .as_str()
                .map(String::from)
                .unwrap_or_else(|| r[key].to_string());
            if s.parse::<u64>()? == 0 {
                return Err("Ошибка даты".into());
            }
            Ok(s)
        };
        let order = r["sort_order"].as_i64().unwrap_or(0);
        let source = r["source_json"].as_str();
        match rec["type"].as_str() {
            Some("folders") if stage == 1 => {
                tx.execute("INSERT INTO folders(id,name,pinned,sort_order,source_json,import_id) VALUES(?,?,?,?,?,?)",params![num("id")?,text("name")?,flag("pinned")?,order,source,r["import_id"].as_str()])?;
            }
            Some("notes") if stage <= 2 => {
                stage = 2;
                tx.execute("INSERT INTO notes(id,folder_id,title,html,original_html,plain_text,modified_at,deleted,pinned,native,sort_order,source_json,indexed) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",params![num("id")?,num("folder_id")?,text("title")?,text("html")?,text("original_html")?,text("plain_text")?,stamp("version")?,flag("deleted")?,flag("pinned")?,r["native"]==1,order,source,!text("plain_text")?.is_empty()])?;
            }
            Some("revisions") if stage <= 3 => {
                stage = 3;
                let body=r["html"].as_str().ok_or("Нет данных истории")?;
                if body.starts_with("\0NT1:") {
                    if meta["version"]!=2 || body.len()>47<<20 {return Err("Некорректная запись истории".into())}
                } else {text("html")?;}
                tx.execute("INSERT INTO revisions(id,note_id,title,html,saved_at,native) VALUES(?,?,?,?,?,?)",params![num("id")?,num("note_id")?,text("title")?,body,stamp("saved_at")?,r["native"]==1])?;
            }
            Some("import") => {
                stage = 4;
                let key = rec["key"]
                    .as_str()
                    .filter(|s| s.len() == 40 && s.bytes().all(|c| c.is_ascii_hexdigit()))
                    .ok_or("Ошибка импорта")?;
                tx.execute(
                    "INSERT INTO imports VALUES(?,?)",
                    params![
                        r["id"].as_str().unwrap_or(key),
                        r["imported_at"].as_str().unwrap_or("0")
                    ],
                )?;
            }
            _ => return Err("Неверная запись копии".into()),
        }
    }
    if stage == 0 || meta["sha256"] != format!("{:x}", hash.finalize()) {
        return Err("Копия повреждена".into());
    }
    tx.commit()?;
    db.db.execute_batch("PRAGMA wal_checkpoint(TRUNCATE)")?;
    Ok(())
}
#[test]
fn roundtrip() {
    let dir = tempfile::tempdir().unwrap();
    let path = |n: &str| dir.path().join(n);
    let mut db = Store::open(&path("a")).unwrap();
    db.create().unwrap();
    save(&db, &path("b.zip")).unwrap();
    restore(&path("b.zip"), &path("c")).unwrap();
    assert_eq!(Store::open(&path("c")).unwrap().list().unwrap().len(), 1);
}
