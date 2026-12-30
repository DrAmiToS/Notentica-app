#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod appearance;
mod links;
mod images;
mod store;
mod history;
mod library;
mod portable_backup;
mod export;
mod jobs;
mod portable;
mod updates;
mod window_session;
use std::{path::PathBuf,sync::Mutex};
use tauri::{Manager,State};
use tauri_plugin_dialog::DialogExt;
struct AppState{updates:std::sync::Arc<updates::Updates>,portable_root:Option<PathBuf>,jobs:jobs::Jobs,library:Mutex<library::Library>,smoke:Option<PathBuf>}
fn zoom_factor(percent:f64)->Result<f64,String>{if percent.is_finite()&&(75.0..=200.0).contains(&percent){Ok(percent/100.0)}else{Err("Масштаб должен быть от 75 до 200%.".into())}}
#[tauri::command] fn window_zoom(window:tauri::WebviewWindow,percent:f64)->Result<(),String>{window.set_zoom(zoom_factor(percent)?).map_err(|e|e.to_string())}
#[tauri::command] fn window_ready(window:tauri::WebviewWindow,dark:bool,zoom:Option<f64>){let _=window.set_zoom(zoom_factor(zoom.unwrap_or(100.0)).unwrap_or(1.0));let state=window.state::<window_session::WindowSession>();state.appearance(&window,dark);state.show(&window);}
#[tauri::command] fn app_info(app:tauri::AppHandle)->serde_json::Value{serde_json::json!({"name":"Notentica","version":app.package_info().version.to_string()})}
#[tauri::command] fn open_project_page(page:Option<String>)->Result<(),String>{
    let url=match page.as_deref(){None|Some("repository")=>"https://github.com/DrAmiToS/Notentica-app",Some("issues")=>"https://github.com/DrAmiToS/Notentica-app/issues/new/choose",_=>return Err("Неизвестная страница проекта.".into())};
    links::open(url)
}
#[tauri::command] fn open_external_link(url:String)->Result<(),String>{links::open(&url)}

