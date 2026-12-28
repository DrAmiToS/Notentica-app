use serde::Serialize;
#[derive(Default,Serialize)]
pub struct Appearance {pub dark:Option<bool>,pub accent:Option<[u8;3]>}

#[cfg(target_os="windows")]
pub fn read()->Appearance {
    use windows::{UI::ViewManagement::{UIColorType,UISettings},Win32::System::WinRT::{RoInitialize,RoUninitialize,RO_INIT_MULTITHREADED}};
    // Each blocking worker balances its own WinRT initialization.
    let initialized=unsafe{RoInitialize(RO_INIT_MULTITHREADED)}.is_ok();
    let result=(||{
        let settings=UISettings::new().ok()?;
        let background=settings.GetColorValue(UIColorType::Background).ok();
        let accent=settings.GetColorValue(UIColorType::Accent).ok().map(|c|[c.R,c.G,c.B]);
        Some(Appearance{dark:background.map(|c|299*u32::from(c.R)+587*u32::from(c.G)+114*u32::from(c.B)<128000),accent})
    })().unwrap_or_default();
    if initialized {unsafe{RoUninitialize()};} result
}

#[cfg(target_os="linux")]
pub fn read()->Appearance {
    use gio::glib::variant::ToVariant;
    let Ok(bus)=gio::bus_get_sync(gio::BusType::Session,gio::Cancellable::NONE) else{return Appearance::default()};
    let read=|key:&str|->Option<gio::glib::Variant>{
        let reply=bus.call_sync(Some("org.freedesktop.portal.Desktop"),"/org/freedesktop/portal/desktop","org.freedesktop.portal.Settings","Read",Some(&("org.freedesktop.appearance",key).to_variant()),None,gio::DBusCallFlags::NO_AUTO_START,400,gio::Cancellable::NONE).ok()?;
        let mut value=reply.try_child_value(0)?;
        // Read on older portals wraps the value twice. No string parsing.
        for _ in 0..3{if !value.is_type(gio::glib::VariantTy::VARIANT){break}if let Some(inner)=value.as_variant(){value=inner}else{break}}
        Some(value)
    };
    let dark=read("color-scheme").and_then(|v|v.get::<u32>()).and_then(|v|match v{1=>Some(true),2=>Some(false),_=>None});
    let accent=read("accent-color").and_then(|v|v.get::<(f64,f64,f64)>()).and_then(|(r,g,b)|{
        [r,g,b].iter().all(|v|v.is_finite()&&(0.0..=1.0).contains(v)).then(||[(r*255.0).round() as u8,(g*255.0).round() as u8,(b*255.0).round() as u8])
    });
    Appearance{dark,accent}
}
#[cfg(not(any(target_os="windows",target_os="linux")))]
pub fn read()->Appearance {Appearance::default()}
