use textdiff::{diff, FileDiff, Mode, Options, Row, Utf16Span};

fn numbered(lines: usize) -> String {
    (1..=lines)
        .map(|i| format!("let line_{i} = {i};\n"))
        .collect()
}

fn changed(rows: &[Row]) -> Vec<&Row> {
    rows.iter()
        .filter(|r| matches!(r, Row::Removed { .. } | Row::Added { .. }))
        .collect()
}

fn marked<'a>(text: &'a str, marks: &[Utf16Span]) -> Vec<&'a str> {
    let units: Vec<u16> = text.encode_utf16().collect();
    marks
        .iter()
        .map(|m| {
            let prefix = String::from_utf16(&units[..m.from as usize]).unwrap().len();
            let span = String::from_utf16(&units[m.from as usize..m.to as usize])
                .unwrap()
                .len();
            &text[prefix..prefix + span]
        })
        .collect()
}

#[test]
fn one_line_in_a_big_file_is_one_line_removed_and_one_added() {
    let before = numbered(2500);
    let after = before.replace("let line_1200 = 1200;", "let line_1200 = 12000;");

    let d = diff(&before, &after, &Options::default());

    assert_eq!((d.added, d.removed), (1, 1));
    let change = changed(&d.rows);
    assert_eq!(change.len(), 2);
    assert!(matches!(change[0], Row::Removed { old: 1200, .. }));
    assert!(matches!(change[1], Row::Added { new: 1200, .. }));
    assert_eq!(d.rows.len(), 2 + 3 + 3 + 2);
}

#[test]
fn unchanged_lines_far_from_a_change_fold() {
    let before = numbered(100);
    let after = before.replace("let line_50 = 50;", "let line_50 = 51;");

    let d = diff(&before, &after, &Options::default());

    assert_eq!(
        d.rows.first(),
        Some(&Row::Fold {
            old: 1,
            new: 1,
            count: 46
        })
    );
    assert_eq!(
        d.rows.last(),
        Some(&Row::Fold {
            old: 54,
            new: 54,
            count: 47
        })
    );
    assert!(matches!(
        d.rows[1],
        Row::Same {
            old: 47,
            new: 47,
            ..
        }
    ));
}

#[test]
fn no_context_keeps_every_line() {
    let before = numbered(20);
    let after = before.replace("let line_10 = 10;", "let line_10 = 0;");

    let d = diff(
        &before,
        &after,
        &Options {
            context: None,
            ..Options::default()
        },
    );

    assert!(!d.rows.iter().any(|r| matches!(r, Row::Fold { .. })));
    assert_eq!(d.rows.len(), 21);
}

#[test]
fn identical_texts_fold_entirely() {
    let text = numbered(30);
    let d = diff(&text, &text, &Options::default());
    assert_eq!(
        d,
        FileDiff {
            added: 0,
            removed: 0,
            rows: vec![Row::Fold {
                old: 1,
                new: 1,
                count: 30
            }]
        }
    );
}

#[test]
fn a_new_file_is_all_added_without_marks() {
    let d = diff("", "a\nb\n", &Options::default());
    assert_eq!((d.added, d.removed), (2, 0));
    assert_eq!(
        d.rows,
        vec![
            Row::Added {
                new: 1,
                text: "a".into(),
                marks: vec![]
            },
            Row::Added {
                new: 2,
                text: "b".into(),
                marks: vec![]
            },
        ]
    );
}

#[test]
fn a_deleted_file_is_all_removed() {
    let d = diff("a\nb\n", "", &Options::default());
    assert_eq!((d.added, d.removed), (0, 2));
    assert!(d.rows.iter().all(|r| matches!(r, Row::Removed { .. })));
}

#[test]
fn the_changed_word_is_marked_on_both_sides() {
    let before = "matches: [\"*://*.youtube.com/*\"],\n";
    let after = "matches: [\"https://*.youtube.com/*\"],\n";

    let d = diff(before, after, &Options::default());

    let Row::Removed { text, marks, .. } = &d.rows[0] else {
        panic!("{:?}", d.rows)
    };
    assert_eq!(marked(text, marks), vec!["*"]);
    let Row::Added { text, marks, .. } = &d.rows[1] else {
        panic!("{:?}", d.rows)
    };
    assert_eq!(marked(text, marks), vec!["https"]);
}

#[test]
fn a_line_rewritten_from_scratch_has_no_marks() {
    let d = diff(
        "const a = compute(input);\n",
        "return render(<Page title=\"x\" />);\n",
        &Options::default(),
    );
    for row in changed(&d.rows) {
        match row {
            Row::Removed { marks, .. } | Row::Added { marks, .. } => assert!(marks.is_empty()),
            _ => unreachable!(),
        }
    }
}

