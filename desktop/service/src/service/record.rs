//! The record (spec §2k, §8.7): in memory, the newest 5,000 lines for each held world and the
//! newest 5,000 that belong to no world, numbered in one sequence from 1 at each start.

use serde_json::{json, Map, Value};
use std::collections::{HashMap, VecDeque};

pub const KEEP: usize = 5000;

#[derive(Default)]
pub struct Record {
    next: u64,
    none: VecDeque<Map<String, Value>>,
    worlds: HashMap<u64, VecDeque<Map<String, Value>>>,
}

fn n_of(l: &Map<String, Value>) -> u64 {
    l.get("n").and_then(Value::as_u64).unwrap_or(0)
}

impl Record {
    pub fn last(&self) -> u64 {
        self.next
    }

    /// Adds a line; `wkey` is the world's internal key (None: no world). Returns the line whole.
    pub fn add(&mut self, wkey: Option<u64>, world_id: Option<&str>, kind: &str, fields: Value) -> Map<String, Value> {
        self.next += 1;
        let mut l = Map::new();
        l.insert("n".into(), json!(self.next));
        l.insert("at".into(), json!(crate::util::now_iso()));
        l.insert("world".into(), world_id.map(|s| json!(s)).unwrap_or(Value::Null));
        l.insert("kind".into(), json!(kind));
        if let Value::Object(f) = fields {
            for (k, v) in f {
                l.insert(k, v);
            }
        }
        let q = match wkey {
            Some(k) => self.worlds.entry(k).or_default(),
            None => &mut self.none,
        };
        q.push_back(l.clone());
        while q.len() > KEEP {
            q.pop_front();
        }
        l
    }

    /// Changes a line under its own number; returns it whole when it is still kept.
    pub fn update(&mut self, wkey: Option<u64>, n: u64, f: impl FnOnce(&mut Map<String, Value>)) -> Option<Map<String, Value>> {
        let q = match wkey {
            Some(k) => self.worlds.get_mut(&k)?,
            None => &mut self.none,
        };
        let i = q.binary_search_by_key(&n, n_of).ok()?;
        f(&mut q[i]);
        Some(q[i].clone())
    }

    pub fn get(&self, wkey: Option<u64>, n: u64) -> Option<&Map<String, Value>> {
        let q = match wkey {
            Some(k) => self.worlds.get(&k)?,
            None => &self.none,
        };
        q.binary_search_by_key(&n, n_of).ok().map(|i| &q[i])
    }

    /// A world's lines are dropped (a world dropped, or its id changed).
    pub fn drop_world(&mut self, wkey: u64) {
        self.worlds.remove(&wkey);
    }

    /// Newest first: a world's lines and the no-world lines, or the no-world lines alone.
    pub fn read(&self, wkey: Option<u64>, before: Option<u64>, limit: usize) -> (Vec<Map<String, Value>>, bool) {
        let empty = VecDeque::new();
        let w = match wkey {
            Some(k) => self.worlds.get(&k).unwrap_or(&empty),
            None => &empty,
        };
        let below = |q: &VecDeque<Map<String, Value>>| match before {
            Some(b) => q.partition_point(|l| n_of(l) < b),
            None => q.len(),
        };
        let (mut i, mut j) = (below(w), below(&self.none));
        let mut out = Vec::new();
        while out.len() < limit && (i > 0 || j > 0) {
            let take_w = match (i > 0, j > 0) {
                (true, true) => n_of(&w[i - 1]) > n_of(&self.none[j - 1]),
                (true, false) => true,
                _ => false,
            };
            if take_w {
                i -= 1;
                out.push(w[i].clone());
            } else {
                j -= 1;
                out.push(self.none[j].clone());
            }
        }
        (out, i > 0 || j > 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn merge_newest_first() {
        let mut r = Record::default();
        r.add(None, None, "connection", json!({}));
        r.add(Some(1), Some("w"), "read", json!({}));
        r.add(None, None, "connection", json!({}));
        r.add(Some(2), Some("x"), "read", json!({}));
        let (l, more) = r.read(Some(1), None, 100);
        assert_eq!(l.iter().map(|l| n_of(l)).collect::<Vec<_>>(), vec![3, 2, 1]);
        assert!(!more);
        let (l, more) = r.read(Some(1), Some(3), 1);
        assert_eq!(n_of(&l[0]), 2);
        assert!(more);
        let (l, _) = r.read(None, None, 100);
        assert_eq!(l.len(), 2);
        assert!(r.update(Some(2), 4, |l| { l.insert("x".into(), json!(1)); }).is_some());
    }
    #[test]
    fn keeps_5000() {
        let mut r = Record::default();
        for _ in 0..5005 {
            r.add(None, None, "connection", json!({}));
        }
        let (l, more) = r.read(None, None, 500);
        assert_eq!(n_of(&l[0]), 5005);
        assert!(more);
        assert!(r.get(None, 5).is_none());
        assert!(r.get(None, 6).is_some());
    }
}

impl Record {
    /// A world's lines move to another key (a missing world's place taken, §2d).
    pub fn rekey(&mut self, from: u64, to: u64) {
        if let Some(q) = self.worlds.remove(&from) {
            let mine = self.worlds.remove(&to).unwrap_or_default();
            let mut all: Vec<_> = q.into_iter().chain(mine).collect();
            all.sort_by_key(|l| l.get("n").and_then(serde_json::Value::as_u64).unwrap_or(0));
            self.worlds.insert(to, all.into_iter().collect());
        }
    }
}
