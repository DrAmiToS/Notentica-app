//! Profile settings, consistent snapshots and transactional restore.
use crate::store::Store;
use fs2::FileExt;
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::{fs::{self, File, OpenOptions}, path::{Path, PathBuf}, time::{Duration, SystemTime, UNIX_EPOCH}};

type Result<T> = std::result::Result<T, String>;
fn error(e:impl std::fmt::Display)->String{format!("Ошибка работы с данными: {e}")}
// Wall clocks may repeat (notably on Windows) or move backwards.
// Share one monotonic allocator for filenames, tickets and note versions.
fn reserve_stamp(now:u128)->String{
    static LAST:std::sync::Mutex<u128>=std::sync::Mutex::new(0);
    let mut last=LAST.lock().unwrap_or_else(|poisoned|poisoned.into_inner());
    *last=now.max(last.saturating_add(1));
    last.to_string()
}
pub fn stamp()->String{reserve_stamp(SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos())}
#[derive(Clone,Serialize,Deserialize)]
#[serde(default)]
struct Preferences {directory:Option<PathBuf>,backup_directory:Option<PathBuf>,automatic:bool,backup_id:String}
impl Default for Preferences{fn default()->Self{Self{directory:None,backup_directory:None,automatic:true,backup_id:format!("{}-{}",std::process::id(),stamp())}}}
#[derive(Serialize)]
pub struct Status {pub directory:String,pub backup_directory:String,pub automatic:bool,pub last_backup:Option<String>}
#[derive(Serialize)]
pub struct RestorePreview {pub ticket:String,pub name:String,pub notes:i64,pub trash:i64,pub folders:i64,pub revisions:i64}
#[derive(Serialize)]pub struct PurgePreview{pub ticket:String,pub notes:usize,pub revisions:i64}
struct PendingPurge{ticket:String,notes:Vec<(i64,String)>}
struct PendingRestore {ticket:String,path:PathBuf}
impl Drop for PendingRestore{fn drop(&mut self){let _=fs::remove_file(&self.path);}}
pub struct Library {purge:Option<PendingPurge>,pub export:Option<crate::export::Export>,pub store:Store,pub directory:PathBuf,_lock:File,settings:Connection,prefs:Preferences,pending:Option<PendingRestore>,last_backup:Option<String>}
fn lock(directory:&Path)->Result<File>{
    fs::create_dir_all(directory).map_err(error)?;
    let file=OpenOptions::new().create(true).truncate(false).read(true).write(true).open(directory.join("notentica-web.lock")).map_err(error)?;
    file.try_lock_exclusive().map_err(|_|"Это хранилище уже открыто в другом экземпляре приложения.".to_string())?;Ok(file)
}
impl Library{
    pub fn open(root:&Path)->Result<Self>{
        fs::create_dir_all(root).map_err(error)?;
        let settings=Connection::open(root.join("preferences.sqlite")).map_err(error)?;
        settings.execute_batch("PRAGMA synchronous=FULL;CREATE TABLE IF NOT EXISTS preferences(id INTEGER PRIMARY KEY CHECK(id=1),json TEXT NOT NULL);").map_err(error)?;
        let prefs=match settings.query_row::<String,_,_>("SELECT json FROM preferences WHERE id=1",[],|r|r.get(0)){
            Ok(json)=>serde_json::from_str(&json).map_err(error)?,Err(rusqlite::Error::QueryReturnedNoRows)=>Preferences::default(),Err(e)=>return Err(error(e))};
        let directory=prefs.directory.clone().unwrap_or_else(||root.to_path_buf());
        let guard=lock(&directory)?;let directory=directory.canonicalize().map_err(error)?;
        let store=Store::open(&directory.join("notentica.sqlite"))?;
        let library=Self{purge:None,export:None,store,directory,_lock:guard,settings,prefs,pending:None,last_backup:None};library.save_preferences(&library.prefs)?;Ok(library)
    }
    fn save_preferences(&self,prefs:&Preferences)->Result<()>{
        self.settings.execute("INSERT INTO preferences(id,json) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET json=excluded.json",[serde_json::to_string(prefs).map_err(error)?]).map_err(error)?;Ok(())
    }
    pub fn backup_directory(&self)->PathBuf{self.prefs.backup_directory.clone().unwrap_or_else(||self.directory.join("backups"))}
    pub fn status(&self)->Status{Status{directory:self.directory.to_string_lossy().into(),backup_directory:self.backup_directory().to_string_lossy().into(),automatic:self.prefs.automatic,last_backup:self.last_backup.clone()}}
    pub fn set_automatic(&mut self,enabled:bool)->Result<Status>{let mut prefs=self.prefs.clone();prefs.automatic=enabled;self.save_preferences(&prefs)?;self.prefs=prefs;Ok(self.status())}
    pub fn set_backup_directory(&mut self,path:&Path)->Result<Status>{
        fs::create_dir_all(path).map_err(error)?;let path=path.canonicalize().map_err(error)?;
        // Verify write access before remembering a destination.
        let probe=path.join(format!(".notentica-probe-{}",stamp()));let file=OpenOptions::new().write(true).create_new(true).open(&probe).map_err(error)?;file.sync_all().map_err(error)?;drop(file);fs::remove_file(probe).map_err(error)?;
        let mut prefs=self.prefs.clone();prefs.backup_directory=Some(path);self.save_preferences(&prefs)?;self.prefs=prefs;Ok(self.status())
    }
    pub fn snapshot(&mut self,kind:&str)->Result<PathBuf>{
        let directory=self.backup_directory();fs::create_dir_all(&directory).map_err(error)?;
        let path=directory.join(format!("{kind}-{}.sqlite",stamp()));self.store.backup(&path)?;
        self.last_backup=Some(path.to_string_lossy().into());Ok(path)
    }
    pub fn automatic_backup(&mut self)->Result<Option<String>>{
        if !self.prefs.automatic{return Ok(None)}
        let count:i64=self.store.db.query_row("SELECT count(*) FROM notes",[],|r|r.get(0)).map_err(error)?;
        if count==0{return Ok(None)}
        let directory=self.backup_directory();fs::create_dir_all(&directory).map_err(error)?;
        let prefix=format!("auto-{}-",self.prefs.backup_id);let mut owned=Vec::new();
        for entry in fs::read_dir(&directory).map_err(error)?{
            let entry=entry.map_err(error)?;if !entry.file_type().map_err(error)?.is_file(){continue}
            let name=entry.file_name();let name=name.to_string_lossy();
            if let Some(time)=name.strip_prefix(&prefix).and_then(|n|n.strip_suffix(".sqlite")).and_then(|n|n.parse::<u128>().ok()){owned.push((time,entry.path()));}
        }
        owned.sort_by_key(|x|x.0);
        let now=SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
        if let Some((time,path))=owned.last(){if *time<=now&&now-time<Duration::from_secs(86400).as_nanos(){self.last_backup=Some(path.to_string_lossy().into());return Ok(None)}}
        let path=self.snapshot(&format!("auto-{}",self.prefs.backup_id))?;
        // The new snapshot must succeed before removing any older owned copies.
        for (_,old) in owned.iter().take(owned.len().saturating_sub(6)){fs::remove_file(old).map_err(error)?;}
        Ok(Some(path.to_string_lossy().into()))
    }
    pub fn prepare_restore(&mut self,path:&Path)->Result<RestorePreview>{
        self.pending=None;
        if fs::metadata(path).map_err(error)?.len()>8*1024*1024*1024{return Err("Копия превышает поддерживаемый размер 8 ГиБ.".into())}
        let source=Connection::open_with_flags(path,OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(error)?;
        source.busy_timeout(Duration::from_secs(5)).map_err(error)?;
        let ticket=stamp();let pending=PendingRestore{ticket:ticket.clone(),path:self.directory.join(format!(".restore-{ticket}.sqlite"))};
        source.backup("main",&pending.path,None).map_err(error)?;drop(source);
        let checked=Connection::open_with_flags(&pending.path,OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(error)?;
        validate(&checked)?;
        let count=|query|checked.query_row(query,[],|r|r.get::<_,i64>(0)).map_err(error);
        let preview=RestorePreview{ticket,name:path.file_name().unwrap_or_default().to_string_lossy().into(),notes:count("SELECT count(*) FROM notes WHERE deleted=0")?,trash:count("SELECT count(*) FROM notes WHERE deleted=1")?,folders:count("SELECT count(*) FROM folders")?,revisions:count("SELECT count(*) FROM revisions")?};
        drop(checked);self.pending=Some(pending);Ok(preview)
    }
    pub fn cancel_restore(&mut self){self.pending=None;}
    pub fn restore(&mut self,ticket:&str)->Result<String>{
        let pending=self.pending.as_ref().filter(|p|p.ticket==ticket).ok_or("Выберите копию заново: предварительная проверка устарела.")?;
        let path=pending.path.clone();
        let safety=self.snapshot("before-restore")?;
        self.store.db.execute("ATTACH DATABASE ?1 AS incoming",[path.to_string_lossy().as_ref()]).map_err(error)?;
        let result:Result<()>=(||{
            let tx=self.store.db.transaction().map_err(error)?;
            tx.execute_batch("DELETE FROM revisions;DELETE FROM notes;DELETE FROM folders;DELETE FROM imports;
              INSERT INTO imports SELECT id,imported_at FROM incoming.imports;
              INSERT INTO folders SELECT id,name,sort_order,import_id,source_json,pinned FROM incoming.folders;
              INSERT INTO notes SELECT id,folder_id,title,html,original_html,plain_text,native,sort_order,modified_at,source_json,deleted,indexed,pinned FROM incoming.notes;
              INSERT INTO revisions SELECT id,note_id,title,html,native,saved_at FROM incoming.revisions;").map_err(error)?;
            tx.execute("UPDATE notes SET modified_at=?1",[stamp()]).map_err(error)?;
            tx.commit().map_err(error)?;Ok(())
        })();
        let detached=self.store.db.execute_batch("DETACH DATABASE incoming").map_err(error);
        result?;detached?;self.pending=None;self.purge=None;Ok(safety.to_string_lossy().into())
    }
    pub fn prepare_purge(&mut self,id:Option<i64>)->Result<PurgePreview>{
        let mut stmt=self.store.db.prepare("SELECT id,modified_at FROM notes WHERE deleted=1 AND (?1 IS NULL OR id=?1) ORDER BY id").map_err(error)?;
        let notes=stmt.query_map([id],|r|Ok((r.get(0)?,r.get(1)?))).map_err(error)?.collect::<std::result::Result<Vec<(i64,String)>,_>>().map_err(error)?;
        if notes.is_empty(){return Err("В корзине нет выбранных заметок.".into())}
        let revisions=self.store.db.query_row("SELECT count(*) FROM revisions r JOIN notes n ON r.note_id=n.id WHERE n.deleted=1 AND (?1 IS NULL OR n.id=?1)",[id],|r|r.get(0)).map_err(error)?;
        let ticket=stamp();let preview=PurgePreview{ticket:ticket.clone(),notes:notes.len(),revisions};self.purge=Some(PendingPurge{ticket,notes});Ok(preview)
    }
    pub fn cancel_purge(&mut self){self.purge=None;}
    pub fn purge(&mut self,ticket:&str)->Result<String>{
        let pending=self.purge.as_ref().filter(|p|p.ticket==ticket).ok_or("Подтверждение устарело. Откройте очистку заново.")?;
        let notes=pending.notes.clone();
        for (id,version) in &notes{
            let valid:bool=self.store.db.query_row("SELECT EXISTS(SELECT 1 FROM notes WHERE id=?1 AND deleted=1 AND modified_at=?2)",rusqlite::params![id,version],|r|r.get(0)).map_err(error)?;
            if !valid{return Err("Состав корзины изменился. Удаление отменено; проверьте список заново.".into())}
        }
        let safety=self.snapshot("before-delete")?;
        let tx=self.store.db.transaction().map_err(error)?;
        for (id,version) in notes{
            tx.execute("DELETE FROM revisions WHERE note_id=?1",[id]).map_err(error)?;
            if tx.execute("DELETE FROM notes WHERE id=?1 AND deleted=1 AND modified_at=?2",rusqlite::params![id,version]).map_err(error)?!=1{return Err("Заметка изменилась. Удаление отменено.".into())}
        }
        tx.commit().map_err(error)?;self.purge=None;Ok(safety.to_string_lossy().into())
    }
    pub fn relocate(&mut self,destination:&Path)->Result<Status>{
        fs::create_dir_all(destination).map_err(error)?;let destination=destination.canonicalize().map_err(error)?;
        if destination==self.directory{return Ok(self.status())}
        let guard=lock(&destination)?;let path=destination.join("notentica.sqlite");
        if path.exists(){return Err("В выбранной папке уже есть база. Выберите пустой каталог для переноса.".into())}
        self.store.backup(&path)?;
        let next=Store::open(&path)?;validate(&next.db)?;
        let mut prefs=self.prefs.clone();prefs.directory=Some(destination.clone());self.save_preferences(&prefs)?;
        self.pending=None;self.purge=None;self.export=None;self.store=next;self._lock=guard;self.directory=destination;self.prefs=prefs;Ok(self.status())
    }
}
fn validate(db:&Connection)->Result<()>{
    db.execute_batch("PRAGMA trusted_schema=OFF;").map_err(error)?;
    let version:i64=db.query_row("PRAGMA user_version",[],|r|r.get(0)).map_err(error)?;
    if version!=3{return Err("Нужна резервная копия Notentica со схемой v3. Откройте более старую копию в совместимой версии приложения и создайте новую.".into())}
    let mut statement=db.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").map_err(error)?;
    for row in statement.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,Option<String>>(2)?))).map_err(error)?{
        let (kind,name,sql)=row.map_err(error)?;
        if !((kind=="table"&&["imports","folders","notes","revisions"].contains(&name.as_str()))||(kind=="index"&&name=="notes_folder"))||sql.unwrap_or_default().to_uppercase().contains("VIRTUAL TABLE"){return Err("Файл содержит неподдерживаемую структуру базы.".into())}
    }
    for (table,expected) in [
        ("imports","id,imported_at"),("folders","id,name,sort_order,import_id,source_json,pinned"),
        ("notes","id,folder_id,title,html,original_html,plain_text,native,sort_order,modified_at,source_json,deleted,indexed,pinned"),
        ("revisions","id,note_id,title,html,native,saved_at")]{
        let mut q=db.prepare(&format!("PRAGMA table_info({table})")).map_err(error)?;
        let names=q.query_map([],|r|r.get::<_,String>(1)).map_err(error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(error)?;
        if names.join(",")!=expected{return Err("Это не поддерживаемая копия Notentica.".into())}
    }
    let integrity:String=db.query_row("PRAGMA quick_check",[],|r|r.get(0)).map_err(error)?;
    if integrity!="ok"{return Err("Проверка целостности копии не пройдена.".into())}
    if db.prepare("PRAGMA foreign_key_check").map_err(error)?.query([]).map_err(error)?.next().map_err(error)?.is_some(){return Err("В копии нарушены связи заметок и папок.".into())}
    Ok(())
}

#[cfg(test)]mod tests{
 use super::*;
 fn library()->(PathBuf,Library){let root=std::env::temp_dir().join(format!("notentica-library-{}",stamp()));let l=Library::open(&root).unwrap();(root,l)}
 #[test]fn restore_roundtrip_and_safety(){
  let(root,mut l)=library();let id=l.store.create().unwrap();let n=l.store.note(id).unwrap();let v=l.store.save(id,"old","<p>old</p>","old",&n.version).unwrap();
  let copy=root.join("copy.sqlite");l.store.backup(&copy).unwrap();l.store.save(id,"new","<p>new</p>","new",&v).unwrap();
  let preview=l.prepare_restore(&copy).unwrap();assert_eq!(preview.notes,1);assert_eq!(l.store.note(id).unwrap().title,"new");
  assert!(l.restore("wrong").is_err());let safety=l.restore(&preview.ticket).unwrap();assert_eq!(l.store.note(id).unwrap().title,"old");
  let old=Store::open(Path::new(&safety)).unwrap();assert_eq!(old.note(id).unwrap().title,"new");assert!(l.restore(&preview.ticket).is_err());drop(old);drop(l);fs::remove_dir_all(root).unwrap();
 }
 #[test]fn invalid_copy_does_not_change_active_data(){
  let(root,mut l)=library();let id=l.store.create().unwrap();let bad=root.join("bad.sqlite");fs::write(&bad,b"not a db").unwrap();assert!(l.prepare_restore(&bad).is_err());assert!(l.store.note(id).is_ok());
  let copy=root.join("copy.sqlite");l.store.backup(&copy).unwrap();let db=Connection::open(&copy).unwrap();db.execute_batch("CREATE TRIGGER evil AFTER INSERT ON notes BEGIN DELETE FROM folders;END;").unwrap();drop(db);assert!(l.prepare_restore(&copy).is_err());assert_eq!(l.store.list().unwrap().len(),1);drop(l);fs::remove_dir_all(root).unwrap();
 }
 #[test]fn failed_restore_rolls_back(){
  let(root,mut l)=library();let id=l.store.create().unwrap();let copy=root.join("copy.sqlite");l.store.backup(&copy).unwrap();let p=l.prepare_restore(&copy).unwrap();
  l.store.db.execute_batch("CREATE TRIGGER reject_delete BEFORE DELETE ON notes BEGIN SELECT RAISE(FAIL,'test');END;").unwrap();assert!(l.restore(&p.ticket).is_err());assert!(l.store.note(id).is_ok());drop(l);fs::remove_dir_all(root).unwrap();
 }
 #[test]fn move_reopens_and_original_remains(){
  let(root,mut l)=library();let id=l.store.create().unwrap();let dest=root.join("moved");l.relocate(&dest).unwrap();let note=l.store.note(id).unwrap();l.store.save(id,"moved","text","text",&note.version).unwrap();assert!(root.join("notentica.sqlite").exists());assert!(l.relocate(&root).is_err());drop(l);
  let l=Library::open(&root).unwrap();assert_eq!(l.directory,dest.canonicalize().unwrap());assert_eq!(l.store.note(id).unwrap().title,"moved");drop(l);fs::remove_dir_all(root).unwrap();
 }
 #[test]fn auto_backup_retains_owned_only_and_disabled(){
  let(root,mut l)=library();l.store.create().unwrap();let dir=l.backup_directory();fs::create_dir_all(&dir).unwrap();fs::write(dir.join("manual.sqlite"),b"leave").unwrap();
  for i in 1..10{fs::write(dir.join(format!("auto-{}-{i}.sqlite",l.prefs.backup_id)),b"old").unwrap();}
  fs::write(dir.join("auto-other-1.sqlite"),b"leave other library").unwrap();assert!(l.automatic_backup().unwrap().is_some());assert!(dir.join("manual.sqlite").exists());assert!(dir.join("auto-other-1.sqlite").exists());assert_eq!(fs::read_dir(&dir).unwrap().count(),9);assert!(l.automatic_backup().unwrap().is_none());l.set_automatic(false).unwrap();drop(l);let l=Library::open(&root).unwrap();assert!(!l.status().automatic);drop(l);fs::remove_dir_all(root).unwrap();
 }
}

