//! Display sanitization for untrusted text from on-chain data contracts and
//! payment URIs.

/// Maximum length in Unicode scalar values for untrusted on-chain names and
/// notes shown in approval sheets.
pub const MAX_UNTRUSTED_TEXT_CHARS: usize = 64;

/// C0 and C1 controls, DEL, and the Unicode bidirectional marks, embeddings,
/// overrides and isolates.
pub fn is_control_or_bidi(c: char) -> bool {
    c.is_control()
        || matches!(
            c,
            '\u{061C}'
                | '\u{200E}'
                | '\u{200F}'
                | '\u{202A}'..='\u{202E}'
                | '\u{2066}'..='\u{2069}'
        )
}

/// Control characters, Unicode bidi/format characters, and line/paragraph
/// separators that can reorder or disguise untrusted display text.
pub fn is_display_format_control(c: char) -> bool {
    is_control_or_bidi(c)
        || matches!(
            c,
            '\u{00AD}'
                | '\u{180E}'
                | '\u{200B}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{2060}'..='\u{2064}'
                | '\u{206A}'..='\u{206F}'
                | '\u{FEFF}'
                | '\u{FFF9}'..='\u{FFFB}'
                | '\u{E0001}'
                | '\u{E0020}'..='\u{E007F}'
        )
}

/// Rejects empty, overly long (> [`MAX_UNTRUSTED_TEXT_CHARS`]), control, or
/// bidi/format strings from untrusted on-chain text.
pub fn clean_untrusted_text(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().count() > MAX_UNTRUSTED_TEXT_CHARS {
        return None;
    }
    if trimmed.chars().any(is_display_format_control) {
        return None;
    }
    Some(trimmed.to_owned())
}

/// Strips control and Unicode bidi/format characters from untrusted display
/// text, trimming surrounding whitespace. Returns `None` when empty after
/// stripping. When `max_chars` is `Some(n)`, keeps at most `n` Unicode scalar
/// values.
pub fn strip_display_controls(raw: &str, max_chars: Option<usize>) -> Option<String> {
    let filtered: String = raw
        .chars()
        .filter(|&c| !is_display_format_control(c))
        .collect();
    let trimmed = filtered.trim();
    if trimmed.is_empty() {
        return None;
    }
    match max_chars {
        Some(limit) => {
            let truncated: String = trimmed.chars().take(limit).collect();
            let final_trimmed = truncated.trim_end();
            (!final_trimmed.is_empty()).then(|| final_trimmed.to_owned())
        }
        None => Some(trimmed.to_owned()),
    }
}

/// Characters outside [`is_display_format_control`] that draw nothing.
fn is_blank_filler(c: char) -> bool {
    matches!(
        c,
        '\u{034F}'
            | '\u{115F}'
            | '\u{1160}'
            | '\u{17B4}'
            | '\u{17B5}'
            | '\u{2065}'
            | '\u{2800}'
            | '\u{3164}'
            | '\u{FFA0}'
            | '\u{FFF0}'..='\u{FFF8}'
            | '\u{1D173}'..='\u{1D17A}'
            | '\u{E0000}'..='\u{E00FF}'
            | '\u{E01F0}'..='\u{E0FFF}'
    )
}

/// A sign that joins the consonant before it to the next one: a joiner after
/// it picks the letter's form, at the end of a word too.
fn is_virama(c: char) -> bool {
    matches!(
        c,
        '\u{094D}'
            | '\u{09CD}'
            | '\u{0A4D}'
            | '\u{0ACD}'
            | '\u{0B4D}'
            | '\u{0BCD}'
            | '\u{0C4D}'
            | '\u{0CCD}'
            | '\u{0D4D}'
            | '\u{0DCA}'
    )
}

/// The letters that spell a flag's region after U+1F3F4.
fn is_flag_tag(c: char) -> bool {
    matches!(c, '\u{E0020}'..='\u{E007F}')
}

