//! Web addresses in what a gift card seller says of a card. The app shows
//! them as links and opens only the ones a seller gave this run, over HTTPS.

use std::collections::HashSet;
use std::sync::Mutex;

use dashcore::hashes::{Hash, sha256};
use reqwest::Url;

use super::claim_url;

/// The addresses given, by hash: a delivered card's text can hold a secret one.
#[derive(Default)]
pub(super) struct SellerLinks(Mutex<HashSet<[u8; 32]>>);

impl SellerLinks {
    /// The addresses in `texts` as written there; [`Self::page`] answers for them from now on.
    pub fn give(&self, texts: [Option<&str>; 2]) -> Vec<String> {
        let mut links: Vec<String> = texts.into_iter().flatten().flat_map(links_in).map(str::to_owned).collect();
        links.sort_unstable();
        links.dedup();
        let mut given = self.0.lock().unwrap_or_else(|p| p.into_inner());
        given.extend(links.iter().map(|link| hash(link)));
        links
    }

    /// The page `link` opens, when a seller gave it.
    pub fn page(&self, link: &str) -> Option<Url> {
        let given = self.0.lock().unwrap_or_else(|p| p.into_inner());
        given.contains(&hash(link)).then(|| page_url(link)).flatten()
    }
}

fn hash(link: &str) -> [u8; 32] {
    sha256::Hash::hash(link.as_bytes()).to_byte_array()
}

fn strip_prefix_ci<'a>(text: &'a str, prefix: &str) -> Option<&'a str> {
    let head = text.get(..prefix.len())?;
    head.eq_ignore_ascii_case(prefix).then(|| &text[prefix.len()..])
}

/// `https://…`, `http://…` or `www.…` as the HTTPS page it names.
fn page_url(link: &str) -> Option<Url> {
    let rest = strip_prefix_ci(link, "https://")
        .or_else(|| strip_prefix_ci(link, "http://"))
        .or_else(|| strip_prefix_ci(link, "www.").map(|_| link))?;
    claim_url(&format!("https://{rest}"))
}

/// The address `text` starts with, without the punctuation that ends a
/// sentence or closes a bracket around it.
fn link_at(text: &str) -> Option<&str> {
    let end = text
        .find(|c: char| !c.is_ascii_graphic() || matches!(c, '<' | '>' | '"'))
        .unwrap_or(text.len());
    let mut link = &text[..end];
    while let Some(last) = link.chars().next_back() {
        let closes_nothing = last == ')' && link.matches(')').count() > link.matches('(').count();
        if !closes_nothing && !".,;:!?'*|([]{}".contains(last) {
            break;
        }
        link = &link[..link.len() - 1];
    }
    page_url(link).map(|_| link)
}

fn links_in(text: &str) -> Vec<&str> {
    let mut links = Vec::new();
    let mut from = 0;
    let mut before = None;
    for (at, c) in text.char_indices() {
        let starts = before.is_none_or(|b: char| !(b.is_alphanumeric() || "/.@-_".contains(b)));
        if at >= from
            && starts
            && let Some(link) = link_at(&text[at..])
        {
            links.push(link);
            from = at + link.len();
        }
        before = Some(c);
    }
    links
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_addresses_sellers_write() {
        for (text, found) in [
            ("https://www.icash.one/terms-and-conditions", vec!["https://www.icash.one/terms-and-conditions"]),
            ("1. Visit www.amazon.com/redeem.\n2. Sign in", vec!["www.amazon.com/redeem"]),
            ("(see https://www.dsw.com/en/us/). Or http://Walmart.com/fraud.", vec!["https://www.dsw.com/en/us/", "http://Walmart.com/fraud"]),
            ("[ www.ea.com/redeem]( http://www.ea.com/redeem)", vec!["www.ea.com/redeem", "http://www.ea.com/redeem"]),
            ("<a href=\"https://gold.razer.com\">gold.razer.com</a>", vec!["https://gold.razer.com"]),
            ("https://en.example.com/a_(b)?c=d&e=f#g", vec!["https://en.example.com/a_(b)?c=d&e=f#g"]),
            ("at\u{202f}www.thredup.com\u{202f}and", vec!["www.thredup.com"]),
            ("https://example.co.jpにアクセス", vec!["https://example.co.jp"]),
            ("mail help@www.example.com or xhttps://example.com", vec![]),
            ("www. or https:// or javascript:alert(1) or ftp://example.com", vec![]),
            ("https://name:secret@example.com https://127.0.0.1/ https://example.com:8443/ https://box.local/", vec![]),
            ("é€日", vec![]),
        ] {
            assert_eq!(links_in(text), found, "{text}");
        }
    }

    #[test]
    fn opens_only_what_a_seller_gave_and_over_https() {
        let links = SellerLinks::default();
        assert_eq!(links.page("www.example.com/terms"), None);
        let given = links.give([Some("See www.example.com/terms, WWW.Example.com."), Some("http://example.com/how www.example.com/terms")]);
        assert_eq!(given, ["WWW.Example.com", "http://example.com/how", "www.example.com/terms"]);
        let opened = |link| links.page(link).map(String::from);
        assert_eq!(opened("www.example.com/terms").as_deref(), Some("https://www.example.com/terms"));
        assert_eq!(opened("WWW.Example.com").as_deref(), Some("https://www.example.com/"));
        assert_eq!(opened("http://example.com/how").as_deref(), Some("https://example.com/how"));
        assert_eq!(opened("https://example.com/how"), None, "not as the seller wrote it");
        assert_eq!(opened("https://other.example/"), None);
    }
}