#[cfg(test)]mod purge_tests{
 use super::*;
 #[test]fn purge_only_confirmed_trash_with_safety_and_stale_guard(){
  let root=std::env::temp_dir().join(format!("notentica-purge-{}",stamp()));let mut library=Library::open(&root).unwrap();let active=library.store.create().unwrap();let trash=library.store.create().unwrap();let n=library.store.note(trash).unwrap();library.store.set_deleted(trash,true,&n.version).unwrap();
  assert!(library.prepare_purge(Some(active)).is_err());let p=library.prepare_purge(None).unwrap();let n=library.store.note(trash).unwrap();library.store.set_deleted(trash,false,&n.version).unwrap();assert!(library.purge(&p.ticket).is_err());
  let n=library.store.note(trash).unwrap();library.store.set_deleted(trash,true,&n.version).unwrap();let p=library.prepare_purge(None).unwrap();let safety=library.purge(&p.ticket).unwrap();assert!(library.store.note(trash).is_err());assert!(library.store.note(active).is_ok());let backup=Store::open(Path::new(&safety)).unwrap();assert!(backup.note(trash).unwrap().deleted);drop(backup);drop(library);fs::remove_dir_all(root).unwrap();
 }
}

#[cfg(test)] mod stamp_tests {
    #[test] fn repeated_clock_values_are_unique_across_threads() {
        let threads:Vec<_>=(0..16).map(|_|std::thread::spawn(||
            (0..64).map(|_|super::reserve_stamp(42)).collect::<Vec<_>>()
        )).collect();
        let values:std::collections::BTreeSet<_>=threads.into_iter()
            .flat_map(|thread|thread.join().unwrap()).collect();
        assert_eq!(values.len(),1024);
    }
}
