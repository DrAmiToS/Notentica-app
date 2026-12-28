//! Per-profile window geometry. No note data; best-effort, atomic persistence.
use serde::{Deserialize, Serialize};
use std::{io::Write, path::{Path, PathBuf}, sync::{Mutex, atomic::{AtomicBool, Ordering}}};
use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewWindow, WindowEvent};

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Screen { name: Option<String>, x: i32, y: i32, width: u32, height: u32, scale: f64 }
impl From<tauri::Monitor> for Screen {
    fn from(m: tauri::Monitor) -> Self {
        let area=m.work_area();
        Self{name:m.name().cloned(),x:area.position.x,y:area.position.y,width:area.size.width,height:area.size.height,scale:m.scale_factor()}
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Normal { x:i32, y:i32, width:u32, height:u32, scale:f64, screen:Option<Screen> }
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Saved { normal:Option<Normal>, maximized:bool, fullscreen:bool, dark:bool }

pub struct WindowSession {
    path:PathBuf, saved:Mutex<Saved>, tracking:AtomicBool, shown:AtomicBool,
}
fn valid_scale(s:f64)->bool { s.is_finite() && (0.25..=8.0).contains(&s) }
#[cfg(target_os="windows")]
fn flags(window:&WebviewWindow)->Option<(bool,bool)>{
    // WM_MOVE/WM_SIZE can arrive before Tao updates its cached window flags.
    // Read the native style so maximization cannot overwrite the normal rect.
    use windows::Win32::UI::WindowsAndMessaging::{IsIconic,IsZoomed};
    let hwnd=window.hwnd().ok()?;
    Some(unsafe{(IsIconic(hwnd).as_bool(),IsZoomed(hwnd).as_bool())})
}
#[cfg(not(target_os="windows"))]
fn flags(window:&WebviewWindow)->Option<(bool,bool)>{Some((window.is_minimized().ok()?,window.is_maximized().ok()?))}
fn valid(n:&Normal)->bool {
    (1..=100_000).contains(&n.width)&&(1..=100_000).contains(&n.height)
        && n.x.unsigned_abs()<10_000_000&&n.y.unsigned_abs()<10_000_000&&valid_scale(n.scale)
        && n.screen.as_ref().is_none_or(|s|s.width>0&&s.height>0&&s.width<=100_000&&s.height<=100_000&&valid_scale(s.scale))
}
// All positions are physical desktop coordinates, including negative monitor
// coordinates. Sizes/offsets are scaled when moving between DPI settings.
fn fit(n:&Normal,screens:&[Screen],primary:usize,frame:(u32,u32))->Normal {
    let named=n.screen.as_ref().and_then(|old|old.name.as_ref()).and_then(|name|screens.iter().position(|s|s.name.as_ref()==Some(name)));
    let containing=screens.iter().position(|s|i64::from(n.x)>=i64::from(s.x)&&i64::from(n.y)>=i64::from(s.y)
        && i64::from(n.x)<i64::from(s.x)+i64::from(s.width)&&i64::from(n.y)<i64::from(s.y)+i64::from(s.height));
    let Some(s)=screens.get(named.or(containing).unwrap_or(primary)) else{return n.clone()};
    let ratio=s.scale/n.scale;
    let max_w=s.width.saturating_sub(frame.0).max(1);let max_h=s.height.saturating_sub(frame.1).max(1);
    let min_w=(850.0*s.scale).round() as u32;let min_h=(600.0*s.scale).round() as u32;
    let width=((f64::from(n.width)*ratio).round() as u32).clamp(min_w.min(max_w),max_w);
    let height=((f64::from(n.height)*ratio).round() as u32).clamp(min_h.min(max_h),max_h);
    let (x,y)=if named.is_some(){
        let old=n.screen.as_ref().unwrap();
        (f64::from(s.x)+(f64::from(n.x)-f64::from(old.x))*ratio,f64::from(s.y)+(f64::from(n.y)-f64::from(old.y))*ratio)
    }else if containing.is_some(){(f64::from(n.x),f64::from(n.y))}
    else{(f64::from(s.x)+f64::from(max_w-width)/2.0,f64::from(s.y)+f64::from(max_h-height)/2.0)};
    let x=x.round().clamp(f64::from(s.x),f64::from(s.x)+f64::from(max_w-width)) as i32;
    let y=y.round().clamp(f64::from(s.y),f64::from(s.y)+f64::from(max_h-height)) as i32;
    Normal{x,y,width,height,scale:s.scale,screen:Some(s.clone())}
}
impl WindowSession {
    pub fn new(root:&Path)->Self {
        let path=root.join("window-state.json");
        let mut saved=std::fs::metadata(&path).ok().filter(|m|m.len()<=16*1024)
            .and_then(|_|std::fs::read(&path).ok()).and_then(|b|serde_json::from_slice::<Saved>(&b).ok()).unwrap_or_default();
        if saved.normal.as_ref().is_some_and(|n|!valid(n)){saved.normal=None;saved.maximized=false;saved.fullscreen=false;}
        Self{path,saved:Mutex::new(saved),tracking:AtomicBool::new(false),shown:AtomicBool::new(false)}
    }
    pub fn background(&self)->tauri::window::Color { Self::color(self.saved.lock().map(|s|s.dark).unwrap_or(false)) }
    fn color(dark:bool)->tauri::window::Color {if dark {tauri::window::Color(37,42,50,255)}else{tauri::window::Color(255,255,255,255)}}
    pub fn restore(&self,window:&WebviewWindow){
        let saved=self.saved.lock().map(|s|s.clone()).unwrap_or_default();
        let screens:Vec<Screen>=window.available_monitors().unwrap_or_default().into_iter().map(Screen::from).collect();
        let primary=window.primary_monitor().ok().flatten().map(Screen::from).and_then(|m|screens.iter().position(|s|s.x==m.x&&s.y==m.y)).unwrap_or(0);
        let inner=window.inner_size().unwrap_or(PhysicalSize::new(1280,840));
        let outer=window.outer_size().unwrap_or(inner);let frame=(outer.width.saturating_sub(inner.width),outer.height.saturating_sub(inner.height));
        let fallback=Normal{x:i32::MAX,y:i32::MAX,width:inner.width,height:inner.height,scale:window.scale_factor().unwrap_or(1.0),screen:None};
        let normal=fit(saved.normal.as_ref().unwrap_or(&fallback),&screens,primary,frame);
        let _=window.set_min_size(Some(PhysicalSize::new((850.0*normal.scale) as u32,(600.0*normal.scale) as u32).min_size(normal.width,normal.height)));
        if !screens.is_empty(){let _=window.set_position(PhysicalPosition::new(normal.x,normal.y));}
        let _=window.set_size(PhysicalSize::new(normal.width,normal.height));
        if let Ok(mut state)=self.saved.lock(){state.normal=Some(normal);}
        if saved.maximized{let _=window.maximize();}
        if saved.fullscreen{let _=window.set_fullscreen(true);}
        self.tracking.store(true,Ordering::Release);
    }
    pub fn capture(&self,window:&WebviewWindow){
        if !self.tracking.load(Ordering::Acquire){return;}
        let Some((minimized,maximized))=flags(window) else{return;};if minimized{return;}
        let fullscreen=window.is_fullscreen().unwrap_or(false);
        let normal=if !maximized&&!fullscreen{
            window.inner_size().ok().filter(|s|s.width>0&&s.height>0).map(|size|{
                let pos=window.outer_position().unwrap_or(PhysicalPosition::new(0,0));
                Normal{x:pos.x,y:pos.y,width:size.width,height:size.height,scale:window.scale_factor().unwrap_or(1.0),screen:window.current_monitor().ok().flatten().map(Screen::from)}
            })
        }else{None};
        if let Ok(mut state)=self.saved.lock(){state.maximized=maximized;state.fullscreen=fullscreen;if let Some(normal)=normal{state.normal=Some(normal);}}
    }
    pub fn event(&self,window:&WebviewWindow,event:&WindowEvent){
        if matches!(event,WindowEvent::Moved(_)|WindowEvent::Resized(_)|WindowEvent::ScaleFactorChanged{..}|WindowEvent::CloseRequested{..}){self.capture(window);}
    }
    pub fn appearance(&self,window:&WebviewWindow,dark:bool){
        if let Ok(mut state)=self.saved.lock(){state.dark=dark;}
        let _=window.set_background_color(Some(Self::color(dark)));
    }
    pub fn show(&self,window:&WebviewWindow){
        if !self.shown.swap(true,Ordering::AcqRel){let _=window.show();}
    }
    pub fn save(&self){
        let result=(||->Result<(),Box<dyn std::error::Error>>{
            let saved=self.saved.lock().map_err(|_|"window state busy")?.clone();
            let mut file=tempfile::NamedTempFile::new_in(self.path.parent().ok_or("missing profile")?)?;
            file.write_all(&serde_json::to_vec_pretty(&saved)?)?;file.as_file().sync_all()?;file.persist(&self.path)?;Ok(())
        })();
        if let Err(e)=result{eprintln!("Не удалось запомнить положение окна: {e}");}
    }
}
trait BoundedSize {fn min_size(self,width:u32,height:u32)->Self;}
impl BoundedSize for PhysicalSize<u32>{fn min_size(self,width:u32,height:u32)->Self{Self::new(self.width.min(width),self.height.min(height))}}
// Exit runs during native teardown; use the last tracked state rather than
// querying a GTK/Win32 window which may already have been destroyed.
pub fn save(app:&tauri::AppHandle){if let Some(state)=app.try_state::<WindowSession>(){state.save();}}

#[cfg(test)]
mod tests{
    use super::*;
    fn screen(name:&str,x:i32,y:i32,w:u32,h:u32,scale:f64)->Screen{Screen{name:Some(name.into()),x,y,width:w,height:h,scale}}
    fn normal(s:&Screen)->Normal{Normal{x:s.x+50,y:s.y+40,width:900,height:650,scale:s.scale,screen:Some(s.clone())}}
    #[test]fn keeps_negative_second_monitor(){let a=screen("left",-1920,0,1920,1040,1.0);let n=normal(&a);let r=fit(&n,&[a],0,(16,39));assert_eq!((r.x,r.y,r.width,r.height),(-1870,40,900,650));}
    #[test]fn disconnected_screen_falls_back(){let n=normal(&screen("old",-1920,0,1920,1040,1.0));let r=fit(&n,&[screen("main",0,0,1280,720,1.0)],0,(16,39));assert!(r.x>=0&&r.y>=0&&r.x+r.width as i32+16<=1280&&r.y+r.height as i32+39<=720);}
    #[test]fn scales_size_and_relative_position(){let a=screen("same",1920,0,1920,1080,1.0);let n=normal(&a);let r=fit(&n,&[screen("same",0,-2160,3840,2160,2.0)],0,(32,78));assert_eq!((r.x,r.y,r.width,r.height),(100,-2080,1800,1300));}
    #[test]fn small_work_area_includes_decorations(){let a=screen("small",0,0,800,550,1.0);let r=fit(&normal(&a),&[a],0,(16,39));assert_eq!((r.width,r.height,r.x,r.y),(784,511,0,0));}
    #[test]fn corrupt_or_oversized_state_is_ignored(){let d=tempfile::tempdir().unwrap();std::fs::write(d.path().join("window-state.json"),b"broken").unwrap();assert!(WindowSession::new(d.path()).saved.lock().unwrap().normal.is_none());std::fs::write(d.path().join("window-state.json"),vec![b' ';20_000]).unwrap();assert!(WindowSession::new(d.path()).saved.lock().unwrap().normal.is_none());}
    #[test]fn atomic_save_keeps_normal_maximized_and_theme(){let d=tempfile::tempdir().unwrap();let s=WindowSession::new(d.path());{let mut v=s.saved.lock().unwrap();v.normal=Some(normal(&screen("a",0,0,1920,1080,1.0)));v.maximized=true;v.dark=true;}s.save();s.save();let r=WindowSession::new(d.path());let v=r.saved.lock().unwrap();assert!(v.maximized&&v.dark);assert_eq!(v.normal.as_ref().unwrap().width,900);}
}
