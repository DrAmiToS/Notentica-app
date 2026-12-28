use serde::Serialize;
use serde_json::Value;
use std::sync::{Arc,Mutex,atomic::{AtomicBool,Ordering}};
#[derive(Clone,Serialize)]pub struct Report{pub id:String,pub stage:String,pub completed:usize,pub total:usize,pub done:bool,pub cancelled:bool,pub error:Option<String>,pub result:Option<Value>}
#[derive(Clone)]pub struct Control{report:Arc<Mutex<Report>>,cancel:Arc<AtomicBool>}
#[derive(Default)]pub struct Jobs{active:Mutex<Option<Control>>}
impl Jobs{
 pub fn start(&self)->Result<Control,String>{let mut slot=self.active.lock().map_err(|_|"Операция недоступна.")?;if slot.as_ref().is_some_and(|c|!c.report.lock().unwrap().done){return Err("Дождитесь завершения текущей операции.".into())}let control=Control{report:Arc::new(Mutex::new(Report{id:crate::library::stamp(),stage:"Подготовка".into(),completed:0,total:0,done:false,cancelled:false,error:None,result:None})),cancel:Arc::new(AtomicBool::new(false))};*slot=Some(control.clone());Ok(control)}
 pub fn status(&self,id:&str)->Result<Report,String>{let slot=self.active.lock().map_err(|_|"Операция недоступна.")?;let report=slot.as_ref().ok_or("Операция не найдена.")?.report.lock().map_err(|_|"Операция недоступна.")?;if report.id!=id{return Err("Операция не найдена.".into())}Ok(report.clone())}
 pub fn cancel(&self,id:&str)->Result<(),String>{let slot=self.active.lock().map_err(|_|"Операция недоступна.")?;let control=slot.as_ref().ok_or("Операция не найдена.")?;if control.id()!=id{return Err("Операция не найдена.".into())}control.cancel.store(true,Ordering::Relaxed);Ok(())}
 pub fn running(&self)->bool{self.active.lock().ok().and_then(|s|s.as_ref().map(|c|!c.report.lock().unwrap().done)).unwrap_or(false)}
}
impl Control{
 pub fn id(&self)->String{self.report.lock().unwrap().id.clone()}
 pub fn progress(&self,stage:&str,completed:usize,total:usize)->Result<(),String>{if self.cancel.load(Ordering::Relaxed){return Err("Импорт отменён. Изменения не сохранены.".into())}let mut r=self.report.lock().map_err(|_|"Операция недоступна.")?;r.stage=stage.into();r.completed=completed;r.total=total;Ok(())}
 pub fn finish(&self,result:Result<Value,String>){if let Ok(mut r)=self.report.lock(){r.done=true;match result{Ok(value)=>{r.result=Some(value);r.stage="Готово".into();},Err(error)=>{r.cancelled=error.starts_with("Импорт отменён.");r.error=Some(error);}}}}
}
