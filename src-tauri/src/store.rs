use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest,Sha256};
use std::{collections::{BTreeMap,BTreeSet}, fs::File, io::Read, path::Path};

const IMPORT_FOLDERS:usize=10_000;
const IMPORT_NOTES:usize=50_000;
// Each checkout note has a JSON and an HTML entry, plus archive-level files.
const IMPORT_ENTRIES:usize=2*IMPORT_NOTES+16;

pub const SAVE_CONFLICT:&str="Заметка уже изменилась. Несохранённый текст оставлен в редакторе; сначала разрешите конфликт.";
type Result<T> = std::result::Result<T,String>;
fn err(e:impl std::fmt::Display)->String {format!("Ошибка локального хранилища: {e}")}
fn stamp()->String {crate::library::stamp()}
#[derive(Serialize)]
pub struct Note {pub id:i64,pub folder_id:i64,pub title:String,pub html:String,pub original:String,pub has_original:bool,pub version:String,pub deleted:bool}
#[derive(Serialize)]
pub struct Summary {pub id:i64,pub title:String,pub folder:String,pub folder_id:i64,pub deleted:bool,pub plain:String,pub pinned:bool}
#[derive(Serialize)]
pub struct Folder {pub id:i64,pub name:String,pub notes:i64,pub pinned:bool}
#[derive(Serialize)]
pub struct Revision {pub id:i64,pub title:String,pub saved_at:String}
#[derive(Serialize)]
pub struct RevisionContent {pub title:String,pub html:String}
#[derive(Serialize)]
pub struct IndexItem {pub id:i64,pub html:String,pub version:String}
pub struct Store {pub db:Connection}
impl Store {
    pub fn open(path:&Path)->Result<Self> {
        let mut db=Connection::open(path).map_err(err)?;
        db.busy_timeout(std::time::Duration::from_secs(5)).map_err(err)?;
        db.execute_batch("PRAGMA foreign_keys=ON;PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;").map_err(err)?;
        let version:i64=db.query_row("PRAGMA user_version",[],|r|r.get(0)).map_err(err)?;
        if version>4 {return Err("База создана более новой версией приложения.".into());}
        if version==0 {
            let tx=db.transaction().map_err(err)?;
            tx.execute_batch(include_str!("schema.sql")).map_err(err)?;tx.commit().map_err(err)?;
        }
        if (1..3).contains(&version) {
            let backup=path.with_extension(format!("before-v3-{}.sqlite",stamp()));
            db.execute("VACUUM INTO ?1",[backup.to_string_lossy().as_ref()]).map_err(err)?;
        }
        if version<2 {
            let tx=db.transaction().map_err(err)?;
            tx.execute_batch("ALTER TABLE notes ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0; ALTER TABLE notes ADD COLUMN indexed INTEGER NOT NULL DEFAULT 0; PRAGMA user_version=2;").map_err(err)?;
            tx.commit().map_err(err)?;
        }
        if version<3 {
            let tx=db.transaction().map_err(err)?;
            tx.execute_batch("ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0; ALTER TABLE folders ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0; PRAGMA user_version=3;").map_err(err)?;
            tx.commit().map_err(err)?;
        }
        if version<4 {
            if version==3 {
                let backup=path.with_extension(format!("before-v4-{}.sqlite",stamp()));
                db.execute("VACUUM INTO ?1",[backup.to_string_lossy().as_ref()]).map_err(err)?;
            }
            db.execute_batch("CREATE INDEX IF NOT EXISTS revisions_note ON revisions(note_id,id); PRAGMA user_version=4;").map_err(err)?;
        }
        db.create_scalar_function("nt_lower",1,rusqlite::functions::FunctionFlags::SQLITE_UTF8|rusqlite::functions::FunctionFlags::SQLITE_DETERMINISTIC,|context|{Ok(context.get::<String>(0)?.to_lowercase())}).map_err(err)?;
        Ok(Self{db})
    }
    pub fn list(&self)->Result<Vec<Summary>> {
        let mut stmt=self.db.prepare("SELECT notes.id,notes.title,folders.name,notes.folder_id,notes.deleted,substr(notes.plain_text,1,160),notes.pinned FROM notes JOIN folders ON folders.id=notes.folder_id ORDER BY notes.pinned DESC,folders.sort_order DESC,folders.id,notes.sort_order DESC,notes.id").map_err(err)?;
        let rows=stmt.query_map([],|r|Ok(Summary{id:r.get(0)?,title:r.get(1)?,folder:r.get(2)?,folder_id:r.get(3)?,deleted:r.get(4)?,plain:r.get(5)?,pinned:r.get(6)?})).map_err(err)?;
        rows.collect::<std::result::Result<Vec<_>,_>>().map_err(err)
    }
    pub fn search(&self,folder:Option<i64>,trash:bool,term:&str,offset:usize)->Result<Vec<Summary>>{
        if term.len()>4096||offset>1_000_000{return Err("Параметры поиска слишком велики.".into())}
        let mut stmt=self.db.prepare("SELECT n.id,n.title,f.name,n.folder_id,n.deleted,substr(n.plain_text,1,160),n.pinned FROM notes n JOIN folders f ON n.folder_id=f.id WHERE n.deleted=?1 AND (?2 IS NULL OR n.folder_id=?2) AND (?3='' OR instr(nt_lower(n.title),?3)>0 OR instr(nt_lower(n.plain_text),?3)>0) ORDER BY n.pinned DESC,f.sort_order DESC,f.id,n.sort_order DESC,n.id LIMIT 100 OFFSET ?4").map_err(err)?;
        let rows=stmt.query_map(params![trash,folder,term.trim().to_lowercase(),offset as i64],|r|Ok(Summary{id:r.get(0)?,title:r.get(1)?,folder:r.get(2)?,folder_id:r.get(3)?,deleted:r.get(4)?,plain:r.get(5)?,pinned:r.get(6)?})).map_err(err)?;
        rows.collect::<std::result::Result<Vec<_>,_>>().map_err(err)
    }
    pub fn note(&self,id:i64)->Result<Note> {
        self.db.query_row("SELECT id,folder_id,title,html,original_html,modified_at,deleted,source_json IS NOT NULL OR original_html<>'' FROM notes WHERE id=?1",[id],|r|Ok(Note{id:r.get(0)?,folder_id:r.get(1)?,title:r.get(2)?,html:r.get(3)?,original:r.get(4)?,has_original:r.get(7)?,version:r.get(5)?,deleted:r.get(6)?})).map_err(err)
    }
    pub fn save(&mut self,id:i64,title:&str,html:&str,plain:&str,expected:&str)->Result<String> {
        self.save_grouped(id,title,html,plain,expected,None)
    }
    pub fn save_grouped(&mut self,id:i64,title:&str,html:&str,plain:&str,expected:&str,group:Option<&str>)->Result<String> {
        if html.len()>32*1024*1024 || title.len()>4096 {return Err("Заметка превышает лимит прототипа.".into());}
        let tx=self.db.transaction().map_err(err)?;
        let old:(String,String,i64,String)=tx.query_row("SELECT title,html,native,modified_at FROM notes WHERE id=?1 AND deleted=0",[id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).map_err(err)?;
        if old.3!=expected {return Err(SAVE_CONFLICT.into());}
        if old.0==title && old.1==html {return Ok(old.3);}
        let version=stamp();
        crate::history::record(&tx,id,(&old.0,&old.1,old.2),(title,html),&version,group)?;
        tx.execute("UPDATE notes SET title=?1,html=?2,plain_text=?3,indexed=?6,native=1,modified_at=?4 WHERE id=?5",params![title,html,plain,version,id,!plain.is_empty()||html.is_empty()]).map_err(err)?;
        tx.commit().map_err(err)?;Ok(version)
    }
    pub fn folders(&self)->Result<Vec<Folder>> {
        let mut stmt=self.db.prepare("SELECT f.id,f.name,COUNT(n.id),f.pinned FROM folders f LEFT JOIN notes n ON n.folder_id=f.id AND n.deleted=0 GROUP BY f.id ORDER BY f.pinned DESC,f.sort_order DESC,f.id").map_err(err)?;
        let rows=stmt.query_map([],|r|Ok(Folder{id:r.get(0)?,name:r.get(1)?,notes:r.get(2)?,pinned:r.get(3)?})).map_err(err)?;
        rows.collect::<std::result::Result<Vec<_>,_>>().map_err(err)
    }
    pub fn create_folder(&mut self,name:&str)->Result<i64> {
        let name=folder_name(name)?;
        self.db.execute("INSERT INTO folders(name) VALUES(?1)",[name]).map_err(err)?;
        Ok(self.db.last_insert_rowid())
    }
    pub fn rename_folder(&mut self,id:i64,name:&str)->Result<()> {
        let name=folder_name(name)?;
        if self.db.execute("UPDATE folders SET name=?1 WHERE id=?2",params![name,id]).map_err(err)?!=1{return Err("Папка не найдена.".into());}
        Ok(())
    }
    pub fn delete_empty_folder(&mut self,id:i64)->Result<()> {
        let removed=self.db.execute("DELETE FROM folders WHERE id=?1 AND NOT EXISTS(SELECT 1 FROM notes WHERE folder_id=?1)",[id]).map_err(err)?;
        if removed!=1{return Err("Удалить можно только пустую папку. Сначала переместите заметки в другую папку.".into());}
        Ok(())
    }
    #[cfg(test)]
    pub fn create(&mut self)->Result<i64> {self.create_in_folder(None)}
    pub fn create_in_folder(&mut self,requested:Option<i64>)->Result<i64> {
        let tx=self.db.transaction().map_err(err)?;
        let folder=if let Some(id)=requested {
            let exists:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM folders WHERE id=?1)",[id],|r|r.get(0)).map_err(err)?;
            if !exists{return Err("Папка не найдена.".into());}id
        }else{
            let folder:Option<i64>=tx.query_row("SELECT id FROM folders WHERE import_id IS NULL ORDER BY id LIMIT 1",[],|r|r.get(0)).optional().map_err(err)?;
            if let Some(id)=folder{id}else{tx.execute("INSERT INTO folders(name) VALUES('Локальные заметки')",[]).map_err(err)?;tx.last_insert_rowid()}
        };
        tx.execute("INSERT INTO notes(folder_id,title,html,original_html,plain_text,native,modified_at) VALUES(?1,'Новая заметка','','','',1,?2)",params![folder,stamp()]).map_err(err)?;
        let id=tx.last_insert_rowid();tx.commit().map_err(err)?;Ok(id)
    }
    pub fn move_note(&mut self,id:i64,folder_id:i64,expected:&str)->Result<String> {
        let tx=self.db.transaction().map_err(err)?;
        let (old_folder,old_version):(i64,String)=tx.query_row("SELECT folder_id,modified_at FROM notes WHERE id=?1",[id],|r|Ok((r.get(0)?,r.get(1)?))).map_err(err)?;
        if old_version!=expected{return Err("Заметка уже изменилась. Перемещение отменено.".into());}
        if old_folder==folder_id{return Ok(old_version);}
        let exists:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM folders WHERE id=?1)",[folder_id],|r|r.get(0)).map_err(err)?;
        if !exists{return Err("Папка назначения не найдена.".into());}
        let version=stamp();
        tx.execute("UPDATE notes SET folder_id=?1,modified_at=?2 WHERE id=?3",params![folder_id,version,id]).map_err(err)?;
        tx.commit().map_err(err)?;Ok(version)
    }
    pub fn pin_note(&self,id:i64,pinned:bool,expected:&str)->Result<String>{
        let version=stamp();
        if self.db.execute("UPDATE notes SET pinned=?1,modified_at=?2 WHERE id=?3 AND modified_at=?4 AND deleted=0",params![pinned,version,id,expected]).map_err(err)?!=1{return Err("Заметка уже изменилась или находится в корзине.".into());}Ok(version)
    }
    pub fn pin_folder(&self,id:i64,pinned:bool)->Result<()>{
        if self.db.execute("UPDATE folders SET pinned=?1 WHERE id=?2",params![pinned,id]).map_err(err)?!=1{return Err("Папка не найдена.".into());}Ok(())
    }
    pub fn rename_note(&mut self,id:i64,title:&str,expected:&str)->Result<String>{
        let title=title.trim();if title.is_empty(){return Err("Введите название заметки.".into());}
        let note=self.note(id)?;
        let plain:String=self.db.query_row("SELECT plain_text FROM notes WHERE id=?1",[id],|r|r.get(0)).map_err(err)?;
        self.save(id,title,&note.html,&plain,expected)
    }
    pub fn set_deleted(&mut self,id:i64,deleted:bool,expected:&str)->Result<String>{
        let version=stamp();
        if self.db.execute("UPDATE notes SET deleted=?1,modified_at=?2 WHERE id=?3 AND modified_at=?4",params![deleted,version,id,expected]).map_err(err)?!=1{return Err("Заметка уже изменилась. Действие отменено.".into());}
        Ok(version)
    }
    pub fn revisions(&self,id:i64)->Result<Vec<Revision>>{
        let mut stmt=self.db.prepare("SELECT id,title,saved_at FROM revisions WHERE note_id=?1 ORDER BY id DESC").map_err(err)?;
        let rows=stmt.query_map([id],|r|Ok(Revision{id:r.get(0)?,title:r.get(1)?,saved_at:r.get(2)?})).map_err(err)?;
        rows.collect::<std::result::Result<Vec<_>,_>>().map_err(err)
    }
    pub fn revision(&self,id:i64,revision:Option<i64>)->Result<RevisionContent>{
        if let Some(rev)=revision{
            let title=self.db.query_row("SELECT title FROM revisions WHERE note_id=?1 AND id=?2",params![id,rev],|r|r.get(0)).map_err(err)?;
            Ok(RevisionContent{title,html:crate::history::load(&self.db,id,rev)?})
        }else{
            let (title,html,source):(String,String,Option<String>)=self.db.query_row("SELECT title,original_html,source_json FROM notes WHERE id=?1",[id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).map_err(err)?;
            if source.is_none() && !html.is_empty(){return Ok(RevisionContent{title,html})}
            let source=source.ok_or("У этой заметки нет оригинала импорта.")?;
            let meta:Value=serde_json::from_str(&source).map_err(err)?;
            Ok(RevisionContent{title:meta["name"].as_str().unwrap_or(&title).to_owned(),html})
        }
    }
    pub fn restore_revision(&mut self,id:i64,revision:Option<i64>,expected:&str)->Result<String>{
        let old=self.revision(id,revision)?;
        let version=self.save(id,&old.title,&old.html,"",expected)?;
        Ok(version)
    }
    pub fn unindexed(&self)->Result<Vec<IndexItem>>{
        let mut stmt=self.db.prepare("SELECT id,html,modified_at FROM notes WHERE indexed=0 LIMIT 1").map_err(err)?;
        let rows=stmt.query_map([],|r|Ok(IndexItem{id:r.get(0)?,html:r.get(1)?,version:r.get(2)?})).map_err(err)?;
        rows.collect::<std::result::Result<Vec<_>,_>>().map_err(err)
    }
    pub fn index_text(&self,id:i64,plain:&str,expected:&str)->Result<()> {
        self.db.execute("UPDATE notes SET plain_text=?1,indexed=1 WHERE id=?2 AND modified_at=?3",params![plain,id,expected]).map_err(err)?;Ok(())
    }
    pub fn backup(&self,path:&Path)->Result<()> {
        if path.exists(){return Err("Файл уже существует. Выберите новое имя копии.".into());}
        let temporary=path.with_file_name(format!(".notentica-backup-{}.partial",stamp()));
        let result=(||{
            self.db.execute("VACUUM INTO ?1",[temporary.to_string_lossy().as_ref()]).map_err(err)?;
            std::fs::OpenOptions::new().write(true).open(&temporary).map_err(err)?.sync_all().map_err(err)?;
            if path.exists(){return Err("Файл уже существует. Выберите новое имя копии.".into());}
            std::fs::rename(&temporary,path).map_err(err)?;
            #[cfg(unix)] std::fs::File::open(path.parent().filter(|p|!p.as_os_str().is_empty()).unwrap_or(Path::new("."))).map_err(err)?.sync_all().map_err(err)?;
            Ok(())
        })();
        if result.is_err(){let _=std::fs::remove_file(temporary);}result
    }
    pub fn import_path(&mut self,path:&Path)->Result<Value>{self.import_progress(path,|_,_,_|Ok(()))}
    pub fn import_progress(&mut self,path:&Path,mut progress:impl FnMut(&str,usize,usize)->Result<()>)->Result<Value>{
        let input=File::open(path).map_err(|_|"Не удалось открыть ZIP.")?;
        let mut zip=zip::ZipArchive::new(input).map_err(|_|"Повреждён ZIP.")?;
        if zip.len()>IMPORT_ENTRIES{return Err("Слишком много файлов в архиве.".into());}
        let mut names=BTreeSet::new();let mut total=0u64;let entries=zip.len();
        for i in 0..entries{
            progress("Проверка архива",i,entries)?;
            let file=zip.by_index(i).map_err(|_|"Не удалось прочитать файл ZIP.")?;let name=file.name().to_owned();
            if name.starts_with('/')||name.contains(['\\',':','\0'])||name.split('/').any(|p|p==".."||p==".")||!names.insert(name)||file.unix_mode().map(|m|m&0o170000==0o120000).unwrap_or(false){return Err("ZIP содержит небезопасные или повторяющиеся пути.".into());}
            if file.is_dir(){continue;}if file.size()>32*1024*1024{return Err("Файл ZIP превышает 32 МиБ.".into());}
            total=total.checked_add(file.size()).ok_or("Слишком большой архив.")?;
            if total>16u64*1024*1024*1024{return Err("Распакованный ZIP превышает лимит 16 ГиБ.".into());}
        }
        let manifest=read_json(&mut zip,"manifest.json")?;
        if manifest["format"]!="notentica-export"||manifest["version"]!=1||manifest["scope"]!="active-notes-in-active-folders"{return Err("Нужна выгрузка Notentica v1.".into());}
        let folders=manifest["folders"].as_array().ok_or("Нет блокнотов.")?;let metadata=manifest["notes"].as_array().ok_or("Нет списка заметок.")?;
        if folders.len()>IMPORT_FOLDERS{return Err("В одном архиве допускается до 10 000 папок.".into());}
        if metadata.len()>IMPORT_NOTES{return Err("В одном архиве допускается до 50 000 заметок.".into());}
        let mut digest=Sha256::new();let mut folder_ids=BTreeSet::new();let mut note_ids=BTreeSet::new();
        for f in folders{if !folder_ids.insert(id(&f["id"])?) {return Err("Повторяющийся блокнот.".into());}digest.update(serde_json::to_vec(f).map_err(err)?);}
        for (i,meta) in metadata.iter().enumerate(){
            progress("Проверка заметок",i,metadata.len())?;let nid=id(&meta["id"])?;let fid=id(&meta["folder_id"])?;let path=format!("notes/{nid}.json");
            if meta["json"]!=path||!note_ids.insert(nid)||!folder_ids.contains(&fid){return Err("Нарушена структура архива.".into());}
            let row=read_json(&mut zip,&path)?;
            if row.get("note").is_none()||id(&row["id"])?!=nid||id(&row["folder_id"])?!=fid||row["name"]!=meta["name"]||row["order"]!=meta["order"]{return Err("Заметка не совпадает с оглавлением.".into());}
            let _=text(&row["note"])?;let source=source_metadata(&row)?;
            digest.update(serde_json::to_vec(&source).map_err(err)?);digest.update(serde_json::to_vec(&row).map_err(err)?);
        }
        let fingerprint=format!("{:x}",digest.finalize());
        progress("Подготовка записи",0,metadata.len())?;
        let exists:bool=self.db.query_row("SELECT EXISTS(SELECT 1 FROM imports WHERE id=?1)",[&fingerprint],|r|r.get(0)).map_err(err)?;
        if exists{return Ok(json!({"imported":false,"notes":metadata.len()}));}
        let tx=self.db.transaction().map_err(err)?;
        tx.execute("INSERT INTO imports VALUES(?1,?2)",params![fingerprint,stamp()]).map_err(err)?;
        let mut mapping=BTreeMap::new();
        for f in folders{tx.execute("INSERT INTO folders(name,sort_order,import_id,source_json) VALUES(?1,?2,?3,?4)",params![text(&f["name"])?,order(&f["order"])?,fingerprint,f.to_string()]).map_err(err)?;mapping.insert(id(&f["id"])?,tx.last_insert_rowid());}
        for (i,meta) in metadata.iter().enumerate(){
            progress("Запись заметок",i,metadata.len())?;
            let row=read_json(&mut zip,&format!("notes/{}.json",id(&meta["id"])?))?;let source=source_metadata(&row)?;let html=text(&row["note"])?;
            tx.execute("INSERT INTO notes(folder_id,title,html,original_html,plain_text,native,sort_order,modified_at,source_json) VALUES(?1,?2,?3,?3,'',0,?4,?5,?6)",params![mapping[&id(&row["folder_id"])?],text(&row["name"])?,html,order(&row["order"])?,stamp(),source.to_string()]).map_err(err)?;
        }
        progress("Завершение",metadata.len(),metadata.len())?;tx.commit().map_err(err)?;Ok(json!({"imported":true,"notes":metadata.len()}))
    }

}
fn read_json(zip:&mut zip::ZipArchive<File>,name:&str)->Result<Value>{
    let mut file=zip.by_name(name).map_err(|_|format!("Отсутствует файл: {name}"))?;let mut bytes=Vec::new();
    file.by_ref().take(32*1024*1024+1).read_to_end(&mut bytes).map_err(|_|"Ошибка чтения/CRC архива.")?;
    if bytes.len()>32*1024*1024{return Err("Файл ZIP превышает 32 МиБ.".into());}
    serde_json::from_slice(&bytes).map_err(|_|format!("Повреждён JSON: {name}"))
}
fn source_metadata(row:&Value)->Result<Value>{Ok(Value::Object(row.as_object().ok_or("Неверная заметка.")?.iter().filter(|(k,_)|k.as_str()!="note").map(|(k,v)|(k.clone(),v.clone())).collect()))}
fn folder_name(name:&str)->Result<&str>{
    let name=name.trim();
    if name.is_empty() || name.chars().count()>200 || name.chars().any(char::is_control){return Err("Название папки должно содержать от 1 до 200 символов без переносов строк.".into());}
    Ok(name)
}
fn id(v:&Value)->Result<i64>{let n=v.as_i64().or_else(||v.as_str().and_then(|s|s.parse().ok())).ok_or("Некорректный ID.")?;if !(1..=2147483647).contains(&n){return Err("Некорректный ID.".into());}Ok(n)}
fn order(v:&Value)->Result<i64>{if v.is_null(){return Ok(0);}v.as_i64().or_else(||v.as_str().and_then(|s|s.parse().ok())).filter(|n|i32::try_from(*n).is_ok()).ok_or("Некорректный порядок.".into())}
fn text(v:&Value)->Result<&str>{if v.is_null(){Ok("")}else{v.as_str().ok_or("Некорректный текст заметки.".into())}}