/// `raw` without what cannot be seen: the format controls, the characters
/// that draw nothing, and a shaping mark that no neighbour uses (Persian,
/// the Indic scripts and emoji use them; Latin, Greek and Cyrillic never
/// do).
fn visible(raw: &str) -> String {
    let shaped = |c: char| !(c.is_whitespace() || (c < '\u{0590}' && c.is_alphabetic()));
    let joined = |c: char| shaped(c) && !c.is_ascii();
    let mut chars = (raw.chars())
        .filter(|&c| {
            c.is_whitespace()
                || is_flag_tag(c)
                || !(is_display_format_control(c) || is_blank_filler(c))
        })
        .peekable();
    let mut out = String::with_capacity(raw.len());
    while let Some(c) = chars.next() {
        let before = out.chars().next_back();
        let used = match c {
            // The zero-width non-joiner and joiner.
            '\u{200C}' | '\u{200D}' => {
                before.is_some_and(is_virama)
                    || (before.is_some_and(joined)
                        && chars.peek().is_some_and(|&next| joined(next)))
            }
            // The variation selectors.
            '\u{FE00}'..='\u{FE0F}' | '\u{E0100}'..='\u{E01EF}' => before.is_some_and(shaped),
            '\u{180B}'..='\u{180D}' | '\u{180F}' => before.is_some_and(joined),
            _ if is_flag_tag(c) => before.is_some_and(|b| b == '\u{1F3F4}' || is_flag_tag(b)),
            _ => true,
        };
        if used {
            out.push(c);
        }
    }
    out
}

/// The display name another user chose, as it is shown: one line of what can
/// be seen, without an at sign that starts a word, which only a username
/// carries. `None` when nothing is left.
pub fn profile_name(raw: &str) -> Option<String> {
    let at = |c: char| matches!(c, '@' | '\u{FE6B}' | '\u{FF20}');
    let line = (visible(raw).split_whitespace().collect::<Vec<_>>()).join(" ");
    let mut out = String::with_capacity(line.len());
    let mut chars = (line.trim_start_matches(|c| at(c) || c == ' ').chars()).peekable();
    while let Some(c) = chars.next() {
        let starts_word = !out.chars().next_back().is_some_and(char::is_alphanumeric)
            && chars.peek().is_some_and(|n| *n != ' ');
        if !(at(c) && starts_word) {
            out.push(c);
        }
    }
    let name = out.trim();
    (!name.is_empty()).then(|| name.to_owned())
}

