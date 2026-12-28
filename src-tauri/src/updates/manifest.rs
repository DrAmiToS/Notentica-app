use base64::{engine::general_purpose::STANDARD, Engine};
use ed25519_dalek::{Signature, VerifyingKey};
use semver::Version;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const ENDPOINT: &str =
    "https://github.com/DrAmiToS/Notentica-app/releases/latest/download/Notentica-update.json";
pub const MAX_MANIFEST: u64 = 512 * 1024;
pub const MAX_PACKAGE: u64 = 128 * 1024 * 1024;
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Mode {
    WindowsSetup,
    WindowsPortable,
    LinuxDeb,
    Unsupported,
}
impl Mode {
    pub fn key(self) -> &'static str {
        match self {
            Self::WindowsSetup => "windows-x64-nsis",
            Self::WindowsPortable => "windows-x64-portable",
            Self::LinuxDeb => "linux-x64-deb",
            Self::Unsupported => "unsupported",
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Self::WindowsSetup => "Notentica-windows-x64-setup.exe",
            Self::WindowsPortable => "Notentica-windows-x64-portable.zip",
            Self::LinuxDeb => "Notentica-linux-x64.deb",
            Self::Unsupported => "",
        }
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Envelope {
    pub payload: String,
    pub signature: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Asset {
    pub url: String,
    pub size: u64,
    pub sha256: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    pub schema: u32,
    pub version: String,
    pub notes: String,
    pub platforms: BTreeMap<String, Asset>,
}
pub fn version(s: &str) -> Result<Version, String> {
    let v = Version::parse(s).map_err(|_| "Некорректная версия обновления.")?;
    if !v.pre.is_empty() || !v.build.is_empty() || v.to_string() != s {
        return Err("Требуется обычная версия выпуска.".into());
    }
    Ok(v)
}
pub fn verify(envelope: &Envelope) -> Result<Manifest, String> {
    verify_key(envelope, include_str!("../../update-public-key.txt").trim())
}
pub(super) fn verify_key(envelope: &Envelope, key: &str) -> Result<Manifest, String> {
    if envelope.payload.len() > MAX_MANIFEST as usize || envelope.signature.len() > 128 {
        return Err("Описание обновления слишком велико.".into());
    }
    let bytes = STANDARD
        .decode(&envelope.payload)
        .map_err(|_| "Повреждено описание обновления.")?;
    let signature = STANDARD
        .decode(&envelope.signature)
        .map_err(|_| "Некорректная подпись обновления.")?;
    let key: [u8; 32] = STANDARD
        .decode(key)
        .map_err(|_| "Некорректный ключ обновлений.")?
        .try_into()
        .map_err(|_| "Некорректный ключ обновлений.")?;
    let key = VerifyingKey::from_bytes(&key).map_err(|_| "Некорректный ключ обновлений.")?;
    let signature = Signature::try_from(signature.as_slice())
        .map_err(|_| "Некорректная подпись обновления.")?;
    key.verify_strict(&bytes, &signature)
        .map_err(|_| "Подпись обновления не подтверждена. Установка запрещена.")?;
    let manifest: Manifest =
        serde_json::from_slice(&bytes).map_err(|_| "Некорректное описание обновления.")?;
    version(&manifest.version)?;
    if manifest.schema != 1
        || manifest.notes.len() > 128 * 1024
        || manifest.platforms.is_empty()
        || manifest.platforms.len() > 3
    {
        return Err("Неподдерживаемое описание обновления.".into());
    }
    for (platform, asset) in &manifest.platforms {
        let mode = [Mode::WindowsSetup, Mode::WindowsPortable, Mode::LinuxDeb]
            .into_iter()
            .find(|m| m.key() == platform)
            .ok_or("Неизвестный пакет обновления.")?;
        let expected = format!(
            "https://github.com/DrAmiToS/Notentica-app/releases/download/v{}/{}",
            manifest.version,
            mode.name()
        );
        if asset.url != expected
            || asset.size == 0
            || asset.size > MAX_PACKAGE
            || asset.sha256.len() != 64
            || !asset
                .sha256
                .bytes()
                .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
        {
            return Err("Некорректные параметры пакета обновления.".into());
        }
    }
    Ok(manifest)
}
pub fn asset(manifest: &Manifest, mode: Mode) -> Result<&Asset, String> {
    manifest
        .platforms
        .get(mode.key())
        .ok_or_else(|| "В этом выпуске нет пакета для вашей установки.".into())
}