#[cfg(test)] mod tests{
    use super::*;
    fn setup()->(std::path::PathBuf,Store){let dir=std::env::temp_dir().join(format!("notentica-test-{}",stamp()));std::fs::create_dir_all(&dir).unwrap();let s=Store::open(&dir.join("notes.sqlite")).unwrap();(dir,s)}
    fn fixture(name:&str)->std::path::PathBuf{Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures").join(name)}
    #[test]fn migrate_v2_pin_and_rename_preserve_note_content(){
        let(d,mut s)=setup();s.import_path(&fixture("sample.zip")).unwrap();let before=s.note(s.list().unwrap()[0].id).unwrap();
        s.db.execute_batch("ALTER TABLE notes DROP COLUMN pinned;ALTER TABLE folders DROP COLUMN pinned;PRAGMA user_version=2;").unwrap();drop(s);
        let mut s=Store::open(&d.join("notes.sqlite")).unwrap();assert_eq!(s.note(before.id).unwrap().html,before.html);assert!(!s.list().unwrap()[0].pinned);
        let version=s.pin_note(before.id,true,&before.version).unwrap();assert!(s.list().unwrap()[0].pinned);s.pin_folder(before.folder_id,true).unwrap();assert!(s.folders().unwrap()[0].pinned);
        assert!(s.rename_note(before.id,"Устаревшее имя",&before.version).is_err());
        let renamed=s.rename_note(before.id,"Новое название",&version).unwrap();let after=s.note(before.id).unwrap();assert_eq!(after.html,before.html);assert_eq!(after.original,before.original);assert_eq!(after.title,"Новое название");assert_eq!(s.revisions(before.id).unwrap().len(),1);
        let deleted=s.set_deleted(before.id,true,&renamed).unwrap();assert!(s.pin_note(before.id,false,&deleted).is_err());assert!(s.rename_note(before.id,"В корзине",&deleted).is_err());
        assert!(std::fs::read_dir(&d).unwrap().any(|e|e.unwrap().file_name().to_string_lossy().contains("before-v3-")));
        drop(s);let _=std::fs::remove_dir_all(d);
    }
    #[test]fn upgrade_v1_preserves_import_and_original(){
        let d=std::env::temp_dir().join(format!("notentica-migration-{}",stamp()));std::fs::create_dir_all(&d).unwrap();
        let path=d.join("notes.sqlite");let db=Connection::open(&path).unwrap();db.execute_batch(include_str!("schema.sql")).unwrap();
        db.execute_batch("INSERT INTO folders(id,name) VALUES(1,'До обновления');INSERT INTO notes(id,folder_id,title,html,original_html,plain_text,native,modified_at) VALUES(1,1,'Название','<p>Правка</p>','<p>Оригинал</p>','Правка',1,'123');").unwrap();drop(db);
        let s=Store::open(&path).unwrap();let n=s.note(1).unwrap();assert_eq!(n.html,"<p>Правка</p>");assert_eq!(n.original,"<p>Оригинал</p>");assert!(!n.deleted);assert_eq!(s.unindexed().unwrap().len(),1);assert_eq!(n.version,"123");
        let copy=std::fs::read_dir(&d).unwrap().filter_map(|e|e.ok()).find(|e|e.file_name().to_string_lossy().contains("before-v3-")).unwrap();
        let previous=Connection::open(copy.path()).unwrap();assert_eq!(previous.query_row("PRAGMA user_version",[],|r|r.get::<_,i64>(0)).unwrap(),1);assert_eq!(previous.query_row("SELECT original_html FROM notes WHERE id=1",[],|r|r.get::<_,String>(0)).unwrap(),"<p>Оригинал</p>");drop(previous);
        drop(s);let _=std::fs::remove_dir_all(d);
    }
    #[test]fn trash_restoration_history_and_index_conflicts(){
        let(d,mut s)=setup();s.import_path(&fixture("sample.zip")).unwrap();let n=s.note(s.list().unwrap()[0].id).unwrap();
        let changed=s.save(n.id,"Правка","<p>Новый текст</p>","Новый текст",&n.version).unwrap();
        let deleted=s.set_deleted(n.id,true,&changed).unwrap();assert!(s.note(n.id).unwrap().deleted);
        assert!(s.save(n.id,"Потеря","bad","bad",&deleted).is_err());assert!(s.set_deleted(n.id,false,&changed).is_err());
        let restored=s.set_deleted(n.id,false,&deleted).unwrap();let revision=s.revisions(n.id).unwrap()[0].id;
        assert!(s.revision(n.id+1000,Some(revision)).is_err());
        s.restore_revision(n.id,Some(revision),&restored).unwrap();let after=s.note(n.id).unwrap();assert_eq!(after.html,n.html);assert_eq!(after.original,n.original);assert_eq!(s.revisions(n.id).unwrap().len(),2);
        s.index_text(n.id,"Устаревший индекс",&n.version).unwrap();assert_ne!(s.list().unwrap().iter().find(|r|r.id==n.id).unwrap().plain,"Устаревший индекс");
        s.index_text(n.id,"Актуальный текст",&after.version).unwrap();assert_eq!(s.list().unwrap().iter().find(|r|r.id==n.id).unwrap().plain,"Актуальный текст");assert_eq!(s.note(n.id).unwrap().version,after.version);
        s.restore_revision(n.id,None,&after.version).unwrap();assert_eq!(s.note(n.id).unwrap().html,n.original);
        drop(s);let _=std::fs::remove_dir_all(d);
    }
    #[test]fn failed_history_restore_retains_current_and_revisions(){
        let(d,mut s)=setup();let id=s.create().unwrap();let n=s.note(id).unwrap();let version=s.save(id,"Текущий","<p>Текст</p>","Текст",&n.version).unwrap();let rev=s.revisions(id).unwrap()[0].id;
        s.db.execute_batch("CREATE TRIGGER reject_restore BEFORE UPDATE ON notes BEGIN SELECT RAISE(FAIL,'disk failure'); END;").unwrap();
        assert!(s.restore_revision(id,Some(rev),&version).is_err());assert_eq!(s.note(id).unwrap().html,"<p>Текст</p>");assert_eq!(s.revisions(id).unwrap().len(),1);
        drop(s);let _=std::fs::remove_dir_all(d);
    }
    #[test]fn folder_lifecycle_and_note_move_preserve_content(){
        let(d,mut s)=setup();s.import_path(&fixture("sample.zip")).unwrap();
        let note=s.note(s.list().unwrap()[0].id).unwrap();
        let destination=s.create_folder("  Инструкции  ").unwrap();
        assert_eq!(s.folders().unwrap().iter().find(|f|f.id==destination).unwrap().notes,0);
        let moved=s.move_note(note.id,destination,&note.version).unwrap();
        let after=s.note(note.id).unwrap();assert_eq!(after.html,note.html);assert_eq!(after.original,note.original);
        assert_eq!(after.folder_id,destination);assert_eq!(after.version,moved);
        assert!(s.delete_empty_folder(destination).is_err());
        s.rename_folder(destination,"Справочник").unwrap();
        assert_eq!(s.folders().unwrap().iter().find(|f|f.id==destination).unwrap().notes,1);
        assert!(s.move_note(note.id,note.folder_id,&note.version).is_err());
        assert!(s.move_note(note.id,999999,&moved).is_err());
        assert_eq!(s.note(note.id).unwrap().version,moved);
        s.move_note(note.id,note.folder_id,&moved).unwrap();s.delete_empty_folder(destination).unwrap();
        drop(s);let _=std::fs::remove_dir_all(d);
    }
    #[test]fn creating_in_selected_folder_and_invalid_names(){
        let(d,mut s)=setup();let folder=s.create_folder("Работа").unwrap();
        let id=s.create_in_folder(Some(folder)).unwrap();assert_eq!(s.note(id).unwrap().folder_id,folder);
        assert!(s.create_in_folder(Some(999999)).is_err());
        for name in [" ","bad\nname",&"а".repeat(201)]{assert!(s.create_folder(name).is_err());}
        assert_eq!(s.list().unwrap().len(),1);assert_eq!(s.folders().unwrap().len(),1);
        drop(s);let _=std::fs::remove_dir_all(d);
    }
    #[test]fn imports_preserve_originals_and_deduplicate(){let(d,mut s)=setup();assert_eq!(s.import_path(&fixture("sample.zip")).unwrap()["notes"],3);assert_eq!(s.import_path(&fixture("same-content.zip")).unwrap()["imported"],false);let n=s.note(s.list().unwrap()[0].id).unwrap();let version=s.save(n.id,"Новое","<p>Правка</p>","Правка",&n.version).unwrap();assert_eq!(s.note(n.id).unwrap().original,n.original);assert!(s.save(n.id,"Устаревшее","bad","bad",&n.version).is_err());assert_eq!(s.note(n.id).unwrap().version,version);drop(s);let _=std::fs::remove_dir_all(d);}
    #[test]fn invalid_import_never_changes_database(){let(d,mut s)=setup();for name in ["traversal.zip","missing-note.zip","wrong-version.zip","bad-folder.zip","duplicate-note.zip","mismatch.zip","too-large.zip","broken.zip"]{assert!(s.import_path(&fixture(name)).is_err(),"{name}");assert!(s.list().unwrap().is_empty());}drop(s);let _=std::fs::remove_dir_all(d);}
    #[test]fn failed_save_rolls_back_revision(){let(d,mut s)=setup();let n=s.create().unwrap();let old=s.note(n).unwrap();s.db.execute_batch("CREATE TRIGGER reject_save BEFORE UPDATE ON notes BEGIN SELECT RAISE(FAIL,'test failure'); END;").unwrap();assert!(s.save(n,"text","text","text",&old.version).is_err());let count:i64=s.db.query_row("SELECT COUNT(*) FROM revisions",[],|r|r.get(0)).unwrap();assert_eq!(count,0);assert_eq!(s.note(n).unwrap().html,"");drop(s);let _=std::fs::remove_dir_all(d);}
    #[test]fn backup_reopens(){let(d,mut s)=setup();s.import_path(&fixture("sample.zip")).unwrap();s.backup(&d.join("backup.sqlite")).unwrap();let b=Store::open(&d.join("backup.sqlite")).unwrap();assert_eq!(b.list().unwrap().len(),3);drop(b);drop(s);let _=std::fs::remove_dir_all(d);}
}

