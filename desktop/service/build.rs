// Embeds the application manifest (Common Controls 6 for the system's task dialogs, spec §2i,
// §2j; the ordinary-user execution level), and points the program at the tool layer's list as the
// build took it (`npm run build:*` writes out/gen/lists.json first; spec §2e).
fn main() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let manifest = dir.join("src").join("win").join("app.manifest");
    println!("cargo:rerun-if-changed={}", manifest.display());
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc")
    {
        println!("cargo:rustc-link-arg-bins=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg-bins=/MANIFESTINPUT:{}", manifest.display());
        println!("cargo:rustc-link-arg-bins=/MANIFESTUAC:NO");
        // the program's icon (the owner's runs, O-N1): the packet's tray-on.ico as icon group 1, so the
        // file and the task dialogs show the globe; a .res written here, which the linker takes as is
        let ico_path = dir.join("icons").join("tray-on.ico");
        println!("cargo:rerun-if-changed={}", ico_path.display());
        let ico = std::fs::read(&ico_path).expect("icons/tray-on.ico");
        let res = std::path::PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("icon.res");
        std::fs::write(&res, icon_res(&ico)).expect("icon.res");
        println!("cargo:rustc-link-arg-bin=onlyworlds-service={}", res.display());
    }
    // the version the desktop's build gives the app (bundle job §2c): a change of it builds again
    println!("cargo:rerun-if-env-changed=OW_SERVICE_VERSION");
    println!("cargo:rerun-if-env-changed=OW_LISTS_JSON");
    let lists = std::env::var("OW_LISTS_JSON")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| dir.join("out").join("gen").join("lists.json"));
    if !lists.exists() {
        panic!("{} is missing: run `npm run build:test` (or `node scripts/gen-lists.mjs`) first", lists.display());
    }
    println!("cargo:rerun-if-changed={}", lists.display());
    println!("cargo:rustc-env=OW_LISTS_JSON={}", lists.display());
}

/// A compiled resource file (.res) holding one icon group (id 1, `RT_GROUP_ICON`) and its images
/// (ids 1.., `RT_ICON`), made from an .ico file's bytes.
fn icon_res(ico: &[u8]) -> Vec<u8> {
    fn entry(out: &mut Vec<u8>, ty: u16, id: u16, flags: u16, data: &[u8]) {
        out.extend_from_slice(&(data.len() as u32).to_le_bytes()); // DataSize
        out.extend_from_slice(&32u32.to_le_bytes()); // HeaderSize
        out.extend_from_slice(&[0xFF, 0xFF]);
        out.extend_from_slice(&ty.to_le_bytes());
        out.extend_from_slice(&[0xFF, 0xFF]);
        out.extend_from_slice(&id.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes()); // DataVersion
        out.extend_from_slice(&flags.to_le_bytes()); // MemoryFlags
        out.extend_from_slice(&0x0409u16.to_le_bytes()); // LanguageId
        out.extend_from_slice(&0u32.to_le_bytes()); // Version
        out.extend_from_slice(&0u32.to_le_bytes()); // Characteristics
        out.extend_from_slice(data);
        while out.len() % 4 != 0 {
            out.push(0);
        }
    }
    assert!(ico.len() >= 6 && ico[2] == 1 && ico[3] == 0, "not an .ico");
    let count = u16::from_le_bytes([ico[4], ico[5]]) as usize;
    let mut out = Vec::new();
    entry(&mut out, 0, 0, 0, &[]); // the empty entry every .res starts with
    let mut group = vec![0, 0, 1, 0];
    group.extend_from_slice(&(count as u16).to_le_bytes());
    for i in 0..count {
        let e = &ico[6 + i * 16..6 + i * 16 + 16];
        let len = u32::from_le_bytes([e[8], e[9], e[10], e[11]]) as usize;
        let off = u32::from_le_bytes([e[12], e[13], e[14], e[15]]) as usize;
        let id = (i + 1) as u16;
        entry(&mut out, 3, id, 0x1010, &ico[off..off + len]);
        group.extend_from_slice(&e[..12]);
        group.extend_from_slice(&id.to_le_bytes());
    }
    entry(&mut out, 14, 1, 0x1030, &group);
    out
}
