use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use ed25519_dalek::{Signer, SigningKey};
use std::collections::BTreeMap;
use zip::write::SimpleFileOptions;
fn signed(m: &manifest::Manifest) -> (Envelope, String) {
    // Public, synthetic test key; never used by release builds.
    let key = SigningKey::from_bytes(&[7; 32]);
    let bytes = serde_json::to_vec(m).unwrap();
    (
        Envelope {
            payload: STANDARD.encode(&bytes),
            signature: STANDARD.encode(key.sign(&bytes).to_bytes()),
        },
        STANDARD.encode(key.verifying_key().to_bytes()),
    )
}
fn manifest() -> manifest::Manifest {
    let mode = Mode::WindowsPortable;
    let a = Asset {
        url: format!(
            "https://github.com/DrAmiToS/Notentica-app/releases/download/v0.8.0/{}",
            mode.name()
        ),
        size: 3,
        sha256: format!("{:x}", Sha256::digest(b"new")),
    };
    manifest::Manifest {
        schema: 1,
        version: "0.8.0".into(),
        notes: "Тестовый выпуск".into(),
        platforms: BTreeMap::from([(mode.key().into(), a)]),
    }
}
#[test]
fn signed_metadata_and_payload_integrity() {
    let m = manifest();
    let (mut e, key) = signed(&m);
    assert_eq!(manifest::verify_key(&e, &key).unwrap().version, "0.8.0");
    e.payload = STANDARD.encode(b"changed");
    assert!(manifest::verify_key(&e, &key).is_err());
    let (e, _) = signed(&m);
    assert!(verify(&e).is_err()); // Fixture key is never trusted by the application.
}
#[test]
fn metadata_restricts_package_location_and_version() {
    let mut m = manifest();
    m.platforms.values_mut().next().unwrap().url = "https://example.invalid/app.exe".into();
    let (e, k) = signed(&m);
    assert!(manifest::verify_key(&e, &k).is_err());
    assert!(version("0.8.0-beta.1").is_err());
    assert!(version("0.8.0+build").is_err());
    assert!(version("../0.8.0").is_err());
    assert!(version("0.10.0").unwrap() > version("0.9.9").unwrap());
}
#[test]
fn corrupt_or_truncated_package_is_rejected() {
    let t = tempfile::tempdir().unwrap();
    let p = t.path().join("package");
    let m = manifest();
    let a = asset(&m, Mode::WindowsPortable).unwrap();
    fs::write(&p, b"new").unwrap();
    assert!(verify_file(&p, a).is_ok());
    fs::write(&p, b"bad").unwrap();
    assert!(verify_file(&p, a).is_err());
    fs::write(&p, b"ne").unwrap();
    assert!(verify_file(&p, a).is_err());
}
#[test]
fn other_window_prevents_exclusive_installation() {
    let t = tempfile::tempdir().unwrap();
    let mut first = lease::Lease::shared(t.path()).unwrap();
    let second = lease::Lease::shared(t.path()).unwrap();
    assert!(first.reserve().is_err());
    drop(second);
    first.reserve().unwrap();
    first.release();
    let _second = lease::Lease::shared(t.path()).unwrap();
}
fn portable_zip(path: &Path, extra: Option<&str>) {
    let mut z = zip::ZipWriter::new(File::create(path).unwrap());
    for (name, data) in [
        ("Notentica.exe", "new"),
        ("notentica.portable", ""),
        ("LICENSE", "license"),
        ("README.md", "new readme"),
        ("THIRD_PARTY_NOTICES.md", "notices"),
        ("licenses/dependencies.json", "{}"),
    ] {
        z.start_file(format!("Notentica/{name}"), SimpleFileOptions::default())
            .unwrap();
        z.write_all(data.as_bytes()).unwrap();
    }
    if let Some(name) = extra {
        z.start_file(format!("Notentica/{name}"), SimpleFileOptions::default())
            .unwrap();
        z.write_all(b"bad").unwrap();
    }
    z.finish().unwrap();
}
fn old_app(dir: &Path) {
    fs::create_dir_all(dir.join("data")).unwrap();
    fs::write(dir.join("Notentica.exe"), b"old").unwrap();
    fs::write(dir.join("README.md"), b"old readme").unwrap();
    fs::write(dir.join("notentica.portable"), b"").unwrap();
    fs::write(dir.join("data/notes.sqlite"), b"private notes").unwrap();
}
#[test]
fn portable_replacement_preserves_data_and_rolls_back_restart_failure() {
    let t = tempfile::tempdir().unwrap();
    let app = t.path().join("app");
    old_app(&app);
    let zip = t.path().join("update.zip");
    portable_zip(&zip, None);
    assert!(install::portable_replace(&zip, &app, || Err("Restart failed".into())).is_err());
    assert_eq!(fs::read(app.join("Notentica.exe")).unwrap(), b"old");
    assert_eq!(fs::read(app.join("README.md")).unwrap(), b"old readme");
    install::portable_replace(&zip, &app, || Ok(())).unwrap();
    assert_eq!(fs::read(app.join("Notentica.exe")).unwrap(), b"new");
    assert_eq!(
        fs::read(app.join("data/notes.sqlite")).unwrap(),
        b"private notes"
    );
    assert!(app.join("notentica.portable").is_file());
}
#[test]
fn portable_cannot_write_profile_or_parent_paths() {
    for name in [
        "data/notes.sqlite",
        "../escape",
        "licenses/../../escape",
        "NOTENTICA.exe",
    ] {
        let t = tempfile::tempdir().unwrap();
        let app = t.path().join("app");
        old_app(&app);
        let zip = t.path().join("update.zip");
        portable_zip(&zip, Some(name));
        assert!(install::portable_replace(&zip, &app, || Ok(())).is_err());
        assert_eq!(fs::read(app.join("Notentica.exe")).unwrap(), b"old");
        assert_eq!(
            fs::read(app.join("data/notes.sqlite")).unwrap(),
            b"private notes"
        );
    }
}
#[test]
fn preferences_persist_and_invalid_metadata_does_not_enable_updates() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("profile");
    let (e, _) = signed(&manifest());
    let state = Persistent {
        skipped: Some("0.8.0".into()),
        available: Some(e),
        ..Default::default()
    };
    write_json(&root.join("updates/state.json"), &state).unwrap();
    let u = Updates::new(&root, t.path(), &t.path().join("test.exe"), false, true).unwrap();
    assert!(!u.status().supported);
    assert!(u.status().version.is_none());
    assert_eq!(
        u.inner.lock().unwrap().state.skipped.as_deref(),
        Some("0.8.0")
    );
    assert!(u.status().error.is_some());
}