#[cfg(test)]mod collection_tests{
 use super::*;
 #[test]fn cancelled_import_rolls_back_after_writes(){
  let dir=std::env::temp_dir().join(format!("notentica-cancel-{}",stamp()));std::fs::create_dir_all(&dir).unwrap();let mut store=Store::open(&dir.join("notes.sqlite")).unwrap();let local=store.create().unwrap();
  let fixture=Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/sample.zip");
  let result=store.import_progress(&fixture,|phase,n,_|{if phase=="Запись заметок"&&n==1{Err("cancel".into())}else{Ok(())}});assert!(result.is_err());assert_eq!(store.list().unwrap().len(),1);assert!(store.note(local).is_ok());assert_eq!(store.db.query_row::<i64,_,_>("SELECT count(*) FROM imports",[],|r|r.get(0)).unwrap(),0);drop(store);std::fs::remove_dir_all(dir).unwrap();
 }
 #[test]fn russian_search_in_full_text_with_pagination(){
  let dir=std::env::temp_dir().join(format!("notentica-search-{}",stamp()));std::fs::create_dir_all(&dir).unwrap();let mut store=Store::open(&dir.join("notes.sqlite")).unwrap();let folder=store.create_folder("Tests").unwrap();
  for _ in 0..205{let id=store.create_in_folder(Some(folder)).unwrap();let n=store.note(id).unwrap();store.save(id,"Name","<p>Text</p>",&format!("{} ЁЖИК", "long ".repeat(200)),&n.version).unwrap();}
  assert_eq!(store.search(None,false,"ёжик",0).unwrap().len(),100);assert_eq!(store.search(Some(folder),false,"ЁЖИК",200).unwrap().len(),5);assert!(store.search(None,true,"ёжик",0).unwrap().is_empty());assert!(store.list().unwrap().iter().all(|n|n.plain.chars().count()<=160));drop(store);std::fs::remove_dir_all(dir).unwrap();
 }
}

