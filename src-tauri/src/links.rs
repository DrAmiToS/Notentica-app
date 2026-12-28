use url::Url;

fn validated(raw:&str)->Result<String,String>{
    if raw.len()>8192 || raw.chars().any(|c|c.is_control()) {
        return Err("Адрес ссылки слишком длинный или содержит управляющие символы.".into());
    }
    let url=Url::parse(raw.trim()).map_err(|_|"Для открытия нужен полный адрес ссылки (https://…).".to_string())?;
    if !url.username().is_empty() || url.password().is_some(){return Err("Ссылки со встроенным логином или паролем не открываются.".into());}
    match url.scheme(){
        "http"|"https" if url.host_str().is_some()=>Ok(url.into()),
        "mailto" if !url.path().is_empty()=>Ok(url.into()),
        _=>Err("Можно открывать только ссылки http, https и mailto.".into())
    }
}

pub fn open(raw:&str)->Result<(),String>{
    let url=validated(raw)?;
    #[cfg(target_os="windows")]{
        use windows::{core::{w,HSTRING},Win32::UI::{Shell::ShellExecuteW,WindowsAndMessaging::SW_SHOWNORMAL}};
        let result=unsafe{ShellExecuteW(None,w!("open"),&HSTRING::from(url),None,None,SW_SHOWNORMAL)};
        if (result.0 as isize)<=32{return Err("Не удалось открыть ссылку. Проверьте браузер по умолчанию в настройках системы.".into());}
    }
    #[cfg(target_os="linux")]{
        gio::AppInfo::launch_default_for_uri(&url,None::<&gio::AppLaunchContext>)
            .map_err(|e|format!("Не удалось открыть ссылку: {e}"))?;
    }
    #[cfg(not(any(target_os="windows",target_os="linux")))]{return Err("Откройте ссылку в браузере вручную.".into());}
    Ok(())
}

#[cfg(test)] mod tests{
    use super::*;
    #[test] fn only_explicit_web_and_mail_links(){
        for url in ["https://example.com/a?x=1&y=2#part","http://192.168.1.1/","mailto:help@example.com?subject=Note"]{assert!(validated(url).is_ok(),"{url}");}
        for url in ["javascript:alert(1)","file:///etc/passwd","data:text/html,test","shell:AppsFolder","ms-settings:","/relative","https://name:password@example.com/","mailto:","https://example.com/\n"]{assert!(validated(url).is_err(),"{url}");}
    }
}
