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
struct Preferences {retention:Retention,directory:Option<PathBuf>,backup_directory:Option<PathBuf>,automatic:bool,backup_id:String}
impl Default for Preferences{fn default()->Self{Self{retention:Retention::default(),directory:None,backup_directory:None,automatic:true,backup_id:format!("{}-{}",std::process::id(),stamp())}}}
fn display_path(path:&Path)->String{
    let text=path.to_string_lossy();
    #[cfg(windows)] {
        if let Some(share)=text.strip_prefix(r"\\?\UNC\"){return format!(r"\\{share}")}
        if let Some(disk)=text.strip_prefix(r"\\?\"){
            if disk.as_bytes().get(1)==Some(&b':'){return disk.to_owned()}
        }
    }
    text.into_owned()
}
#[derive(Serialize)]
pub struct BackupInfo{time:u64,size:u64}
#[derive(Serialize)]
pub struct Status {pub directory:String,pub backup_directory:String,pub automatic:bool,pub last_backup:Option<BackupInfo>}
#[derive(Serialize)]
pub struct RestorePreview {pub ticket:String,pub name:String,pub notes:i64,pub trash:i64,pub folders:i64,pub revisions:i64}
#[derive(Serialize)]pub struct PurgePreview{pub ticket:String,pub notes:usize,pub revisions:i64}
struct PendingPurge{ticket:String,notes:Vec<(i64,String)>}
struct PendingRestore {ticket:String,path:PathBuf}
impl Drop for PendingRestore{fn drop(&mut self){let _=fs::remove_file(&self.path);}}
pub struct Library {purge:Option<PendingPurge>,pub export:Option<crate::export::Export>,pub store:Store,pub directory:PathBuf,_lock:File,settings:Connection,prefs:Preferences,pending:Option<PendingRestore>}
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
        let library=Self{purge:None,export:None,store,directory,_lock:guard,settings,prefs,pending:None};library.save_preferences(&library.prefs)?;Ok(library)
    }
    fn save_preferences(&self,prefs:&Preferences)->Result<()>{
        self.settings.execute("INSERT INTO preferences(id,json) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET json=excluded.json",[serde_json::to_string(prefs).map_err(error)?]).map_err(error)?;Ok(())
    }
    pub fn backup_directory(&self)->PathBuf{self.prefs.backup_directory.clone().unwrap_or_else(||self.directory.join("backups"))}
    fn automatic_files(&self,directory:&Path,prefix:&str)->Result<Vec<(u128,PathBuf)>>{
        let mut owned=Vec::new();
        for entry in fs::read_dir(&directory).map_err(error)?{
            let entry=entry.map_err(error)?;if !entry.file_type().map_err(error)?.is_file(){continue}
            let name=entry.file_name();let name=name.to_string_lossy();
            if let Some(time)=name.strip_prefix(prefix).and_then(|n|n.strip_suffix(".zip").or_else(||n.strip_suffix(".sqlite"))).and_then(|n|n.parse::<u128>().ok()){owned.push((time,entry.path()));}
        }
        owned.sort_by_key(|x|x.0);
        Ok(owned)
    }
    pub fn status(&self)->Status{
        let dir=self.backup_directory();
        let latest=self.automatic_files(&dir,&format!("auto-{}-",self.prefs.backup_id))
            .ok().and_then(|mut files|files.pop()).and_then(|(_,path)|{
                let file=path.metadata().ok()?;
                Some(BackupInfo{time:file.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_secs(),size:file.len()})
            });
        Status{directory:display_path(&self.directory),backup_directory:display_path(&dir),automatic:self.prefs.automatic,last_backup:latest}
    }
    pub fn open_backups(&self)->Result<()>{
        let dir=self.backup_directory();
        fs::create_dir_all(&dir).map_err(error)?;
        let dir=dir.canonicalize().map_err(error)?;
        if !dir.is_dir(){return Err("Папка резервных копий недоступна.".into())}
        #[cfg(target_os="windows")]{
            use windows::{core::{w,HSTRING},Win32::UI::{Shell::ShellExecuteW,WindowsAndMessaging::SW_SHOWNORMAL}};
            let result=unsafe{ShellExecuteW(None,w!("explore"),&HSTRING::from(display_path(&dir)),None,None,SW_SHOWNORMAL)};
            if (result.0 as isize)<=32{return Err("Не удалось открыть папку в Проводнике.".into())}
        }
        #[cfg(target_os="linux")]{
            let uri=url::Url::from_directory_path(dir).map_err(|_|"Не удалось определить путь к папке.")?;
            gio::AppInfo::launch_default_for_uri(uri.as_str(),None::<&gio::AppLaunchContext>)
                .map_err(|e|format!("Не удалось открыть папку. Проверьте файловый менеджер по умолчанию. {e}"))?;
        }
        Ok(())
    }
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
        Ok(path)
    }
    pub fn automatic_backup(&mut self)->Result<Option<String>>{
        if !self.prefs.automatic{return Ok(None)}
        let count:i64=self.store.db.query_row("SELECT count(*) FROM notes",[],|r|r.get(0)).map_err(error)?;
        if count==0{return Ok(None)}
        let directory=self.backup_directory();fs::create_dir_all(&directory).map_err(error)?;
        let prefix=format!("auto-{}-",self.prefs.backup_id);let owned=self.automatic_files(&directory,&prefix)?;
        let now=SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
        if let Some((time,_))=owned.last(){if *time<=now&&now-time<Duration::from_secs(86400).as_nanos(){return Ok(None)}}
        let path=directory.join(format!("{prefix}{}.zip",stamp()));
        crate::portable_backup::save(&self.store,&path).map_err(error)?;
        // The new snapshot must succeed before removing any older owned copies.
        for (_,old) in owned.iter().take(owned.len().saturating_sub(6)){fs::remove_file(old).map_err(error)?;}
        Ok(Some(path.to_string_lossy().into()))
    }
    pub fn prepare_restore(&mut self,path:&Path)->Result<RestorePreview>{
        self.pending=None;
        if fs::metadata(path).map_err(error)?.len()>8*1024*1024*1024{return Err("Копия превышает поддерживаемый размер 8 ГиБ.".into())}
        let ticket=stamp();let pending=PendingRestore{ticket:ticket.clone(),path:self.directory.join(format!(".restore-{ticket}.sqlite"))};
        if path.extension().is_some_and(|x|x.eq_ignore_ascii_case("zip")){
            crate::portable_backup::restore(path,&pending.path).map_err(error)?;
        }else{
        let source=Connection::open_with_flags(path,OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(error)?;
        source.busy_timeout(Duration::from_secs(5)).map_err(error)?;
        source.backup("main",&pending.path,None).map_err(error)?;drop(source);
        }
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
    if !matches!(version,3|4){return Err("Нужна резервная копия Notentica со схемой v3 или v4. Откройте более старую копию в совместимой версии приложения и создайте новую.".into())}
    let mut statement=db.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").map_err(error)?;
    for row in statement.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,Option<String>>(2)?))).map_err(error)?{
        let (kind,name,sql)=row.map_err(error)?;
        if !((kind=="table"&&["imports","folders","notes","revisions"].contains(&name.as_str()))||(kind=="index"&&(name=="notes_folder"||name=="revisions_note")))||sql.unwrap_or_default().to_uppercase().contains("VIRTUAL TABLE"){return Err("Файл содержит неподдерживаемую структуру базы.".into())}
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
    crate::history::validate(db)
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
#[derive(Serialize,Deserialize,Clone,Copy)]
pub struct Retention{pub history:u32,pub trash:u32,pub interval:u32,#[serde(default)]pub(crate) last:u64}
impl Default for Retention{fn default()->Self{Self{history:0,trash:0,interval:1,last:0}}}
impl Retention {
    fn validate(&self)->Result<()> {
        if self.interval==0||[self.interval,self.history,self.trash].iter().any(|d|*d>3650){return Err("Проверьте срок хранения".into())}
        Ok(())
    }
}
#[derive(Serialize,Deserialize,PartialEq)]
pub struct CleanupPreview {
    at:u64, notes:u64, versions:u64,
}

fn retention_time()->u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs()
}
fn cutoff(now:u64,days:u32)->i64 {
    if days==0 {0} else {(now.saturating_sub(u64::from(days)*86400)*1_000_000_000) as i64}
}
impl Library {
    pub fn storage_usage(&self)->Result<serde_json::Value>{
        let mut totals=[0i64;2];
        let mut q=self.store.db.prepare("SELECT deleted, SUM(length(CAST(title AS BLOB))+length(CAST(html AS BLOB))+length(CAST(original_html AS BLOB))+length(CAST(plain_text AS BLOB))) FROM notes GROUP BY deleted").map_err(error)?;
        let mut rows=q.query([]).map_err(error)?;
        while let Some(row)=rows.next().map_err(error)? {
            totals[usize::from(row.get::<_,bool>(0).map_err(error)?)]=row.get(1).map_err(error)?;
        }
        let history:i64=self.store.db.query_row("SELECT COALESCE(SUM(length(CAST(title AS BLOB))+length(CAST(html AS BLOB))),0) FROM revisions",[],|r|r.get(0)).map_err(error)?;
        Ok(serde_json::json!({"active":totals[0],"trash":totals[1],"history":history}))
    }
    fn count_cleanup(&self,at:u64,h:i64,t:i64)->Result<CleanupPreview>{
        let notes=if t==0{0}else{self.store.db.query_row("SELECT COUNT(*) FROM notes WHERE deleted=1 AND CAST(modified_at AS INTEGER)<?",[t],|r|r.get(0)).map_err(error)?};
        let versions=self.store.db.query_row("SELECT COUNT(*) FROM revisions WHERE CAST(saved_at AS INTEGER)<? OR note_id IN (SELECT id FROM notes WHERE deleted=1 AND CAST(modified_at AS INTEGER)<?)",[h,t],|r|r.get(0)).map_err(error)?;
        Ok(CleanupPreview{at,notes,versions})
    }
    pub fn change_retention(&mut self,mut policy:Retention,previous:Retention,preview:Option<CleanupPreview>)->Result<Option<CleanupPreview>>{
        let old=self.retention();
        let stale="Настройки или данные изменились. Откройте настройки заново.";
        if (previous.history,previous.trash,previous.interval)!=(old.history,old.trash,old.interval){return Err(stale.into())}
        policy.validate()?;
        let shorter=|a,b| b>0 && (a==0 || b<a);
        let history=shorter(old.history,policy.history);
        let trash=shorter(old.trash,policy.trash);
        policy.last=old.last;
        if history||trash {
            let now=retention_time();
            let at=preview.as_ref().map_or(now,|p|p.at);
            if at>now || now-at>600{return Err(stale.into())}
            let h=if history{cutoff(at,policy.history)}else{0};
            let t=if trash{cutoff(at,policy.trash)}else{0};
            let plan=self.count_cleanup(at,h,t)?;
            let Some(expected)=preview else{return Ok(Some(plan))};
            if expected!=plan{return Err(stale.into())}
            if plan.notes+plan.versions>0{self.delete_expired(h,t)?;}
            if (history||policy.history==0)&&(trash||policy.trash==0){policy.last=at;}
        } else if preview.is_some(){return Err(stale.into())}
        self.set_retention(policy)?;
        Ok(None)
    }
    fn delete_expired(&mut self,h:i64,t:i64)->Result<()>{
            self.snapshot("before-cleanup")?;
            let tx=self.store.db.transaction().map_err(error)?;
            tx.execute("DELETE FROM revisions WHERE CAST(saved_at AS INTEGER)<? OR note_id IN (SELECT id FROM notes WHERE deleted=1 AND CAST(modified_at AS INTEGER)<?)",[h,t]).map_err(error)?;
            tx.execute("DELETE FROM notes WHERE deleted=1 AND CAST(modified_at AS INTEGER)<?",[t]).map_err(error)?;
            tx.commit().map_err(error)?;
        Ok(())
    }
    pub fn retention(&self)->Retention{self.prefs.retention}
    pub fn set_retention(&mut self,policy:Retention)->Result<()>{
        policy.validate()?;
        let mut prefs=self.prefs.clone();prefs.retention=policy;self.save_preferences(&prefs)?;self.prefs=prefs;Ok(())
    }
    pub fn cleanup(&mut self,all_history:bool)->Result<bool>{
        let now=retention_time();
        let p=self.retention();
        if !all_history&&((p.history==0&&p.trash==0)||now<p.last.saturating_add(u64::from(p.interval)*86400)){return Ok(false)}
        let h=if all_history{i64::MAX}else{cutoff(now,p.history)};
        let t=if all_history{0}else{cutoff(now,p.trash)};
        let due:bool=self.store.db.query_row("SELECT EXISTS(SELECT 1 FROM revisions WHERE CAST(saved_at AS INTEGER)<?) OR EXISTS(SELECT 1 FROM notes WHERE deleted=1 AND CAST(modified_at AS INTEGER)<?)",[h,t],|r|r.get(0)).map_err(error)?;
        if due{self.delete_expired(h,t)?;}
        if !all_history{let mut prefs=self.prefs.clone();prefs.retention.last=now;self.save_preferences(&prefs)?;self.prefs=prefs;}
        Ok(due)
    }
}

#[test]
fn scheduled_cleanup_protects_active_notes(){
    let root=tempfile::tempdir().unwrap();
    let mut l=Library::open(root.path()).unwrap();
    let a=l.store.create().unwrap();
    let b=l.store.create().unwrap();
    l.store.db.execute("UPDATE notes SET deleted=1,modified_at='1' WHERE id=?",[a]).unwrap();
    l.store.db.execute("INSERT INTO revisions(note_id,title,html,native,saved_at) VALUES(?,'test','old',1,'1')",[b]).unwrap();
    assert!(!l.cleanup(false).unwrap());
    l.set_retention(Retention{history:0,trash:1,..Default::default()}).unwrap();
    assert!(l.cleanup(false).unwrap());
    assert!(l.store.note(a).is_err());
    assert!(l.store.note(b).is_ok());
    assert!(!l.cleanup(false).unwrap());
    assert!(l.cleanup(true).unwrap());
    assert!(!l.cleanup(true).unwrap());
}
#[test]
fn crash_reopen(){
    if let Some(dir)=std::env::var_os("NT_CRASH_FIXTURE"){
        let mut store=Store::open(&PathBuf::from(dir).join("test.sqlite")).unwrap();
        let id=store.create().unwrap();
        let note=store.note(id).unwrap();
        store.save(id,"test","saved","saved",&note.version).unwrap();
        store.db.execute_batch("BEGIN IMMEDIATE; UPDATE notes SET html='partial';").unwrap();
        std::process::exit(19);
    }
    let root=tempfile::tempdir().unwrap();
    let status=std::process::Command::new(std::env::current_exe().unwrap()).arg("crash_reopen")
        .env("NT_CRASH_FIXTURE",root.path()).status().unwrap();
    assert_eq!(status.code(),Some(19));
    let store=Store::open(&root.path().join("test.sqlite")).unwrap();
    assert_eq!(store.note(store.list().unwrap()[0].id).unwrap().html,"saved");
    assert_eq!(store.db.query_row::<String,_,_>("PRAGMA integrity_check",[],|row|row.get(0)).unwrap(),"ok");
}
