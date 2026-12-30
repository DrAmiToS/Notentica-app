//! A consistent, active-notes-only HTML export. HTML is sanitized in the renderer;
//! every document also carries a restrictive CSP independent of its contents.
use crate::{library::stamp,store::Store};
use rusqlite::{Connection,OpenFlags};
use serde::Serialize;
use serde_json::{json,Value};
use std::{fs::{self,File},io::Write,path::{Path,PathBuf}};
use zip::{write::SimpleFileOptions,ZipWriter};
type Result<T>=std::result::Result<T,String>;
fn error(e:impl std::fmt::Display)->String{format!("Ошибка HTML-экспорта: {e}")}
fn escape(s:&str)->String{s.replace('&',"&amp;").replace('<',"&lt;").replace('>',"&gt;").replace('"',"&quot;").replace('\'',"&#39;")}
#[derive(Serialize)]pub struct Info{pub ticket:String,pub total:usize}
#[derive(Serialize)]pub struct Item{pub id:i64,pub title:String,pub folder:String,pub html:String}
pub struct Export{pub ticket:String,source:Option<Connection>,snapshot:PathBuf,writer:Option<ZipWriter<File>>,temporary:PathBuf,target:PathBuf,ids:Vec<i64>,position:usize,metadata:Vec<Value>,index:Vec<(i64,String,String)>}
impl Drop for Export{fn drop(&mut self){drop(self.writer.take());drop(self.source.take());let _=fs::remove_file(&self.snapshot);let _=fs::remove_file(&self.temporary);}}
impl Export{
 pub fn new(store:&Store,directory:&Path,target:&Path)->Result<Self>{
  if target.exists(){return Err("Файл уже существует. Выберите новое имя архива.".into())}
  let ticket=stamp();let snapshot=directory.join(format!(".html-export-{ticket}.sqlite"));let temporary=target.with_file_name(format!(".notentica-export-{ticket}.partial"));
  let mut result=Self{ticket,source:None,snapshot,writer:None,temporary,target:target.to_owned(),ids:Vec::new(),position:0,metadata:Vec::new(),index:Vec::new()};
  store.backup(&result.snapshot)?;
  let source=Connection::open_with_flags(&result.snapshot,OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(error)?;
  result.ids=source.prepare("SELECT id FROM notes WHERE deleted=0 ORDER BY folder_id,sort_order DESC,id").map_err(error)?.query_map([],|r|r.get(0)).map_err(error)?.collect::<std::result::Result<_,_>>().map_err(error)?;
  result.source=Some(source);result.writer=Some(ZipWriter::new(File::create(&result.temporary).map_err(error)?));Ok(result)
 }
 pub fn info(&self)->Info{Info{ticket:self.ticket.clone(),total:self.ids.len()}}
 pub fn next(&self)->Result<Option<Item>>{
  let Some(id)=self.ids.get(self.position) else{return Ok(None)};
  self.source.as_ref().unwrap().query_row("SELECT n.id,n.title,f.name,n.html FROM notes n JOIN folders f ON n.folder_id=f.id WHERE n.id=?1",[id],|r|Ok(Item{id:r.get(0)?,title:r.get(1)?,folder:r.get(2)?,html:r.get(3)?})).map(Some).map_err(error)
 }
 pub fn append(&mut self,id:i64,html:&str)->Result<()>{
  let item=self.next()?.ok_or("Все заметки уже экспортированы.")?;
  if item.id!=id{return Err("Порядок экспорта изменился. Начните экспорт заново.".into())}
  if html.len()>64*1024*1024{return Err("Заметка слишком велика для HTML-экспорта.".into())}
  let (folder_id,order):(i64,i64)=self.source.as_ref().unwrap().query_row("SELECT folder_id,sort_order FROM notes WHERE id=?1",[id],|r|Ok((r.get(0)?,r.get(1)?))).map_err(error)?;
  let path=format!("notes/{id}.json");
  let mut row=json!({"id":id,"folder_id":folder_id,"order":order,"name":item.title,"json":path});
  self.metadata.push(row.clone());
  row["note"]=Value::String(item.html);
  self.write(&path,&serde_json::to_vec(&row).map_err(error)?)?;
  let body=format!("<nav><a href=\"../index.html\">К списку заметок</a></nav><h1>{}</h1><p class=\"folder\">{}</p><article>{html}</article>",escape(&item.title),escape(&item.folder));
  self.write(&format!("notes/{id}.html"),document(&item.title,&body).as_bytes())?;
  self.index.push((id,item.title,item.folder));self.position+=1;Ok(())
 }
 fn write(&mut self,name:&str,bytes:&[u8])->Result<()>{
  let writer=self.writer.as_mut().ok_or("Экспорт уже завершён.")?;
  writer.start_file(name,SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated)).map_err(error)?;writer.write_all(bytes).map_err(error)
 }
 pub fn finish(mut self)->Result<String>{
  if self.position!=self.ids.len(){return Err("Экспорт ещё не завершён.".into())}
  let folders={
   let mut stmt=self.source.as_ref().unwrap().prepare("SELECT id,name,sort_order FROM folders ORDER BY id").map_err(error)?;
   let rows=stmt.query_map([],|r|Ok(json!({"id":r.get::<_,i64>(0)?,"name":r.get::<_,String>(1)?,"order":r.get::<_,i64>(2)?}))).map_err(error)?;
   rows.collect::<rusqlite::Result<Vec<_>>>().map_err(error)?
  };
  let manifest=json!({"format":"notentica-export","version":1,"scope":"active-notes-in-active-folders","folders":folders,"notes":self.metadata});
  self.write("manifest.json",&serde_json::to_vec(&manifest).map_err(error)?)?;
  let mut body=String::from("<h1>Заметки Notentica</h1><p>Локальные изображения встроены в HTML. Интернет-ресурсы не загружались.</p><ul>");
  for(id,title,folder)in &self.index{body.push_str(&format!("<li><a href=\"notes/{id}.html\">{}</a> <span class=\"folder\">{}</span></li>",escape(title),escape(folder)));}body.push_str("</ul>");
  self.write("index.html",document("Заметки Notentica",&body).as_bytes())?;
  self.write("README.txt","Распакуйте архив целиком и откройте index.html в браузере. Внутри — актуальные заметки без корзины и истории. Изображения, ранее сохранённые локально, встроены в HTML и работают без интернета. Внешние картинки заменены пояснениями. Для импорта выберите ZIP целиком. JSON содержит рабочую разметку и ссылки на внешние ресурсы. Для переноса истории используйте копию SQLite.\n".as_bytes())?;
  self.writer.take().unwrap().finish().map_err(error)?.sync_all().map_err(error)?;
  if self.target.exists(){return Err("Файл назначения уже существует; экспорт не перезаписывает его.".into())}
  fs::rename(&self.temporary,&self.target).map_err(error)?;
  Ok(self.target.to_string_lossy().into())
 }
}
pub fn save_draft(path:&Path,title:&str,html:&str)->Result<()> {
    if !path.extension().is_some_and(|ext|ext.eq_ignore_ascii_case("html")){
        return Err("Выберите файл с расширением .html".into());
    }
    let body=format!("<h1>{}</h1><article>{html}</article>",escape(title));
    let mut tmp=tempfile::NamedTempFile::new_in(path.parent().ok_or("Нет папки")?).map_err(error)?;
    tmp.write_all(document(title,&body).as_bytes()).map_err(error)?;
    tmp.as_file().sync_all().map_err(error)?;
    tmp.persist_noclobber(path).map_err(error)?;
    Ok(())
}
#[test]
fn draft_html(){
    let dir=tempfile::tempdir().unwrap();
    let path=dir.path().join("draft.html");
    save_draft(&path,"<Заголовок>","<p>Черновик</p>").unwrap();
    assert!(save_draft(&path,"Другой","").is_err());
    let saved=fs::read_to_string(path).unwrap();
    assert!(saved.contains("&lt;Заголовок&gt;")&&saved.contains("<p>Черновик</p>")&&saved.contains("default-src 'none'"));
}
fn document(title:&str,body:&str)->String{format!(r#"<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>{}</title><style>:root{{--notentica-text-color:#222;--notentica-border-color:#ccc}}body{{font:16px/1.6 system-ui,sans-serif;max-width:1100px;margin:2em auto;padding:0 20px;color:#222;background:#fff}}img{{max-width:100%;height:auto}}pre{{white-space:pre-wrap;overflow-wrap:anywhere;padding:12px 16px;background:#f1f3f5;border-radius:6px}}table{{border-collapse:collapse;max-width:100%}}td,th{{border:1px solid #ccc;padding:6px}}.folder{{color:#666;font-size:.9em}}.external-resource{{padding:8px;border:1px dashed #aaa}}</style></head><body>{body}</body></html>"#,escape(title))}

#[cfg(test)]mod tests{
 use super::*;use std::io::Read;
 #[test]fn snapshot_active_only_and_safe_titles(){
  let root=std::env::temp_dir().join(format!("notentica-export-{}",stamp()));fs::create_dir_all(&root).unwrap();let mut store=Store::open(&root.join("notes.sqlite")).unwrap();let id=store.create().unwrap();let note=store.note(id).unwrap();store.save(id,"<title>","<p>original</p>","original",&note.version).unwrap();let deleted=store.create().unwrap();let n=store.note(deleted).unwrap();store.set_deleted(deleted,true,&n.version).unwrap();
  let target=root.join("export.zip");let mut export=Export::new(&store,&root,&target).unwrap();assert_eq!(export.info().total,1);let n=store.note(id).unwrap();store.save(id,"changed","changed","changed",&n.version).unwrap();assert_eq!(export.next().unwrap().unwrap().title,"<title>");assert!(export.append(id+100,"bad").is_err());export.append(id,"<p>sanitized</p>").unwrap();export.finish().unwrap();
  let mut zip=zip::ZipArchive::new(File::open(&target).unwrap()).unwrap();assert_eq!(zip.len(),5);let mut html=String::new();zip.by_name(&format!("notes/{id}.html")).unwrap().read_to_string(&mut html).unwrap();assert!(html.contains("&lt;title&gt;"));assert!(html.contains("default-src 'none'"));assert!(Export::new(&store,&root,&target).is_err());drop(zip);
  let mut restored=Store::open(&root.join("import.sqlite")).unwrap();
  restored.import_path(&target).unwrap();
  let active=restored.list().unwrap();assert_eq!(active.len(),1);
  assert_eq!(restored.note(active[0].id).unwrap().html,"<p>original</p>");
  drop(restored);drop(store);fs::remove_dir_all(root).unwrap();
 }
 #[test]fn cancelled_export_leaves_no_archive(){let root=std::env::temp_dir().join(format!("notentica-export-{}",stamp()));fs::create_dir_all(&root).unwrap();let store=Store::open(&root.join("notes.sqlite")).unwrap();let target=root.join("export.zip");drop(Export::new(&store,&root,&target).unwrap());assert!(!target.exists());assert!(!fs::read_dir(&root).unwrap().any(|e|e.unwrap().file_name().to_string_lossy().contains("partial")));drop(store);fs::remove_dir_all(root).unwrap();}
}
