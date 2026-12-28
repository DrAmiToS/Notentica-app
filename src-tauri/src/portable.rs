//! A marker next to the executable opts into a self-contained profile.
use std::path::{Path,PathBuf};
pub fn data_root(executable:&Path,explicit_data:bool)->Option<PathBuf>{
    if explicit_data{return None}
    let directory=executable.parent()?;
    directory.join("notentica.portable").is_file().then(||directory.join("data"))
}
#[cfg(test)] mod tests{
    #[test] fn marker_is_executable_relative_and_explicit_profile_wins(){
        let root=std::env::temp_dir().join(format!("notentica-portable-{}",crate::library::stamp()));
        std::fs::create_dir_all(&root).unwrap();let exe=root.join("Notentica.exe");
        assert_eq!(super::data_root(&exe,false),None);
        std::fs::write(root.join("notentica.portable"),b"").unwrap();
        assert_eq!(super::data_root(&exe,false),Some(root.join("data")));
        assert_eq!(super::data_root(&exe,true),None);
        std::fs::remove_dir_all(root).unwrap();
    }
}
