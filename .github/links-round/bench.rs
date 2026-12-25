
// Put at the end of fsops.rs, of this branch and of the one before it: a world of 2,500 files listed and read whole,
// by the functions the commands call.
#[cfg(test)]
mod links_bench {
    use super::*;
    #[test]
    #[ignore]
    fn a_world_of_2500_files() {
        let d = std::env::temp_dir().join("ow-links-bench");
        let types = ["character", "creature", "location", "event", "object"];
        if !d.exists() {
            for (i, t) in (0..2500).map(|i| (i, types[i % 5])) {
                let at = d.join("elements").join(t);
                fs::create_dir_all(&at).unwrap();
                fs::write(at.join(format!("an-element-{i:04}--{i:032x}.json")), vec![b'x'; 1500]).unwrap();
            }
        }
        let data = std::env::temp_dir().join(format!("ow-links-bench-data-{}", std::process::id()));
        let mut store = Store::open(data.clone(), Guard::default());
        let t = store.add_grant(fs::canonicalize(&d).unwrap(), GrantKind::Directory, false).unwrap();
        let f = Fs::new(store, StagingJournal::new(&data));
        let once = || {
            let from = Instant::now();
            let elements = child(&f, &t, "elements".into(), "directory", false).unwrap().token;
            let files: Vec<String> = types.iter().flat_map(|t| list(&f, &child(&f, &elements, (*t).into(), "directory", false).unwrap().token).unwrap()).map(|e| e.token).collect();
            let listed = from.elapsed().as_micros();
            assert_eq!(files.len(), 2500);
            let from = Instant::now();
            for t in &files {
                let mut b = vec![];
                read_onto(&f.asked(t).unwrap().on_disk().unwrap().0, &mut b, || false).unwrap();
                assert_eq!(b.len(), 1500);
            }
            let alone = from.elapsed().as_micros();
            let from = Instant::now();
            for some in files.chunks(256) {
                let asked: Vec<Asked> = some.iter().map(|t| f.asked(t).unwrap()).collect();
                let rows = read_many(asked.len(), move |i| Ok((asked[i].on_disk().map_err(Row::Failed)?.0, None)), 1 << 30, Duration::from_secs(20), Duration::from_secs(20));
                assert!(rows.iter().all(|r| matches!(r, Row::Read(..))));
            }
            let many = from.elapsed().as_micros();
            // each file looked up by its name, as a save does first
            let from = Instant::now();
            for t in &files {
                stat(&f, t).unwrap();
            }
            (listed, alone, many, from.elapsed().as_micros())
        };
        once();
        let (l, a, m, s) = once();
        println!("BENCH listed {l} read-alone {a} read-many {m} stat {s}");
        let _ = fs::remove_dir_all(&data);
    }
}