/// The public message another user wrote, as it is shown: what can be seen,
/// its line breaks kept. `None` when nothing is left.
pub fn profile_message(raw: &str) -> Option<String> {
    let text = visible(&raw.replace("\r\n", "\n"));
    let text: String = (text.chars())
        .map(|c| {
            if c != '\n' && c.is_whitespace() {
                ' '
            } else {
                c
            }
        })
        .collect();
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_profile_name_is_one_line_of_visible_text() {
        for (raw, shown) in [
            ("Bob Builder", Some("Bob Builder")),
            ("  Bob\n\tBuilder\u{00A0}\u{2003} ", Some("Bob Builder")),
            ("\u{202E}ecila\u{202C}", Some("ecila")),
            ("al\u{200B}i\u{2060}ce\u{FEFF}", Some("alice")),
            ("al\u{200D}i\u{200C}ce", Some("alice")),
            ("1\u{200D}2", Some("12")),
            ("al\u{FE0F}ice\u{E0101}", Some("alice")),
            ("\u{0430}\u{200D}\u{0431}", Some("\u{0430}\u{0431}")),
            ("ali\u{034F}ce\u{3164}", Some("alice")),
            ("ali\u{180B}c\u{1D173}e\u{E0002}\u{E0061}", Some("alice")),
            ("\u{3164}\u{2800}", None),
            ("\u{202E}\u{200D}", None),
            ("   ", None),
            ("", None),
        ] {
            assert_eq!(profile_name(raw).as_deref(), shown, "{raw:?}");
        }
        // Scripts and emoji that need the joiners and selectors keep them.
        for kept in [
            "\u{0645}\u{06CC}\u{200C}\u{062E}\u{0648}\u{0627}\u{0647}\u{0645}",
            "\u{0D28}\u{0D4D}\u{200D}\u{0D2E}",
            "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}",
            "\u{2764}\u{FE0F}\u{200D}\u{1F525}",
            "1\u{FE0F}\u{20E3}",
            "\u{0D2E}\u{0D4B}\u{0D39}\u{0D28}\u{0D4D}\u{200D}",
            "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}",
            "\u{0634}\u{0627}\u{062F}\u{06CC}",
        ] {
            assert_eq!(profile_name(kept).as_deref(), Some(kept));
        }
    }

    #[test]
    fn a_profile_name_never_starts_a_word_with_an_at_sign() {
        for (raw, shown) in [
            ("@alice", Some("alice")),
            ("@@ alice", Some("alice")),
            ("\u{FF20}alice", Some("alice")),
            ("\u{FE6B}alice", Some("alice")),
            ("\u{200B}@alice", Some("alice")),
            ("Alice @alice", Some("Alice alice")),
            ("Alice (@alice)", Some("Alice (alice)")),
            ("Alice .@@alice", Some("Alice .alice")),
            ("Bob @ Dash", Some("Bob @ Dash")),
            ("bob@dash.org", Some("bob@dash.org")),
            ("@", None),
        ] {
            assert_eq!(profile_name(raw).as_deref(), shown, "{raw:?}");
        }
    }

    #[test]
    fn a_profile_message_keeps_its_lines() {
        assert_eq!(
            profile_message(" Hi\r\n\u{2067}@bob\u{2028}here\u{200B} ").as_deref(),
            Some("Hi\n@bob here")
        );
        assert_eq!(profile_message("\n\u{200B}\n"), None);
    }

    #[test]
    fn clean_untrusted_text_rejects_controls_bidi_format_and_overlong() {
        assert_eq!(
            clean_untrusted_text("  Dash Dollar  ").as_deref(),
            Some("Dash Dollar")
        );
        assert_eq!(clean_untrusted_text(""), None);
        assert_eq!(clean_untrusted_text("   "), None);
        assert_eq!(
            clean_untrusted_text(&"a".repeat(MAX_UNTRUSTED_TEXT_CHARS)).as_deref(),
            Some("a".repeat(MAX_UNTRUSTED_TEXT_CHARS).as_str())
        );
        assert_eq!(
            clean_untrusted_text(&"a".repeat(MAX_UNTRUSTED_TEXT_CHARS + 1)),
            None
        );
        for bad in [
            "a\u{0000}b",
            "a\nb",
            "a\u{007F}b",
            "a\u{0085}b",
            "a\u{061C}b",
            "a\u{200E}b",
            "a\u{200F}b",
            "a\u{202A}b",
            "a\u{202E}b",
            "a\u{2066}b",
            "a\u{2069}b",
            "a\u{200B}b",
            "a\u{2028}b",
            "a\u{2060}b",
            "a\u{FEFF}b",
            "a\u{00AD}b",
            "a\u{E0041}b",
        ] {
            assert_eq!(clean_untrusted_text(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn strip_display_controls_removes_controls_and_caps_length() {
        assert_eq!(
            strip_display_controls("  Pay\u{202E}0.01\n\u{2066}now\u{200B} ", None).as_deref(),
            Some("Pay0.01now")
        );
        assert_eq!(
            strip_display_controls("\u{202E}\u{0007}\u{2066}", None),
            None
        );
        assert_eq!(
            strip_display_controls(&"x".repeat(80), Some(MAX_UNTRUSTED_TEXT_CHARS)).as_deref(),
            Some("x".repeat(MAX_UNTRUSTED_TEXT_CHARS).as_str())
        );
        // Preserves legitimate ZWJ emoji.
        assert_eq!(
            strip_display_controls("Team \u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}", None)
                .as_deref(),
            Some("Team \u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}")
        );
    }
}
