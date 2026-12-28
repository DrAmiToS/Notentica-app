use base64::{engine::general_purpose::STANDARD, Engine};
use image::{ImageFormat, ImageReader, Limits};
use reqwest::{blocking::Client, redirect::Policy};
use serde::Serialize;
use std::{io::{Cursor, Read}, net::{IpAddr, SocketAddr, ToSocketAddrs}, time::Duration, sync::atomic::{AtomicBool, Ordering}};
use url::Url;

const MAX_BYTES: usize = 8 * 1024 * 1024;
static DOWNLOADING: AtomicBool = AtomicBool::new(false);
struct DownloadGuard;
impl Drop for DownloadGuard {fn drop(&mut self){DOWNLOADING.store(false,Ordering::Release);}}
#[derive(Serialize)]
pub struct LoadedImage { pub data_url: String, pub final_url: String, pub bytes: usize }

pub fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let [a,b,c,_] = v.octets();
            !v.is_private() && !v.is_loopback() && !v.is_link_local() && !v.is_broadcast()
                && !v.is_documentation() && !v.is_unspecified() && a != 0 && a < 224
                && !(a == 100 && (64..=127).contains(&b))
                && !(a == 192 && b == 0 && c == 0)
                && !(a == 192 && b == 88 && c == 99)
                && !(a == 198 && (b == 18 || b == 19))
        }
        IpAddr::V6(v) => {
            let s=v.segments();
            (s[0] & 0xe000) == 0x2000 && s[0] != 0x2002
                && !(s[0] == 0x2001 && (s[1] < 0x0200 || s[1] == 0x0db8))
        }
    }
}
pub fn validate_url(value: &str) -> Result<Url, String> {
    if value.len() > 4096 { return Err("Ссылка слишком длинная.".into()); }
    let url=Url::parse(value).map_err(|_| "Некорректная ссылка на изображение.")?;
    if !matches!(url.scheme(), "http" | "https") || !url.username().is_empty() || url.password().is_some()
        || !matches!(url.port_or_known_default(), Some(80) | Some(443)) {
        return Err("Разрешены только HTTP/HTTPS-ссылки без учётных данных, на портах 80/443.".into());
    }
    let host=url.host_str().ok_or("В ссылке нет адреса сервера.")?;
    if let Some(ip)=url.host().and_then(|h| match h {url::Host::Ipv4(v)=>Some(IpAddr::V4(v)),url::Host::Ipv6(v)=>Some(IpAddr::V6(v)),_=>None}) {
        if !public_ip(ip) { return Err("Локальные и служебные адреса не загружаются.".into()); }
    }
    if host.eq_ignore_ascii_case("localhost") || host.trim_end_matches('.').ends_with(".localhost") || host.trim_end_matches('.').ends_with(".local") {
        return Err("Локальные адреса не загружаются.".into());
    }
    Ok(url)
}
fn pinned_client(url: &Url) -> Result<Client,String> {
    let host=url.host_str().ok_or("Нет адреса сервера.")?;
    // Resolution runs in a blocking worker, never on the UI thread. Pin the
    // checked addresses into this one-request client to prevent DNS rebinding.
    let owned_host=host.trim_matches(['[',']']).to_owned();let port=url.port_or_known_default().unwrap();
    let (tx,rx)=std::sync::mpsc::channel();
    std::thread::spawn(move||{let result=(owned_host.as_str(),port).to_socket_addrs().map(|a|a.collect::<Vec<SocketAddr>>());let _=tx.send(result);});
    let addrs=rx.recv_timeout(Duration::from_secs(5)).map_err(|_|"Сервер DNS не ответил вовремя.")?.map_err(|_|"Не удалось определить адрес сервера.")?;
    if addrs.is_empty() || addrs.iter().any(|a|!public_ip(a.ip())) { return Err("Ссылка ведёт на локальный или служебный адрес.".into()); }
    Client::builder().no_proxy().redirect(Policy::none()).referer(false)
        .timeout(Duration::from_secs(12)).connect_timeout(Duration::from_secs(5))
        .user_agent("Notentica-ImageLoader/0.1")
        .resolve_to_addrs(host,&addrs).build().map_err(|_|"Не удалось создать загрузчик изображения.".into())
}
pub fn normalize(bytes: &[u8]) -> Result<String,String> {
    if bytes.len()>MAX_BYTES { return Err("Изображение превышает 8 МиБ.".into()); }
    let mut reader=ImageReader::new(Cursor::new(bytes)).with_guessed_format().map_err(|_|"Формат изображения не распознан.")?;
    if !matches!(reader.format(),Some(ImageFormat::Png|ImageFormat::Jpeg|ImageFormat::Gif|ImageFormat::WebP)) {
        return Err("Поддерживаются только PNG, JPEG, GIF и WebP. HTML/SVG не загружаются.".into());
    }
    let mut limits=Limits::default(); limits.max_alloc=Some(64*1024*1024); limits.max_image_width=Some(8192); limits.max_image_height=Some(8192); reader.limits(limits);
    let decoded=reader.decode().map_err(|_|"Изображение повреждено или слишком большое.")?;
    if u64::from(decoded.width())*u64::from(decoded.height())>16_000_000 { return Err("Изображение превышает 16 мегапикселей.".into()); }
    let mut png=Cursor::new(Vec::new()); decoded.write_to(&mut png,ImageFormat::Png).map_err(|_|"Не удалось обработать изображение.")?;
    if png.get_ref().len()>MAX_BYTES { return Err("Локальная копия изображения превышает 8 МиБ.".into()); }
    Ok(format!("data:image/png;base64,{}",STANDARD.encode(png.into_inner())))
}
pub fn fetch_image(value: &str) -> Result<LoadedImage,String> {
    if DOWNLOADING.compare_exchange(false,true,Ordering::Acquire,Ordering::Relaxed).is_err(){return Err("Дождитесь завершения загрузки предыдущего изображения.".into());}
    let _guard=DownloadGuard;
    let mut url=validate_url(value)?;
    for redirects in 0..=3 {
        let client=pinned_client(&url)?;
        let mut response=client.get(url.clone()).header("Accept","image/png,image/jpeg,image/webp,image/gif").send()
            .map_err(|_|"Не удалось загрузить изображение. Проверьте подключение или повторите позже.")?;
        if response.status().is_redirection() {
            if redirects==3 { return Err("Слишком много перенаправлений.".into()); }
            let location=response.headers().get(reqwest::header::LOCATION).and_then(|h|h.to_str().ok()).ok_or("Некорректное перенаправление.")?;
            let next=url.join(location).map_err(|_|"Некорректная ссылка перенаправления.")?;
            if url.scheme()=="https" && next.scheme()!="https" { return Err("Перенаправление с HTTPS на HTTP запрещено.".into()); }
            url=validate_url(next.as_str())?; continue;
        }
        if !response.status().is_success() { return Err(format!("Сервер изображения ответил HTTP {}.",response.status().as_u16())); }
        if response.content_length().unwrap_or(0)>MAX_BYTES as u64 { return Err("Изображение превышает 8 МиБ.".into()); }
        let mut bytes=Vec::new(); response.by_ref().take((MAX_BYTES+1) as u64).read_to_end(&mut bytes).map_err(|_|"Загрузка изображения оборвалась.")?;
        let data_url=normalize(&bytes)?;
        return Ok(LoadedImage{data_url,final_url:url.to_string(),bytes:bytes.len()});
    }
    Err("Не удалось загрузить изображение.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn blocks_local_and_special_addresses() {
        for value in ["127.0.0.1","10.0.0.1","172.16.0.1","192.168.1.1","169.254.169.254","100.64.0.1","0.0.0.0","224.0.0.1","198.18.0.1","::1","fc00::1","fe80::1","::ffff:127.0.0.1","2001:db8::1","2002:7f00:1::"] {
            assert!(!public_ip(value.parse().unwrap()),"{value}");
        }
        assert!(public_ip("1.1.1.1".parse().unwrap()));
        assert!(public_ip("2606:4700:4700::1111".parse().unwrap()));
    }
    #[test] fn rejects_urls_and_non_images() {
        for value in ["file:///etc/passwd","http://127.0.0.1/a","http://[::1]/a","https://user:password@example.com/a","https://example.com:8080/a","javascript:alert(1)"] { assert!(validate_url(value).is_err()); }
        assert!(normalize(b"<html>not an image</html>").is_err());
        assert!(normalize(b"<svg xmlns='http://www.w3.org/2000/svg'></svg>").is_err());
        assert!(normalize(&vec![0;MAX_BYTES+1]).is_err());
    }
    #[test] fn valid_image_is_embedded() {
        let png=include_bytes!("../../fixtures/sample.png");
        assert!(normalize(png).unwrap().starts_with("data:image/png;base64,"));
    }
}
