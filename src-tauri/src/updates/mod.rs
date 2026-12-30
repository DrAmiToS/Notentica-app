//! Signed release discovery and background downloads. Never holds the notes/database mutex.
mod install;
mod lease;
pub mod manifest;
#[cfg(test)]
mod tests;
pub use install::helper_entry;
use manifest::{asset, verify, version, Asset, Envelope, Mode, MAX_MANIFEST};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
type Result<T> = std::result::Result<T, String>;
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
fn io(e: impl std::fmt::Display) -> String {
    format!("Ошибка обновления: {e}")
}
// Preserve a useful cause without exposing redirected URLs and their query strings.
fn network_error(e: reqwest::Error) -> String {
    if e.is_timeout() {
        return "Сервер обновлений не ответил вовремя. Проверьте соединение и повторите попытку.".into();
    }
    if let Some(status) = e.status() {
        return format!("Сервер обновлений вернул HTTP {}. Повторите попытку позже.", status.as_u16());
    }
    let e = e.without_url();
    let mut details = e.to_string();
    let mut cause = std::error::Error::source(&e);
    for _ in 0..4 {
        let Some(next) = cause else { break };
        details.push_str(": ");
        details.push_str(&next.to_string());
        cause = next.source();
    }
    format!("Ошибка соединения с сервером обновлений: {details}")
}
fn read_json<T: serde::de::DeserializeOwned>(p: &Path) -> Result<T> {
    let mut b = Vec::new();
    File::open(p)
        .map_err(io)?
        .take(2 * 1024 * 1024 + 1)
        .read_to_end(&mut b)
        .map_err(io)?;
    if b.len() > 2 * 1024 * 1024 {
        return Err("Служебный файл слишком велик.".into());
    }
    serde_json::from_slice(&b).map_err(io)
}
fn write_json<T: Serialize>(p: &Path, value: &T) -> Result<()> {
    let parent = p.parent().ok_or("Нет каталога обновления.")?;
    fs::create_dir_all(parent).map_err(io)?;
    let mut f = tempfile::NamedTempFile::new_in(parent).map_err(io)?;
    f.write_all(&serde_json::to_vec(value).map_err(io)?)
        .map_err(io)?;
    f.as_file().sync_all().map_err(io)?;
    f.persist(p).map_err(io)?;
    Ok(())
}
#[derive(Clone, Serialize, Deserialize)]
struct Ready {
    envelope: Envelope,
    mode: Mode,
    downloaded_at: u64,
    scheduled: bool,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Persistent {
    last_check: u64,
    last_attempt: u64,
    skipped: Option<String>,
    install_error: Option<String>,
    available: Option<Envelope>,
    ready: Option<Ready>,
}
#[derive(Clone, Serialize)]
pub struct Status {
    pub current: String,
    pub supported: bool,
    pub platform: String,
    pub phase: String,
    pub version: Option<String>,
    pub notes: String,
    pub size: u64,
    pub received: u64,
    pub ready: bool,
    pub scheduled: bool,
    pub pending_at_startup: bool,
    pub error: Option<String>,
    pub last_check: u64,
}
struct Inner {
    state: Persistent,
    phase: &'static str,
    received: u64,
    error: Option<String>,
    cancel: Option<Arc<AtomicBool>>,
}
pub struct Updates {
    root: PathBuf,
    exe: PathBuf,
    lease_dir: PathBuf,
    lease: Mutex<Option<lease::Lease>>,
    mode: Mode,
    enabled: bool,
    pending_at_startup: bool,
    inner: Mutex<Inner>,
}
impl Updates {
    pub fn new(
        root: &Path,
        global: &Path,
        exe: &Path,
        portable: bool,
        disabled: bool,
    ) -> Result<Arc<Self>> {
        let root = root.join("updates");
        let lease_dir = lease::Lease::directory(global, exe);
        let app_lease = lease::Lease::shared(&lease_dir)?;
        let mode = detect_mode(exe, portable);
        let enabled = !disabled && mode != Mode::Unsupported;
        let mut state: Persistent = read_json(&root.join("state.json")).unwrap_or_default();
        let mut error = None;
        if state.available.as_ref().is_some_and(|e| verify(e).is_err()) {
            state.available = None;
            error = Some("Сохранённое описание обновления повреждено.".into());
        }
        if let Some(ready) = &state.ready {
            let valid = verify(&ready.envelope)
                .ok()
                .filter(|m| version(&m.version).ok() > version(env!("CARGO_PKG_VERSION")).ok());
            if ready.mode != mode
                || valid
                    .as_ref()
                    .and_then(|m| asset(m, mode).ok().map(|a| (m, a)))
                    .is_none_or(|(m, a)| {
                        fs::metadata(root.join(format!("{}-{}.pkg", m.version, mode.key())))
                            .map(|f| f.len() != a.size)
                            .unwrap_or(true)
                    })
            {
                state.ready = None;
            }
        }
        if let Ok(receipt) = read_json::<install::Receipt>(&root.join("result.json")) {
            if let Some(ready) = &mut state.ready {
                ready.scheduled = false;
            }
            error = receipt.error;
            if receipt.success && state.ready.is_some() {
                error=Some("Установщик завершился, но версия не изменилась. Автоматический повтор отключён.".into());
            }
            state.install_error = error.clone();
            let _ = write_json(&root.join("state.json"), &state);
            let _ = fs::remove_file(root.join("result.json"));
        }
        let pending_at_startup = state.ready.as_ref().is_some_and(|r| r.scheduled);
        let updater = Arc::new(Self {
            root,
            exe: exe.into(),
            lease_dir,
            lease: Mutex::new(Some(app_lease)),
            mode,
            enabled,
            pending_at_startup,
            inner: Mutex::new(Inner {
                state,
                phase: "idle",
                received: 0,
                error,
                cancel: None,
            }),
        });
        if enabled {
            let worker = updater.clone();
            std::thread::spawn(move || worker.clean_cache());
        }
        Ok(updater)
    }
    fn clean_cache(&self) {
        // Serialize with download/skip state changes; never touch a note or backup directory.
        let i = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if i.phase != "idle" {
            return;
        }
        let keep = i
            .state
            .ready
            .as_ref()
            .and_then(|r| verify(&r.envelope).ok())
            .map(|m| self.package_path(&m.version));
        let Ok(entries) = fs::read_dir(&self.root) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_symlink() || keep.as_ref() == Some(&path) {
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            let package = [Mode::WindowsSetup, Mode::WindowsPortable, Mode::LinuxDeb]
                .into_iter()
                .any(|mode| {
                    name.strip_suffix(&format!("-{}.pkg", mode.key()))
                        .is_some_and(|v| version(v).is_ok())
                });
            if kind.is_file() && package {
                let _ = fs::remove_file(path);
                continue;
            }
            let old = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|age| age.as_secs() > 86400);
            if old
                && kind.is_dir()
                && name.starts_with("helper-")
                && path.join("plan.json").is_file()
            {
                let _ = fs::remove_dir_all(path);
            } else if old && kind.is_file() && name.starts_with("download-") {
                let _ = fs::remove_file(path);
            }
        }
    }
    fn commit(&self, inner: &mut Inner, state: Persistent) -> Result<()> {
        write_json(&self.root.join("state.json"), &state)?;
        inner.state = state;
        Ok(())
    }
    pub fn status(&self) -> Status {
        let i = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let envelope = i
            .state
            .ready
            .as_ref()
            .map(|r| &r.envelope)
            .or(i.state.available.as_ref());
        let m = envelope.and_then(|e| verify(e).ok()).filter(|m| {
            version(&m.version).ok() > version(env!("CARGO_PKG_VERSION")).ok()
                && i.state.skipped.as_deref() != Some(&m.version)
        });
        let a = m.as_ref().and_then(|m| asset(m, self.mode).ok());
        let ready = i
            .state
            .ready
            .as_ref()
            .filter(|r| r.mode == self.mode && m.is_some());
        Status {
            current: env!("CARGO_PKG_VERSION").into(),
            supported: self.enabled,
            platform: self.mode.key().into(),
            phase: i.phase.into(),
            version: m.as_ref().map(|m| m.version.clone()),
            notes: m.as_ref().map(|m| m.notes.clone()).unwrap_or_default(),
            size: a.map(|a| a.size).unwrap_or(0),
            received: i.received,
            ready: ready.is_some(),
            scheduled: ready.is_some_and(|r| r.scheduled),
            pending_at_startup: ready.is_some_and(|r| r.scheduled && self.pending_at_startup),
            error: i.state.install_error.clone().or_else(|| i.error.clone()),
            last_check: i.state.last_check,
        }
    }
    pub fn check(self: &Arc<Self>, force: bool) {
        if !self.enabled {
            return;
        }
        {
            let mut i = self.inner.lock().unwrap();
            if i.phase != "idle" || (!force && now().saturating_sub(i.state.last_attempt) < 86400) {
                return;
            }
            i.phase = "checking";
            i.error = None;
        }
        let me = self.clone();
        std::thread::spawn(move || {
            let result = (|| {
                {
                    let mut i = me.inner.lock().unwrap();
                    let mut s = i.state.clone();
                    s.last_attempt = now();
                    me.commit(&mut i, s)?;
                }
                let response = client(12)?.get(manifest::ENDPOINT).send().map_err(network_error)?;
                let envelope = if response.status() == reqwest::StatusCode::NOT_FOUND {
                    None
                } else {
                    let mut b = Vec::new();
                    response
                        .error_for_status()
                        .map_err(network_error)?
                        .take(MAX_MANIFEST + 1)
                        .read_to_end(&mut b)
                        .map_err(io)?;
                    if b.len() as u64 > MAX_MANIFEST {
                        return Err("Описание обновления слишком велико.".into());
                    }
                    let e: Envelope = serde_json::from_slice(&b).map_err(io)?;
                    let m = verify(&e)?;
                    asset(&m, me.mode)?;
                    Some(e)
                };
                let mut i = me.inner.lock().unwrap();
                let mut s = i.state.clone();
                s.last_check = now();
                s.available = envelope;
                me.commit(&mut i, s)
            })();
            let mut i = me.inner.lock().unwrap();
            i.phase = "idle";
            if let Err(e) = result {
                i.error = Some(e);
            }
        });
    }
    pub fn skip(&self, expected: &str) -> Result<()> {
        let current = self.status();
        if current.version.as_deref() != Some(expected) {
            return Err("Список обновлений изменился. Откройте окно заново.".into());
        }
        let mut i = self.inner.lock().unwrap();
        if i.phase == "installing" {
            return Err("Установка уже началась.".into());
        }
        let mut s = i.state.clone();
        s.install_error = None;
        s.skipped = Some(expected.into());
        s.ready = None;
        self.commit(&mut i, s)?;
        if let Some(c) = &i.cancel {
            c.store(true, Ordering::Relaxed);
        }
        i.error = None;
        Ok(())
    }
    pub fn download(self: &Arc<Self>, expected: &str) -> Result<()> {
        if !self.enabled {
            return Err("Эта установка не поддерживает автоматическое обновление.".into());
        }
        let status = self.status();
        if status.version.as_deref() != Some(expected) {
            return Err("Версия обновления изменилась.".into());
        }
        let (envelope, cancel) = {
            let mut i = self.inner.lock().unwrap();
            if i.phase != "idle" {
                return Err("Дождитесь текущей операции обновления.".into());
            }
            let mut s = i.state.clone();
            s.install_error = None;
            self.commit(&mut i, s)?;
            i.error = None;
            if i.state.ready.is_some() {
                let mut s = i.state.clone();
                s.ready.as_mut().unwrap().scheduled = true;
                self.commit(&mut i, s)?;
                return Ok(());
            }
            let e = i.state.available.clone().ok_or("Обновление не найдено.")?;
            let cancel = Arc::new(AtomicBool::new(false));
            i.phase = "downloading";
            i.received = 0;
            i.error = None;
            i.cancel = Some(cancel.clone());
            (e, cancel)
        };
        let me = self.clone();
        std::thread::spawn(move || {
            let result = (|| {
                let m = verify(&envelope)?;
                let a = asset(&m, me.mode)?;
                fs::create_dir_all(&me.root).map_err(io)?;
                let mut f = tempfile::Builder::new()
                    .prefix("download-")
                    .tempfile_in(&me.root)
                    .map_err(io)?;
                let mut r = client(180)?
                    .get(&a.url)
                    .send()
                    .map_err(io)?
                    .error_for_status()
                    .map_err(io)?;
                if r.content_length().is_some_and(|n| n != a.size) {
                    return Err("Размер скачиваемого пакета не совпадает с описанием.".into());
                }
                let mut sum = Sha256::new();
                let mut total = 0;
                let mut buf = [0u8; 65536];
                loop {
                    if cancel.load(Ordering::Relaxed) {
                        return Err("Загрузка отменена.".into());
                    }
                    let n = r.read(&mut buf).map_err(io)?;
                    if n == 0 {
                        break;
                    }
                    total += n as u64;
                    if total > a.size {
                        return Err("Пакет превышает заявленный размер.".into());
                    }
                    f.write_all(&buf[..n]).map_err(io)?;
                    sum.update(&buf[..n]);
                    me.inner.lock().unwrap().received = total;
                }
                if total != a.size || format!("{:x}", sum.finalize()) != a.sha256 {
                    return Err("Пакет повреждён. Установка запрещена.".into());
                }
                f.as_file().sync_all().map_err(io)?;
                let mut i = me.inner.lock().unwrap();
                if cancel.load(Ordering::Relaxed) {
                    return Err("Загрузка отменена.".into());
                }
                f.persist(me.package_path(&m.version)).map_err(io)?;
                let mut s = i.state.clone();
                s.ready = Some(Ready {
                    envelope,
                    mode: me.mode,
                    downloaded_at: now(),
                    scheduled: true,
                });
                me.commit(&mut i, s)
            })();
            let mut i = me.inner.lock().unwrap();
            i.phase = "idle";
            i.cancel = None;
            if let Err(e) = result {
                if !cancel.load(Ordering::Relaxed) {
                    i.error = Some(e);
                }
            }
        });
        Ok(())
    }
    fn package_path(&self, v: &str) -> PathBuf {
        self.root.join(format!("{}-{}.pkg", v, self.mode.key()))
    }
    pub fn install(&self, expected: &str) -> Result<bool> {
        if !self.enabled {
            return Err("Автообновление недоступно.".into());
        }
        let status = self.status();
        if status.version.as_deref() != Some(expected) || !status.ready || status.phase != "idle" {
            return Err("Сначала дождитесь загрузки обновления.".into());
        }
        let ready = self
            .inner
            .lock()
            .unwrap()
            .state
            .ready
            .clone()
            .ok_or("Пакет не загружен.")?;
        let manifest = verify(&ready.envelope)?;
        if let Err(e) = verify_file(
            &self.package_path(&manifest.version),
            asset(&manifest, self.mode)?,
        ) {
            let mut i = self.inner.lock().unwrap();
            let mut s = i.state.clone();
            s.available = Some(ready.envelope.clone());
            s.ready = None;
            self.commit(&mut i, s)?;
            i.error = Some(e.clone());
            return Err(e);
        }
        let mut lease = self.lease.lock().unwrap();
        lease
            .as_mut()
            .ok_or("Блокировка обновления недоступна.")?
            .reserve()?;
        // Persist the attempt before handing control to another process. A killed
        // helper or interrupted system installation must not cause a restart loop.
        {
            let mut i = self.inner.lock().unwrap();
            let mut state = i.state.clone();
            if let Some(ready) = &mut state.ready {
                ready.scheduled = false;
            }
            if let Err(e) = self.commit(&mut i, state) {
                lease.as_mut().unwrap().release();
                return Err(e);
            }
            i.phase = "installing";
        }
        let result = install::launch(
            &self.root,
            &self.exe,
            &self.lease_dir,
            self.mode,
            &ready.envelope,
            &self.package_path(&manifest.version),
        );
        if self.mode == Mode::LinuxDeb || result.is_err() {
            lease.as_mut().unwrap().release();
            let mut i = self.inner.lock().unwrap();
            i.phase = "idle";
            if let Err(e) = &result {
                i.error = Some(e.clone());
                let mut s = i.state.clone();
                s.install_error = Some(e.clone());
                if let Some(r) = &mut s.ready {
                    r.scheduled = false;
                }
                let _ = self.commit(&mut i, s);
            }
        }
        result
    }
}
fn detect_mode(exe: &Path, portable: bool) -> Mode {
    if cfg!(target_os = "windows") && cfg!(target_arch = "x86_64") {
        if portable
            && exe
                .parent()
                .is_some_and(|p| p.join("notentica.portable").is_file())
            && exe.file_name().is_some_and(|n| n == "Notentica.exe")
        {
            return Mode::WindowsPortable;
        }
        if exe
            .file_name()
            .is_some_and(|n| n == "notentica-web-prototype.exe")
            && exe
                .parent()
                .is_some_and(|p| p.join("uninstall.exe").is_file())
        {
            return Mode::WindowsSetup;
        }
    }
    if cfg!(target_os = "linux")
        && cfg!(target_arch = "x86_64")
        && exe == Path::new("/usr/bin/notentica-web-prototype")
    {
        return Mode::LinuxDeb;
    }
    Mode::Unsupported
}
fn client(seconds: u64) -> Result<reqwest::blocking::Client> {
    reqwest::blocking::Client::builder()
        .user_agent(concat!("Notentica/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(seconds))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            let u = attempt.url();
            if attempt.previous().len() < 5
                && u.scheme() == "https"
                && matches!(
                    u.host_str(),
                    Some(
                        "github.com"
                            | "release-assets.githubusercontent.com"
                            | "objects.githubusercontent.com"
                    )
                )
            {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
        .build()
        .map_err(io)
}
fn verify_file(path: &Path, a: &Asset) -> Result<()> {
    let f = File::open(path).map_err(io)?;
    if f.metadata().map_err(io)?.len() != a.size {
        return Err("Размер пакета обновления изменился.".into());
    }
    let mut reader = f.take(a.size + 1);
    let mut hash = Sha256::new();
    let n = std::io::copy(&mut reader, &mut hash).map_err(io)?;
    if n != a.size || format!("{:x}", hash.finalize()) != a.sha256 {
        return Err("Контрольная сумма пакета не совпала. Установка запрещена.".into());
    }
    Ok(())
}
