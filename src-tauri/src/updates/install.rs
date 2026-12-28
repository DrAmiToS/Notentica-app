use super::{
    asset, io, read_json, verify, verify_file, version, write_json, Envelope, Mode, Result,
};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File, OpenOptions},
    io::Read,
    path::{Component, Path, PathBuf},
    process::Command,
    time::Duration,
};
const CONTENTS: &[&str] = &["licenses", "LICENSE", "README.md", "THIRD_PARTY_NOTICES.md"];
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Plan {
    root: PathBuf,
    target: PathBuf,
    lease: PathBuf,
    mode: Mode,
    envelope: Envelope,
}
#[derive(Serialize, Deserialize)]
pub(super) struct Receipt {
    pub success: bool,
    pub error: Option<String>,
}
pub(super) fn launch(
    root: &Path,
    exe: &Path,
    lease: &Path,
    mode: Mode,
    envelope: &Envelope,
    package: &Path,
) -> Result<bool> {
    let manifest = verify(envelope)?;
    let a = asset(&manifest, mode)?;
    if mode == Mode::LinuxDeb {
        let metadata = root.join("install-manifest.json");
        write_json(&metadata, envelope)?;
        let output = Command::new("/usr/bin/pkexec")
            .arg(exe)
            .arg("--system-install-update")
            .arg(&metadata)
            .arg(package)
            .output()
            .map_err(|e| format!("Не удалось вызвать системный установщик (нужен polkit): {e}"))?;
        if !output.status.success() {
            return Err(format!("Системная установка не завершена. Подтвердите права администратора и повторите. {}",String::from_utf8_lossy(&output.stderr).chars().take(500).collect::<String>()));
        }
        write_json(
            &root.join("result.json"),
            &Receipt {
                success: true,
                error: None,
            },
        )?;
        // Start the newly installed path: /proc/self/exe may refer to a deleted old inode.
        Command::new(exe).spawn().map_err(io)?;
        return Ok(false);
    }
    let work = tempfile::Builder::new()
        .prefix("helper-")
        .tempdir_in(root)
        .map_err(io)?;
    copy_checked(package, &work.path().join("package.bin"), a)?;
    let helper = work.path().join("notentica-update-helper.exe");
    fs::copy(exe, &helper).map_err(io)?;
    let plan = Plan {
        root: root.into(),
        target: exe.into(),
        lease: lease.into(),
        mode,
        envelope: envelope.clone(),
    };
    let plan_path = work.path().join("plan.json");
    write_json(&plan_path, &plan)?;
    let mut command = Command::new(&helper);
    command.arg("--apply-update").arg(&plan_path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command.spawn().map_err(io)?;
    let _ = work.keep();
    Ok(false)
}
fn copy_checked(from: &Path, to: &Path, a: &super::Asset) -> Result<()> {
    let mut input = File::open(from).map_err(io)?.take(a.size + 1);
    let mut output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(to)
        .map_err(io)?;
    let n = std::io::copy(&mut input, &mut output).map_err(io)?;
    output.sync_all().map_err(io)?;
    drop(output);
    if n != a.size {
        return Err("Размер пакета изменился.".into());
    }
    verify_file(to, a)
}
// Returns Some only in a dedicated updater process, before any WebView or database opens.
pub fn helper_entry() -> Option<i32> {
    let args: Vec<_> = std::env::args_os().collect();
    if args.get(1).is_some_and(|s| s == "--system-install-update") {
        let r = if args.len() == 4 {
            system_install(Path::new(&args[2]), Path::new(&args[3]))
        } else {
            Err("Некорректный запуск установщика.".into())
        };
        if let Err(e) = &r {
            eprintln!("{e}")
        }
        return Some(if r.is_ok() { 0 } else { 1 });
    }
    if args.get(1).is_some_and(|s| s == "--apply-update") {
        let r = if args.len() == 3 && cfg!(windows) {
            windows_apply(Path::new(&args[2]))
        } else {
            Err("Некорректный запуск помощника обновления.".into())
        };
        if let Err(e) = &r {
            eprintln!("{e}")
        }
        return Some(if r.is_ok() { 0 } else { 1 });
    }
    None
}
fn system_install(metadata: &Path, package: &Path) -> Result<()> {
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::fs::MetadataExt;
        let exe = std::env::current_exe().map_err(io)?;
        if exe != Path::new("/usr/bin/notentica-web-prototype") {
            return Err("Системный установщик запускается только из установленного пакета.".into());
        }
        let info = fs::metadata(&exe).map_err(io)?;
        if info.uid() != 0 || info.mode() & 0o022 != 0 {
            return Err("Некорректные права системного установщика.".into());
        }
        let envelope: Envelope = read_json(metadata)?;
        let m = verify(&envelope)?;
        if version(&m.version)? <= version(env!("CARGO_PKG_VERSION"))? {
            return Err("Эта версия уже установлена.".into());
        }
        // pkexec runs the trusted, root-owned installed binary. The mutable user cache is
        // copied into a private directory, and the private copy is verified before dpkg.
        let temp = tempfile::Builder::new()
            .prefix("notentica-system-update-")
            .tempdir()
            .map_err(io)?;
        let target = temp.path().join("update.deb");
        copy_checked(package, &target, asset(&m, Mode::LinuxDeb)?)?;
        let output = Command::new("/usr/bin/dpkg")
            .arg("--install")
            .arg(&target)
            .output()
            .map_err(io)?;
        if !output.status.success() {
            return Err(format!(
                "Менеджер пакетов вернул ошибку: {}",
                String::from_utf8_lossy(&output.stderr)
                    .chars()
                    .take(700)
                    .collect::<String>()
            ));
        }
        Ok(())
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (metadata, package);
        Err("Системный установщик недоступен.".into())
    }
}
fn windows_apply(plan_path: &Path) -> Result<()> {
    let plan: Plan = read_json(plan_path)?;
    let own = std::env::current_exe().map_err(io)?;
    let work = plan_path.parent().ok_or("Нет папки установки.")?;
    if own.parent() != Some(work)
        || work.parent() != Some(plan.root.as_path())
        || !matches!(plan.mode, Mode::WindowsSetup | Mode::WindowsPortable)
    {
        return Err("Некорректный план обновления.".into());
    }
    let result: Result<()> = (|| {
        let _lease = super::lease::Lease::exclusive_wait(&plan.lease)?;
        let m = verify(&plan.envelope)?;
        if version(&m.version)? <= version(env!("CARGO_PKG_VERSION"))? {
            return Err("Версия обновления устарела.".into());
        }
        let package = work.join("package.bin");
        verify_file(&package, asset(&m, plan.mode)?)?;
        if super::detect_mode(&plan.target, plan.mode == Mode::WindowsPortable) != plan.mode {
            return Err("Тип установки изменился.".into());
        }
        let restart = || {
            write_json(
                &plan.root.join("result.json"),
                &Receipt {
                    success: true,
                    error: None,
                },
            )?;
            Command::new(&plan.target).spawn().map(|_| ()).map_err(io)
        };
        if plan.mode == Mode::WindowsPortable {
            portable_replace(
                &package,
                plan.target.parent().ok_or("Нет каталога приложения.")?,
                restart,
            )?;
        } else {
            let installer = work.join("setup.exe");
            fs::rename(&package, &installer).map_err(io)?;
            let directory = plan.target.parent().ok_or("Нет каталога приложения.")?;
            let mut command = Command::new(&installer);
            command.arg("/S");
            // NSIS requires an unquoted /D= tail even when the path contains spaces:
            // https://nsis.sourceforge.io/Docs/Chapter3.html#installerusage
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                command.raw_arg(format!("/D={}", directory.display()));
            }
            #[cfg(not(windows))]
            {
                command.arg(format!("/D={}", directory.display()));
            }
            let status = command.status().map_err(io)?;
            if !status.success() {
                return Err("Установщик вернул ошибку. Повторите обновление вручную.".into());
            }
            restart()?;
        }
        Ok(())
    })();
    if let Err(e) = &result {
        write_json(
            &plan.root.join("result.json"),
            &Receipt {
                success: false,
                error: Some(e.clone()),
            },
        )?;
        let _ = Command::new(&plan.target).spawn();
    }
    result
}
fn extract_portable(package: &Path, target: &Path) -> Result<()> {
    let mut zip = zip::ZipArchive::new(File::open(package).map_err(io)?).map_err(io)?;
    if zip.len() > 4000 {
        return Err("Слишком много файлов обновления.".into());
    }
    let mut seen = std::collections::HashSet::new();
    let mut size = 0u64;
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(io)?;
        let name = f.name().to_owned();
        if name.contains(['\\', ':', '\0'])
            || f.unix_mode().is_some_and(|m| m & 0o170000 == 0o120000)
        {
            return Err("Недопустимый путь в обновлении.".into());
        }
        let rel = name
            .strip_prefix("Notentica/")
            .ok_or("Неверная структура portable-пакета.")?;
        if rel.is_empty() && f.is_dir() {
            continue;
        }
        let path = Path::new(rel);
        if !path.components().all(|c| matches!(c, Component::Normal(_))) {
            return Err("Недопустимый путь в обновлении.".into());
        }
        let allowed = rel == "Notentica.exe"
            || rel == "notentica.portable"
            || CONTENTS.contains(&rel)
            || rel.starts_with("licenses/");
        if !allowed || !seen.insert(rel.trim_end_matches('/').to_lowercase()) {
            return Err("Недопустимое содержимое portable-пакета.".into());
        }
        size = size.checked_add(f.size()).ok_or("Пакет слишком велик.")?;
        if size > 256 * 1024 * 1024 {
            return Err("Распакованный пакет слишком велик.".into());
        }
        let to = target.join(path);
        if f.is_dir() {
            fs::create_dir_all(&to).map_err(io)?;
            continue;
        }
        if let Some(parent) = to.parent() {
            fs::create_dir_all(parent).map_err(io)?
        }
        let mut out = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&to)
            .map_err(io)?;
        let actual =
            std::io::copy(&mut f.by_ref().take(256 * 1024 * 1024 + 1), &mut out).map_err(io)?;
        if actual != f.size() {
            return Err("Повреждён portable-пакет.".into());
        }
        out.sync_all().map_err(io)?;
    }
    for name in [
        "Notentica.exe",
        "notentica.portable",
        "LICENSE",
        "README.md",
        "THIRD_PARTY_NOTICES.md",
        "licenses/dependencies.json",
    ] {
        if !target.join(name).is_file() {
            return Err(format!("В пакете отсутствует {name}."));
        }
    }
    Ok(())
}
fn replace_file(from: &Path, to: &Path) -> Result<()> {
    // Same-volume rename replaces the executable without an interval where it is absent.
    let mut last = None;
    for _ in 0..50 {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) => last = Some(e),
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Err(io(last.unwrap()))
}
pub(super) fn portable_replace(
    package: &Path,
    directory: &Path,
    restart: impl FnOnce() -> Result<()>,
) -> Result<PathBuf> {
    let stage = tempfile::Builder::new()
        .prefix(".notentica-stage-")
        .tempdir_in(directory)
        .map_err(io)?;
    extract_portable(package, stage.path())?;
    let backup = tempfile::Builder::new()
        .prefix(".notentica-rollback-")
        .tempdir_in(directory)
        .map_err(io)?
        .keep();
    for name in CONTENTS.iter().copied().chain(["Notentica.exe"]) {
        let path = directory.join(name);
        if path
            .symlink_metadata()
            .is_ok_and(|m| m.file_type().is_symlink())
        {
            return Err("Файлы программы не должны быть символическими ссылками.".into());
        }
    }
    fs::copy(
        directory.join("Notentica.exe"),
        backup.join("Notentica.exe"),
    )
    .map_err(io)?;
    OpenOptions::new()
        .write(true)
        .open(backup.join("Notentica.exe"))
        .map_err(io)?
        .sync_all()
        .map_err(io)?;
    let mut changed = Vec::new();
    let mut exe_changed = false;
    let result: Result<()> = (|| {
        for name in CONTENTS {
            let old = directory.join(name);
            let existed = old.exists();
            if existed {
                fs::rename(&old, backup.join(name)).map_err(io)?;
            }
            changed.push((*name, existed));
            fs::rename(stage.path().join(name), &old).map_err(io)?;
        }
        replace_file(
            &stage.path().join("Notentica.exe"),
            &directory.join("Notentica.exe"),
        )?;
        exe_changed = true;
        restart()?;
        Ok(())
    })();
    if let Err(e) = result {
        let mut rollback_error = None;
        if exe_changed {
            if let Err(err) = replace_file(
                &backup.join("Notentica.exe"),
                &directory.join("Notentica.exe"),
            ) {
                rollback_error = Some(err)
            }
        }
        for (name, existed) in changed.into_iter().rev() {
            let p = directory.join(name);
            if p.is_dir() {
                let _ = fs::remove_dir_all(&p);
            } else {
                let _ = fs::remove_file(&p);
            }
            if existed {
                if let Err(err) = fs::rename(backup.join(name), &p) {
                    rollback_error = Some(io(err));
                }
            }
        }
        return Err(match rollback_error {
            Some(r) => format!(
                "{e} Не удалось полностью вернуть файлы: {r}. Копия программы: {}",
                backup.display()
            ),
            None => format!("{e} Предыдущая версия программы сохранена."),
        });
    }
    Ok(backup)
}