#[test]
fn cache_cleanup_preserves_unrelated_files() {
    let t = tempfile::tempdir().unwrap();
    let u = Updates::new(t.path(), t.path(), &t.path().join("test.exe"), false, true).unwrap();
    fs::create_dir_all(&u.root).unwrap();
    fs::write(u.root.join("0.6.2-windows-x64-portable.pkg"), b"old").unwrap();
    fs::write(u.root.join("keep.txt"), b"keep").unwrap();
    fs::create_dir_all(u.root.join("helper-unknown")).unwrap();
    u.clean_cache();
    assert!(!u.root.join("0.6.2-windows-x64-portable.pkg").exists());
    assert!(u.root.join("keep.txt").is_file());
    assert!(u.root.join("helper-unknown").is_dir());
}

#[test]
fn installation_failure_survives_restart_and_network_status() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("profile");
    write_json(
        &root.join("updates/result.json"),
        &install::Receipt {
            success: false,
            error: Some("Installation failed".into()),
        },
    )
    .unwrap();
    let make = || Updates::new(&root, t.path(), &t.path().join("test.exe"), false, true).unwrap();
    let u = make();
    u.inner.lock().unwrap().error = Some("Network failed".into());
    assert_eq!(u.status().error.as_deref(), Some("Installation failed"));
    drop(u);
    let u = make();
    assert_eq!(u.status().error.as_deref(), Some("Installation failed"));
    assert!(!root.join("updates/result.json").exists());
}

#[test]
fn network_failures_explain_status_and_timeout_without_request_url() {
    use std::net::TcpListener;
    for timeout in [false, true] {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = server.local_addr().unwrap();
        let worker = std::thread::spawn(move || {
            let (mut stream, _) = server.accept().unwrap();
            let mut request = [0; 2048];
            stream.read(&mut request).unwrap();
            if timeout {
                std::thread::sleep(Duration::from_millis(300));
            } else {
                stream.write_all(b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
            }
        });
        let error = reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(Duration::from_millis(if timeout { 100 } else { 2000 }))
            .build().unwrap()
            .get(format!("http://{address}/?private=test-only"))
            .send().and_then(|r| r.error_for_status()).unwrap_err();
        let message = network_error(error);
        assert!(message.contains(if timeout { "не ответил вовремя" } else { "HTTP 503" }));
        assert!(!message.contains("private"));
        worker.join().unwrap();
    }
}
