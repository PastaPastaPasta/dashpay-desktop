//! The app's HTTPS clients (reqwest 0.13, rustls).
//!
//! reqwest verifies servers through the OS (rustls-platform-verifier). On
//! Android that needs a JNI initialisation with the app's context and the
//! verifier's own Java classes in the APK; without them the first request
//! panics ("Expect rustls-platform-verifier to be initialized") and the call
//! never answers. Android takes the bundled Mozilla roots (webpki-roots)
//! instead; desktop and iOS keep the OS verifier.

use reqwest::ClientBuilder;

/// A client builder with the app's TLS.
pub(crate) fn client_builder() -> ClientBuilder {
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let builder = reqwest::Client::builder();
    #[cfg(target_os = "android")]
    let builder = match bundled_roots() {
        Some(tls) => builder.tls_backend_preconfigured(tls),
        None => builder,
    };
    builder
}

#[cfg(target_os = "android")]
fn bundled_roots() -> Option<rustls::ClientConfig> {
    let mut roots = rustls::RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    #[allow(deprecated)]
    let provider = std::sync::Arc::new(rustls::crypto::ring::default_provider());
    let mut config = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .ok()?
        .with_root_certificates(roots)
        .with_no_client_auth();
    config.alpn_protocols = vec![b"http/1.1".to_vec()];
    Some(config)
}

#[cfg(test)]
mod tests {
    /// Every HTTPS client a phone can reach takes [`super::client_builder`]:
    /// a bare reqwest builder verifies through the OS, which panics on
    /// Android's first request. `updates.rs` builds its own, desktop only
    /// (a phone has no update feed).
    #[test]
    fn phone_reachable_clients_take_the_app_tls() {
        fn walk(dir: &std::path::Path, found: &mut Vec<String>) {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                let name = path.file_name().unwrap().to_string_lossy().into_owned();
                if path.is_dir() {
                    walk(&path, found);
                } else if name.ends_with(".rs")
                    && !name.ends_with("tests.rs")
                    && !matches!(name.as_str(), "https.rs" | "updates.rs")
                {
                    let text = std::fs::read_to_string(&path).unwrap();
                    if text.contains("Client::builder()") || text.contains("Client::new()") {
                        found.push(path.display().to_string());
                    }
                }
            }
        }
        let mut found = Vec::new();
        walk(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
            &mut found,
        );
        assert!(found.is_empty(), "a bare reqwest client: {found:?}");
    }
}
