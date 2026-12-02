//! cargo run --release --example corpus -- <commits per repo> <repo>...

#[allow(dead_code)]
#[path = "../tests/support/mod.rs"]
mod support;

use std::collections::BTreeMap;
use std::path::Path;
use std::process::Command;
use std::time::{Duration, Instant};

use textdiff::{diff, Mode, Options};

const MAX_BYTES: usize = 2 << 20;
const PROSE: &[&str] = &["md", "mdx", "txt", "tex", "rst", "adoc", "org", "html"];

#[derive(Default)]
struct Tally {
    files: usize,
    lines: usize,
    broken: usize,
    count_mismatch: usize,
    slowest: Duration,
    total: Duration,
}

fn git(repo: &Path, args: &[&str]) -> Option<Vec<u8>> {
    let out = Command::new("git")
        .arg("-C")
        .arg(repo)
        .args(args)
        .output()
        .ok()?;
    out.status.success().then_some(out.stdout)
}

fn main() {
    let mut args = std::env::args().skip(1);
    let per_repo: usize = args.next().and_then(|n| n.parse().ok()).unwrap_or(200);
    let repos: Vec<String> = args.collect();
    let mut by_ext: BTreeMap<String, Tally> = BTreeMap::new();
    let mut failures = Vec::new();

    for repo in &repos {
        let repo = Path::new(repo);
        let Some(log) = git(
            repo,
            &[
                "log",
                "--no-merges",
                "--format=%H",
                "-n",
                &per_repo.to_string(),
            ],
        ) else {
            eprintln!("skip {}: not a repository", repo.display());
            continue;
        };
        for commit in String::from_utf8_lossy(&log).lines() {
            let parent = format!("{commit}^");
            let Some(stat) = git(
                repo,
                &[
                    "diff",
                    "--histogram",
                    "--numstat",
                    "--no-renames",
                    &parent,
                    commit,
                ],
            ) else {
                continue;
            };
            for line in String::from_utf8_lossy(&stat).lines() {
                let mut fields = line.splitn(3, '\t');
                let (Some(add), Some(del), Some(path)) =
                    (fields.next(), fields.next(), fields.next())
                else {
                    continue;
                };
                let (Ok(git_add), Ok(git_del)) = (add.parse::<u32>(), del.parse::<u32>()) else {
                    continue;
                };
                let read = |rev: &str| -> Option<String> {
                    let bytes = git(repo, &["show", &format!("{rev}:{path}")]).unwrap_or_default();
                    (bytes.len() <= MAX_BYTES)
                        .then(|| String::from_utf8(bytes).ok())
                        .flatten()
                };
                let (Some(before), Some(after)) = (read(&parent), read(commit)) else {
                    continue;
                };
                let ext = Path::new(path)
                    .extension()
                    .map(|e| e.to_string_lossy().to_lowercase())
                    .unwrap_or_else(|| "(none)".into());
                let mut modes = vec![Mode::Code];
                if PROSE.contains(&ext.as_str()) {
                    modes.push(Mode::Prose);
                }
                for mode in modes {
                    for context in [None, Some(3)] {
                        let options = Options {
                            mode,
                            context,
                            ..Options::default()
                        };
                        let started = Instant::now();
                        let d = diff(&before, &after, &options);
                        let took = started.elapsed();
                        let broken = support::violations(&before, &after, &options, &d);
                        let key = if mode == Mode::Prose {
                            format!("{ext} (prose)")
                        } else {
                            ext.clone()
                        };
                        let tally = by_ext.entry(key).or_default();
                        if context.is_none() {
                            tally.files += 1;
                            tally.lines += before.lines().count().max(after.lines().count());
                            tally.total += took;
                            tally.slowest = tally.slowest.max(took);
                            if mode == Mode::Code && (d.added, d.removed) != (git_add, git_del) {
                                tally.count_mismatch += 1;
                            }
                        }
                        if !broken.is_empty() {
                            tally.broken += 1;
                            failures.push(format!(
                                "{}:{commit:.10}:{path} {mode:?} {context:?}: {}",
                                repo.display(),
                                broken.join("; ")
                            ));
                        }
                    }
                }
            }
        }
    }

    let mut files = 0;
    let mut broken = 0;
    println!(
        "{:<16} {:>6} {:>9} {:>7} {:>11} {:>10} {:>10}",
        "type", "files", "lines", "broken", "≠ git +/-", "total ms", "worst ms"
    );
    for (ext, t) in &by_ext {
        files += t.files;
        broken += t.broken;
        println!(
            "{:<16} {:>6} {:>9} {:>7} {:>11} {:>10.1} {:>10.2}",
            ext,
            t.files,
            t.lines,
            t.broken,
            t.count_mismatch,
            t.total.as_secs_f64() * 1000.0,
            t.slowest.as_secs_f64() * 1000.0
        );
    }
    println!("\n{files} file diffs, {broken} broken");
    for failure in failures.iter().take(30) {
        println!("BROKEN {failure}");
    }
    if broken > 0 {
        std::process::exit(1);
    }
}
