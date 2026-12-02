use textdiff::{diff, FileDiff, Mode, Options, Row};

pub fn units(text: &str, mode: Mode) -> Vec<String> {
    match mode {
        Mode::Code => {
            let mut lines: Vec<String> = text
                .split_inclusive('\n')
                .map(|l| {
                    let l = l.strip_suffix('\n').unwrap_or(l);
                    l.strip_suffix('\r').unwrap_or(l).to_string()
                })
                .collect();
            if text.is_empty() {
                lines.clear();
            }
            lines
        }
        Mode::Prose => {
            let mut out = Vec::new();
            let mut words: Vec<&str> = Vec::new();
            for line in text.split('\n') {
                let blank = line.trim().is_empty();
                if (blank || textdiff::starts_block(line)) && !words.is_empty() {
                    out.push(words.join(" "));
                    words.clear();
                }
                if !blank {
                    words.extend(line.split_whitespace());
                }
            }
            if !words.is_empty() {
                out.push(words.join(" "));
            }
            out
        }
    }
}

/// Every property a renderer relies on; returns what broke instead of panicking so a corpus run
/// can report every failing file.
pub fn violations(before: &str, after: &str, options: &Options, d: &FileDiff) -> Vec<String> {
    let mut out = Vec::new();
    let old_units = units(before, options.mode);
    let new_units = units(after, options.mode);

    let (mut old_seen, mut new_seen) = (Vec::new(), Vec::new());
    let (mut next_old, mut next_new) = (1u32, 1u32);
    let (mut added, mut removed) = (0u32, 0u32);
    for (i, row) in d.rows.iter().enumerate() {
        match row {
            Row::Same { old, new, text } => {
                if *old != next_old || *new != next_new {
                    out.push(format!(
                        "row {i}: same {old}/{new}, expected {next_old}/{next_new}"
                    ));
                }
                old_seen.push(text.clone());
                new_seen.push(text.clone());
                next_old = old + 1;
                next_new = new + 1;
            }
            Row::Removed { old, text, marks } => {
                if *old != next_old {
                    out.push(format!("row {i}: removed {old}, expected {next_old}"));
                }
                check_marks(&mut out, i, text, marks);
                old_seen.push(text.clone());
                next_old = old + 1;
                removed += 1;
            }
            Row::Added { new, text, marks } => {
                if *new != next_new {
                    out.push(format!("row {i}: added {new}, expected {next_new}"));
                }
                check_marks(&mut out, i, text, marks);
                new_seen.push(text.clone());
                next_new = new + 1;
                added += 1;
            }
            Row::Fold { old, new, count } => {
                if *old != next_old || *new != next_new || *count == 0 {
                    out.push(format!(
                        "row {i}: fold {old}/{new}×{count}, expected {next_old}/{next_new}"
                    ));
                }
                for k in 0..*count {
                    let o = old_units.get((old + k - 1) as usize);
                    let n = new_units.get((new + k - 1) as usize);
                    if o.is_none() || o != n {
                        out.push(format!(
                            "row {i}: fold hides a line that differs ({})",
                            old + k
                        ));
                        break;
                    }
                    old_seen.push(o.cloned().unwrap_or_default());
                    new_seen.push(n.cloned().unwrap_or_default());
                }
                next_old = old + count;
                next_new = new + count;
            }
        }
    }
    if old_seen != old_units {
        out.push(format!(
            "before not rebuilt: {} units seen, {} expected",
            old_seen.len(),
            old_units.len()
        ));
    }
    if new_seen != new_units {
        out.push(format!(
            "after not rebuilt: {} units seen, {} expected",
            new_seen.len(),
            new_units.len()
        ));
    }
    if (d.added, d.removed) != (added, removed) {
        out.push(format!(
            "counts +{} -{} but rows +{added} -{removed}",
            d.added, d.removed
        ));
    }
    if before == after && (added, removed) != (0, 0) {
        out.push("identical texts show changes".into());
    }
    out
}

fn check_marks(out: &mut Vec<String>, row: usize, text: &str, marks: &[textdiff::Utf16Span]) {
    let units: Vec<u16> = text.encode_utf16().collect();
    let mut last = 0;
    for m in marks {
        if m.from >= m.to || m.to as usize > units.len() || m.from < last {
            out.push(format!(
                "row {row}: mark {}..{} out of order or bounds ({} units)",
                m.from,
                m.to,
                units.len()
            ));
            return;
        }
        match String::from_utf16(&units[m.from as usize..m.to as usize]) {
            Ok(s) if s.trim().is_empty() => {
                out.push(format!("row {row}: blank mark {}..{}", m.from, m.to))
            }
            Ok(s) if s != s.trim() => {
                out.push(format!("row {row}: mark {s:?} starts or ends with a space"))
            }
            Ok(_) => {}
            Err(_) => out.push(format!(
                "row {row}: mark {}..{} splits a character",
                m.from, m.to
            )),
        }
        last = m.to;
    }
}

pub fn assert_sound(before: &str, after: &str, options: &Options) -> FileDiff {
    let d = diff(before, after, options);
    let broken = violations(before, after, options, &d);
    assert!(
        broken.is_empty(),
        "{broken:#?}\nbefore: {before:?}\nafter: {after:?}\noptions: {options:?}"
    );
    d
}
