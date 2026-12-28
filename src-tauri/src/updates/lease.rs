//! All profiles running the same executable share a lease. An installer needs exclusivity.
use fs2::FileExt;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
fn open(path: &Path) -> Result<File, String> {
    OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(path)
        .map_err(|e| format!("Не удалось заблокировать обновление: {e}"))
}
pub struct Lease {
    active: File,
    gate: Option<File>,
    directory: PathBuf,
}
impl Lease {
    pub fn directory(base: &Path, exe: &Path) -> PathBuf {
        base.join("update-locks").join(format!(
            "{:x}",
            Sha256::digest(exe.to_string_lossy().to_lowercase().as_bytes())
        ))
    }
    pub fn shared(directory: &Path) -> Result<Self, String> {
        fs::create_dir_all(directory).map_err(|e| e.to_string())?;
        let end = Instant::now() + Duration::from_secs(30);
        loop {
            let gate = open(&directory.join("gate"))?;
            if gate.try_lock_exclusive().is_ok() {
                let active = open(&directory.join("active"))?;
                if FileExt::try_lock_shared(&active).is_ok() {
                    return Ok(Self {
                        active,
                        gate: None,
                        directory: directory.into(),
                    });
                }
            }
            if Instant::now() > end {
                return Err("Программа обновляется. Повторите запуск немного позже.".into());
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
    pub fn reserve(&mut self) -> Result<(), String> {
        if self.gate.is_some() {
            return Err("Установка уже выполняется.".into());
        }
        let gate = open(&self.directory.join("gate"))?;
        gate.try_lock_exclusive()
            .map_err(|_| "Другое окно уже готовит обновление.")?;
        FileExt::unlock(&self.active).map_err(|e| e.to_string())?;
        if self.active.try_lock_exclusive().is_err() {
            FileExt::lock_shared(&self.active).map_err(|e| e.to_string())?;
            return Err("Закройте другие окна Notentica перед обновлением.".into());
        }
        self.gate = Some(gate);
        Ok(())
    }
    pub fn release(&mut self) {
        let _ = FileExt::unlock(&self.active);
        let _ = FileExt::lock_shared(&self.active);
        self.gate = None;
    }
    pub fn exclusive_wait(directory: &Path) -> Result<Self, String> {
        let end = Instant::now() + Duration::from_secs(120);
        loop {
            let gate = open(&directory.join("gate"))?;
            if gate.try_lock_exclusive().is_ok() {
                let active = open(&directory.join("active"))?;
                if active.try_lock_exclusive().is_ok() {
                    return Ok(Self {
                        active,
                        gate: Some(gate),
                        directory: directory.into(),
                    });
                }
            }
            if Instant::now() > end {
                return Err("Другие окна программы не закрылись. Обновление отложено.".into());
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
}