#[test]
fn marks_count_utf16_units() {
    let d = diff(
        "é 😀 le vieux texte\n",
        "é 😀 le neuf texte\n",
        &Options::default(),
    );
    let Row::Added { text, marks, .. } = &d.rows[1] else {
        panic!("{:?}", d.rows)
    };
    assert_eq!(marks, &vec![Utf16Span { from: 8, to: 12 }]);
    assert_eq!(marked(text, marks), vec!["neuf"]);
}

#[test]
fn crlf_endings_are_not_shown_in_the_text() {
    let d = diff("a\r\nb\r\n", "a\r\nc\r\n", &Options::default());
    let texts: Vec<&str> = d
        .rows
        .iter()
        .filter_map(|r| match r {
            Row::Same { text, .. } | Row::Removed { text, .. } | Row::Added { text, .. } => {
                Some(text.as_str())
            }
            Row::Fold { .. } => None,
        })
        .collect();
    assert_eq!(texts, vec!["a", "b", "c"]);
}

#[test]
fn prose_marks_whole_words() {
    let options = Options {
        mode: Mode::Prose,
        context: None,
        ..Options::default()
    };
    let d = diff(
        "Save any YouTube video in one click.\n",
        "Save any YouTube video, article or podcast in one click.\n",
        &options,
    );
    let Row::Added { text, marks, .. } = &d.rows[1] else {
        panic!("{:?}", d.rows)
    };
    assert_eq!(marked(text, marks), vec![", article or podcast"]);
}

#[test]
fn too_many_words_skip_the_marks_but_keep_the_lines() {
    let before = numbered(50);
    let after = before.replace(" = ", " := ");
    let options = Options {
        max_mark_tokens: 10,
        ..Options::default()
    };
    let d = diff(&before, &after, &options);
    assert_eq!((d.added, d.removed), (50, 50));
    for row in changed(&d.rows) {
        match row {
            Row::Removed { marks, .. } | Row::Added { marks, .. } => assert!(marks.is_empty()),
            _ => unreachable!(),
        }
    }
}

fn prose() -> Options {
    Options {
        mode: Mode::Prose,
        context: None,
        ..Options::default()
    }
}

#[test]
fn prose_ignores_hard_wraps_inside_a_paragraph() {
    let extracted =
        "We measure the effect of the dose\non the response of the cells.\n\nResults follow.\n";
    let reflowed =
        "We measure the effect of the dose on the response of the cells.\n\nResults follow.\n";

    let d = diff(extracted, reflowed, &prose());

    assert_eq!((d.added, d.removed), (0, 0));
    assert_eq!(d.rows.len(), 2);
}

#[test]
fn prose_shows_a_changed_paragraph_with_its_changed_words() {
    let before =
        "Intro.\n\nWe measure the effect of the dose\non the response of the cells.\n\nEnd.\n";
    let after =
        "Intro.\n\nWe measure the effect of the dose\non the growth of the cells.\n\nEnd.\n";

    let d = diff(before, after, &prose());

    assert_eq!((d.added, d.removed), (1, 1));
    let Row::Removed { old, text, marks } = &d.rows[1] else {
        panic!("{:?}", d.rows)
    };
    assert_eq!(*old, 2);
    assert_eq!(marked(text, marks), vec!["response"]);
    let Row::Added { text, marks, .. } = &d.rows[2] else {
        panic!("{:?}", d.rows)
    };
    assert_eq!(
        text,
        "We measure the effect of the dose on the growth of the cells."
    );
    assert_eq!(marked(text, marks), vec!["growth"]);
}

#[test]
fn a_rewritten_paragraph_still_marks_what_changed() {
    let d = diff(
        "Search everything you saved without leaving the page you are on.\nSave any YouTube video in one click.\nSynthiz writes the summary for you.\n",
        "Save any YouTube video, article or podcast in one click and search it from any tab.\nSynthiz writes the summary for you, in your language.\n",
        &prose(),
    );
    let Row::Added { text, marks, .. } = &d.rows[1] else {
        panic!("{:?}", d.rows)
    };
    let changed = marked(text, marks);
    assert!(!changed.is_empty());
    assert!(changed
        .iter()
        .all(|m| !m.contains("Synthiz writes the summary")));
}

#[test]
fn changed_words_separated_by_spaces_form_one_mark() {
    let d = diff(
        "The cells grew fast in the dark room.\n",
        "The cells were measured every hour in the dark room.\n",
        &prose(),
    );
    let Row::Added { text, marks, .. } = &d.rows[1] else {
        panic!("{:?}", d.rows)
    };
    assert_eq!(marked(text, marks), vec!["were measured every hour"]);
}

#[test]
fn prose_keeps_markdown_lists_headings_and_tables_apart() {
    let before =
        "# Rules\n- Keep its words\n  and its tone.\n- Invent no fact.\n1. First\n| a | b |\n";
    let after = "# Rules\n- Keep its words\n  and its tone.\n- Invent no fact or figure.\n1. First\n| a | c |\n";
    let options = Options {
        mode: Mode::Prose,
        ..Options::default()
    };
    let d = diff(before, after, &options);
    assert_eq!((d.added, d.removed), (2, 2));
}