#[cfg(test)]
mod measurements {
 use super::*;
 #[test]
 #[ignore = "Generate fixtures/large.zip with tools/make_large_fixture.py first"]
 fn large_collection() {
  let directory=std::env::temp_dir().join(format!("notentica-measure-{}",stamp()));std::fs::create_dir_all(&directory).unwrap();
  let mut store=Store::open(&directory.join("notes.sqlite")).unwrap();
  let start=std::time::Instant::now();let result=store.import_path(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/large.zip")).unwrap();let import_ms=start.elapsed().as_millis();assert_eq!(result["notes"],10000);
  // Synthetic HTML contains only paragraphs, so this prepares representative searchable text.
  store.db.execute("UPDATE notes SET plain_text=html,indexed=1",[]).unwrap();
  let start=std::time::Instant::now();let found=store.search(None,false,"метка 9999",0).unwrap();let search_ms=start.elapsed().as_millis();assert_eq!(found.len(),1);
  let start=std::time::Instant::now();assert_eq!(store.search(None,false,"",9900).unwrap().len(),100);let page_ms=start.elapsed().as_millis();
  println!("MEASUREMENT {}",json!({"notes":10000,"import_ms":import_ms,"search_ms":search_ms,"last_page_ms":page_ms,"database_bytes":std::fs::metadata(directory.join("notes.sqlite")).unwrap().len()}));
  drop(store);std::fs::remove_dir_all(directory).unwrap();
 }
}
