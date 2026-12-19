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

#[cfg(test)]
mod tests {
    use super::*;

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