#[tauri::command] fn window_appearance(window:tauri::WebviewWindow,dark:bool){window.state::<window_session::WindowSession>().appearance(&window,dark);}
async fn access<T:Send+'static>(app:tauri::AppHandle,op:impl FnOnce(&mut library::Library)->Result<T,String>+Send+'static)->Result<T,String>{
    tauri::async_runtime::spawn_blocking(move||{let state=app.state::<AppState>();let mut library=state.library.lock().map_err(|_|"Хранилище занято.")?;op(&mut library)}).await.map_err(|_|"Операция с данными не завершена.".to_string())?
}
#[tauri::command] async fn system_appearance()->Result<appearance::Appearance,String>{tauri::async_runtime::spawn_blocking(appearance::read).await.map_err(|_|"Не удалось прочитать оформление системы.".into())}
#[tauri::command] async fn storage_location(app:tauri::AppHandle,session:Option<bool>)->Result<String,String>{
    let portable=app.state::<AppState>().portable_root.clone();
    access(app,move|l|{
        if session==Some(true){if let Some(root)=portable{if let Ok(relative)=l.directory.strip_prefix(root){return Ok(format!("portable:{}",relative.to_string_lossy()));}}}
        Ok(l.directory.to_string_lossy().into())
    }).await
}
#[tauri::command] async fn pin_note(id:i64,pinned:bool,expected:String,app:tauri::AppHandle)->Result<String,String>{access(app,move|l|l.store.pin_note(id,pinned,&expected)).await}
#[tauri::command] async fn pin_folder(id:i64,pinned:bool,app:tauri::AppHandle)->Result<(),String>{access(app,move|l|l.store.pin_folder(id,pinned)).await}
#[tauri::command] async fn rename_note(id:i64,title:String,expected:String,app:tauri::AppHandle)->Result<String,String>{access(app,move|l|l.store.rename_note(id,&title,&expected)).await}
#[tauri::command] async fn list_notes(app:tauri::AppHandle)->Result<Vec<store::Summary>,String>{access(app,move|l|l.store.list()).await}
#[tauri::command] async fn search_notes(folder:Option<i64>,trash:bool,term:String,offset:usize,app:tauri::AppHandle)->Result<Vec<store::Summary>,String>{access(app,move|l|l.store.search(folder,trash,&term,offset)).await}
#[tauri::command] async fn load_note(id:i64,app:tauri::AppHandle)->Result<store::Note,String>{access(app,move|l|l.store.note(id)).await}
#[tauri::command] async fn save_note(id:i64,title:String,html:String,plain:String,expected:String,history_group:Option<String>,app:tauri::AppHandle)->Result<String,String>{access(app,move|l|l.store.save_grouped(id,&title,&html,&plain,&expected,history_group.as_deref())).await.map_err(|e|if e==store::SAVE_CONFLICT{"note_conflict".into()}else{e})}
#[tauri::command]
async fn download_draft(title:String,html:String,app:tauri::AppHandle)->Result<bool,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let Some(file)=app.dialog().file().add_filter("HTML",&["html"]).set_file_name("Notentica-draft.html").blocking_save_file() else{return Ok(false)};
        let path=file.into_path().map_err(|_|"Некорректный путь.")?;
        export::save_draft(&path,&title,&html)?;
        Ok(true)
    }).await.map_err(|_|"Не удалось сохранить черновик.")?
}
#[tauri::command] async fn new_note(folder_id:Option<i64>,app:tauri::AppHandle)->Result<i64,String>{access(app,move|l|l.store.create_in_folder(folder_id)).await}
#[tauri::command] async fn list_folders(app:tauri::AppHandle)->Result<Vec<store::Folder>,String>{access(app,move|l|l.store.folders()).await}
#[tauri::command] async fn create_folder(name:String,app:tauri::AppHandle)->Result<i64,String>{access(app,move|l|l.store.create_folder(&name)).await}
#[tauri::command] async fn rename_folder(id:i64,name:String,app:tauri::AppHandle)->Result<(),String>{access(app,move|l|l.store.rename_folder(id,&name)).await}
#[tauri::command] async fn delete_empty_folder(id:i64,app:tauri::AppHandle)->Result<(),String>{access(app,move|l|l.store.delete_empty_folder(id)).await}
#[tauri::command] async fn move_note(id:i64,folder_id:i64,expected:String,app:tauri::AppHandle)->Result<String,String>{access(app,move|l|l.store.move_note(id,folder_id,&expected)).await}
#[tauri::command] async fn set_deleted(id:i64,deleted:bool,expected:String,app:tauri::AppHandle)->Result<String,String>{access(app,move|l|l.store.set_deleted(id,deleted,&expected)).await}
#[tauri::command] async fn list_revisions(id:i64,app:tauri::AppHandle)->Result<Vec<store::Revision>,String>{access(app,move|l|l.store.revisions(id)).await}
#[tauri::command] async fn load_revision(id:i64,revision:Option<i64>,app:tauri::AppHandle)->Result<store::RevisionContent,String>{access(app,move|l|l.store.revision(id,revision)).await}
#[tauri::command] async fn restore_revision(id:i64,revision:Option<i64>,expected:String,app:tauri::AppHandle)->Result<String,String>{access(app,move|l|l.store.restore_revision(id,revision,&expected)).await}
#[tauri::command] async fn unindexed_notes(app:tauri::AppHandle)->Result<Vec<store::IndexItem>,String>{access(app,move|l|l.store.unindexed()).await}
#[tauri::command] async fn index_text(id:i64,plain:String,expected:String,app:tauri::AppHandle)->Result<(),String>{access(app,move|l|l.store.index_text(id,&plain,&expected)).await}
#[tauri::command] async fn start_import(app:tauri::AppHandle)->Result<Option<String>,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let Some(file)=app.dialog().file().add_filter("Выгрузка Notentica",&["zip"]).blocking_pick_file() else{return Ok(None)};
        let path=file.into_path().map_err(|_|"Некорректный путь.")?;let control=app.state::<AppState>().jobs.start()?;let id=control.id();
        tauri::async_runtime::spawn_blocking(move||{
            let result=std::panic::catch_unwind(std::panic::AssertUnwindSafe(||{let state=app.state::<AppState>();let mut library=state.library.lock().map_err(|_|"Хранилище занято.")?;library.store.import_progress(&path,|stage,n,total|control.progress(stage,n,total))})).unwrap_or_else(|_|Err("Не удалось завершить импорт. Перезапустите приложение.".into()));
            control.finish(result);
        });Ok(Some(id))
    }).await.map_err(|_|"Не удалось начать импорт.".to_string())?
}
#[tauri::command] fn import_status(id:String,state:State<AppState>)->Result<jobs::Report,String>{state.jobs.status(&id)}
#[tauri::command] fn cancel_import(id:String,state:State<AppState>)->Result<(),String>{state.jobs.cancel(&id)}
#[tauri::command] async fn backup(app:tauri::AppHandle)->Result<bool,String>{
    tauri::async_runtime::spawn_blocking(move||{let Some(file)=app.dialog().file().set_file_name("Notentica-backup.zip").blocking_save_file() else{return Ok(false);};let path=file.into_path().map_err(|_|"Некорректный путь.")?;portable_backup::save(&app.state::<AppState>().library.lock().map_err(|_|"Хранилище занято.")?.store,&path).map_err(|e|e.to_string())?;Ok(true)}).await.map_err(|_|"Не удалось создать копию.")?
}
#[tauri::command] async fn load_external_image(url:String)->Result<images::LoadedImage,String>{tauri::async_runtime::spawn_blocking(move||images::fetch_image(&url)).await.map_err(|_|"Загрузка не выполнена.")?}
#[tauri::command] async fn start_html_export(app:tauri::AppHandle)->Result<Option<export::Info>,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let Some(file)=app.dialog().file().set_file_name("Notentica-notes.zip").add_filter("HTML-архив",&["zip"]).blocking_save_file() else{return Ok(None)};
        let path=file.into_path().map_err(|_|"Некорректный путь.")?;let state=app.state::<AppState>();let mut library=state.library.lock().map_err(|_|"Хранилище занято.")?;
        library.export=None;let export=export::Export::new(&library.store,&library.directory,&path)?;let info=export.info();library.export=Some(export);Ok(Some(info))
    }).await.map_err(|_|"Не удалось начать экспорт.".to_string())?
}
#[tauri::command] async fn next_html_export(ticket:String,app:tauri::AppHandle)->Result<Option<export::Item>,String>{access(app,move|l|l.export.as_ref().filter(|e|e.ticket==ticket).ok_or("Экспорт не найден.")?.next()).await}
#[tauri::command] async fn append_html_export(ticket:String,id:i64,html:String,app:tauri::AppHandle)->Result<(),String>{access(app,move|l|l.export.as_mut().filter(|e|e.ticket==ticket).ok_or("Экспорт не найден.")?.append(id,&html)).await}
#[tauri::command] async fn finish_html_export(ticket:String,app:tauri::AppHandle)->Result<String,String>{access(app,move|l|{if l.export.as_ref().map(|e|e.ticket.as_str())!=Some(ticket.as_str()){return Err("Экспорт не найден.".into())}l.export.take().unwrap().finish()}).await}
#[tauri::command] async fn cancel_html_export(ticket:String,app:tauri::AppHandle)->Result<(),String>{access(app,move|l|{if l.export.as_ref().map(|e|e.ticket.as_str())==Some(ticket.as_str()){l.export=None;}Ok(())}).await}
#[tauri::command] async fn prepare_purge(id:Option<i64>,app:tauri::AppHandle)->Result<library::PurgePreview,String>{access(app,move|l|l.prepare_purge(id)).await}
#[tauri::command] async fn confirm_purge(ticket:String,app:tauri::AppHandle)->Result<String,String>{access(app,move|l|l.purge(&ticket)).await}
#[tauri::command] async fn cancel_purge(app:tauri::AppHandle)->Result<(),String>{access(app,|l|{l.cancel_purge();Ok(())}).await}
#[tauri::command] async fn retention_get(app:tauri::AppHandle)->Result<library::Retention,String>{access(app,|l|Ok(l.retention())).await}
#[tauri::command] async fn storage_usage(app:tauri::AppHandle)->Result<serde_json::Value,String>{access(app,|l|l.storage_usage()).await}
#[tauri::command] async fn retention_change(policy:library::Retention,previous:library::Retention,preview:Option<library::CleanupPreview>,app:tauri::AppHandle)->Result<Option<library::CleanupPreview>,String>{
    access(app,move|l|l.change_retention(policy,previous,preview)).await
}
#[tauri::command] async fn clear_history(app:tauri::AppHandle)->Result<bool,String>{access(app,|l|l.cleanup(true)).await}
#[tauri::command] async fn cleanup_due(app:tauri::AppHandle)->Result<bool,String>{access(app,|l|l.cleanup(false)).await}
#[tauri::command] async fn library_status(app:tauri::AppHandle)->Result<library::Status,String>{access(app,|l|Ok(l.status())).await}
#[tauri::command] async fn set_automatic_backups(enabled:bool,app:tauri::AppHandle)->Result<library::Status,String>{access(app,move|l|l.set_automatic(enabled)).await}
#[tauri::command] async fn automatic_backup(app:tauri::AppHandle)->Result<Option<String>,String>{access(app,|l|l.automatic_backup()).await}
#[tauri::command] async fn open_backup_directory(app:tauri::AppHandle)->Result<(),String>{access(app,|l|l.open_backups()).await}
#[tauri::command] async fn choose_backup_directory(app:tauri::AppHandle)->Result<Option<library::Status>,String>{
    let handle=app.clone();tauri::async_runtime::spawn_blocking(move||{
        let Some(file)=handle.dialog().file().blocking_pick_folder() else{return Ok(None)};
        let path=file.into_path().map_err(|_|"Некорректный путь.")?;
        handle.state::<AppState>().library.lock().map_err(|_|"Хранилище занято.")?.set_backup_directory(&path).map(Some)
    }).await.map_err(|_|"Не удалось выбрать папку.".to_string())?
}
#[tauri::command] async fn relocate_storage(app:tauri::AppHandle)->Result<Option<library::Status>,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let Some(file)=app.dialog().file().set_title("Пустая папка для переноса хранилища").blocking_pick_folder() else{return Ok(None)};
        let path=file.into_path().map_err(|_|"Некорректный путь.")?;
        app.state::<AppState>().library.lock().map_err(|_|"Хранилище занято.")?.relocate(&path).map(Some)
    }).await.map_err(|_|"Не удалось перенести хранилище.".to_string())?
}
#[tauri::command] async fn prepare_restore(app:tauri::AppHandle)->Result<Option<library::RestorePreview>,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let Some(file)=app.dialog().file().add_filter("Резервная копия Notentica",&["zip","sqlite","db"]).blocking_pick_file() else{return Ok(None)};
        let path=file.into_path().map_err(|_|"Некорректный путь.")?;
        app.state::<AppState>().library.lock().map_err(|_|"Хранилище занято.")?.prepare_restore(&path).map(Some)
    }).await.map_err(|_|"Не удалось проверить копию.".to_string())?
}
#[tauri::command] async fn confirm_restore(ticket:String,app:tauri::AppHandle)->Result<String,String>{access(app,move|l|l.restore(&ticket)).await}
#[tauri::command] async fn cancel_restore(app:tauri::AppHandle)->Result<(),String>{access(app,|l|{l.cancel_restore();Ok(())}).await}
#[tauri::command] async fn close_window(app:tauri::AppHandle)->Result<(),String>{
    if app.state::<AppState>().jobs.running(){return Err("Дождитесь завершения или отмены импорта.".into())}
    access(app.clone(),|l|{
        let busy:i64=l.store.db.query_row("PRAGMA wal_checkpoint(TRUNCATE)",[],|r|r.get(0)).map_err(|e|format!("Не удалось завершить запись: {e}"))?;
        if busy!=0{return Err("База занята. Повторите закрытие окна.".into())}Ok(())
    }).await?;app.exit(0);Ok(())
}
#[tauri::command] async fn update_status(app:tauri::AppHandle)->Result<updates::Status,String>{let u=app.state::<AppState>().updates.clone();tauri::async_runtime::spawn_blocking(move||u.status()).await.map_err(|e|e.to_string())}
#[tauri::command] async fn update_check(force:bool,app:tauri::AppHandle)->Result<(),String>{let u=app.state::<AppState>().updates.clone();tauri::async_runtime::spawn_blocking(move||u.check(force)).await.map_err(|e|e.to_string())}
#[tauri::command] async fn update_skip(version:String,app:tauri::AppHandle)->Result<(),String>{let u=app.state::<AppState>().updates.clone();tauri::async_runtime::spawn_blocking(move||u.skip(&version)).await.map_err(|e|e.to_string())?}
#[tauri::command] async fn update_download(version:String,app:tauri::AppHandle)->Result<(),String>{let u=app.state::<AppState>().updates.clone();tauri::async_runtime::spawn_blocking(move||u.download(&version)).await.map_err(|e|e.to_string())?}
#[tauri::command] async fn update_install(version:String,app:tauri::AppHandle)->Result<(),String>{
    if app.state::<AppState>().jobs.running(){return Err("Сначала завершите импорт.".into())}
    access(app.clone(),|l|{if l.export.is_some(){return Err("Сначала завершите экспорт.".into())}l.snapshot("before-update")?;Ok(())}).await?;
    let u=app.state::<AppState>().updates.clone();let restart=tauri::async_runtime::spawn_blocking(move||u.install(&version)).await.map_err(|e|e.to_string())??;
    if restart{app.restart()}else{app.exit(0)};Ok(())
}
#[tauri::command] fn smoke_enabled(state:State<AppState>)->bool{state.smoke.is_some()}
#[tauri::command] fn smoke_report(report:serde_json::Value,state:State<AppState>,app:tauri::AppHandle)->Result<(),String>{let path=state.smoke.as_ref().ok_or("Проверка не включена.")?;std::fs::write(path,serde_json::to_vec_pretty(&report).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;app.exit(if report["passed"]==true{0}else{1});Ok(())}
fn arg(name:&str)->Option<String>{let args:Vec<_>=std::env::args().collect();args.windows(2).find(|a|a[0]==name).map(|a|a[1].clone())}
fn main(){
    if let Some(code)=updates::helper_entry(){std::process::exit(code)}
    let data=arg("--data-dir").map(PathBuf::from);
    let import=arg("--import").map(PathBuf::from);
    let smoke=arg("--smoke-output").map(PathBuf::from);
    tauri::Builder::default().plugin(tauri_plugin_dialog::init())
        .setup(move|app|{
            let portable_root=portable::data_root(&std::env::current_exe()?,data.is_some());
            let updates_disabled=data.is_some() || smoke.is_some() || cfg!(debug_assertions) || std::env::args().any(|a|a=="--no-updates");
            let root=match data.or_else(||portable_root.clone()){Some(root)=>root,None=>app.path().app_local_data_dir()?};
            let mut library=library::Library::open(&root).map_err(std::io::Error::other)?;
            if let Some(path)=import{library.store.import_path(&path).map_err(std::io::Error::other)?;}
            let portable_root=portable_root.map(|path|path.canonicalize()).transpose()?;
            let session=window_session::WindowSession::new(&root);
            let mut window=tauri::WebviewWindowBuilder::from_config(app,&app.config().app.windows[0])?.visible(false).background_color(session.background());
            app.manage(session);
            if let Some(root)=&portable_root{window=window.data_directory(root.join("webview"));}
            let updates=updates::Updates::new(&root,&app.path().app_local_data_dir()?,&std::env::current_exe()?,portable_root.is_some(),updates_disabled).map_err(std::io::Error::other)?;
            app.manage(AppState{updates,portable_root,jobs:jobs::Jobs::default(),library:Mutex::new(library),smoke});
            let window=window.build()?;app.state::<window_session::WindowSession>().restore(&window);
            // A broken frontend must not leave an invisible process indefinitely.
            let fallback=window.clone();std::thread::spawn(move||{std::thread::sleep(std::time::Duration::from_secs(3));if let Some(state)=fallback.try_state::<window_session::WindowSession>(){state.show(&fallback);}});
            Ok(())
        })
        .on_window_event(|window,event|{if let Some(web)=window.app_handle().get_webview_window("main"){
            if let Some(state)=window.app_handle().try_state::<window_session::WindowSession>(){state.event(&web,event);}
            if let tauri::WindowEvent::CloseRequested{api,..}=event{api.prevent_close();
                // A minimized WebView can suspend JavaScript, including the save-before-close handler.
                if web.is_minimized().unwrap_or(false){let _=web.unminimize();}
                let _=web.eval("window.notenticaRequestClose ? window.notenticaRequestClose() : window.__TAURI__.core.invoke('close_window')");}
        }})
        .invoke_handler(tauri::generate_handler![app_info,open_project_page,open_external_link,window_zoom,window_ready,window_appearance,update_status,update_check,update_skip,update_download,update_install,prepare_purge,confirm_purge,cancel_purge,start_html_export,next_html_export,append_html_export,finish_html_export,cancel_html_export,retention_get,storage_usage,retention_change,clear_history,cleanup_due,library_status,set_automatic_backups,automatic_backup,open_backup_directory,choose_backup_directory,relocate_storage,prepare_restore,confirm_restore,cancel_restore,system_appearance,storage_location,pin_note,pin_folder,rename_note,set_deleted,list_revisions,load_revision,restore_revision,unindexed_notes,index_text,list_notes,search_notes,load_note,save_note,download_draft,new_note,list_folders,create_folder,rename_folder,delete_empty_folder,move_note,start_import,import_status,cancel_import,backup,load_external_image,close_window,smoke_enabled,smoke_report])
        .build(tauri::generate_context!()).expect("Не удалось запустить Notentica")
        .run(|app,event|{if matches!(event,tauri::RunEvent::Exit){window_session::save(app);}});
}

#[cfg(test)]mod zoom_tests{
 #[test]fn validates_zoom(){for value in [75.0,100.0,125.0,200.0]{assert_eq!(super::zoom_factor(value).unwrap(),value/100.0);}for value in [0.0,74.9,200.1,f64::NAN,f64::INFINITY]{assert!(super::zoom_factor(value).is_err());}}
}
