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
    /// How an HTTP client is made without [`super::client_builder`].
    const BARE: &[&str] = &[
        "Client::builder()",
        "Client::new()",
        "Client::default(",
        "ClientBuilder::new(",
        "ClientBuilder::default(",
        "reqwest::get(",
        "reqwest::blocking::get(",
        // An alias hides the builder from the names above.
        "Client as ",
        "ClientBuilder as ",
    ];

    /// What may make its own client, and why it never verifies through the OS on a phone.
    const ALLOWED: &[(&str, &str)] = &[
        ("dw-app/src/https.rs", "the app's own builder"),
        (
            "dw-app/src/updates.rs",
            "the update feed: every client here runs behind tauri-plugin-updater, which a phone build never registers (`build_has_updater`)",
        ),
        (
            "dw-engine/src/",
            "reqwest 0.12 with `rustls-tls` (webpki roots) on Android, checked below: no OS verifier",
        ),
        ("dw-testutil/", "test support, never linked into the app"),
    ];

    /// Every HTTP client in the workspace's crates (the ones an Android build
    /// links are among them) takes [`super::client_builder`]: a bare reqwest
    /// 0.13 builder verifies through the OS, which panics on Android's first
    /// request. [`ALLOWED`] says why each exception is safe; tests are left out.
    #[test]
    fn phone_reachable_clients_take_the_app_tls() {
        fn walk(crates: &std::path::Path, dir: &std::path::Path, found: &mut Vec<String>) {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                let name = path.file_name().unwrap().to_string_lossy().into_owned();
                if path.is_dir() {
                    if !matches!(name.as_str(), "tests" | "target" | "benches" | "examples") {
                        walk(crates, &path, found);
                    }
                    continue;
                }
                if !name.ends_with(".rs") || name.ends_with("tests.rs") {
                    continue;
                }
                let at = path
                    .strip_prefix(crates)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                if ALLOWED.iter().any(|(prefix, _)| at.starts_with(prefix)) {
                    continue;
                }
                let text = std::fs::read_to_string(&path).unwrap();
                if BARE.iter().any(|bare| text.contains(bare)) {
                    found.push(at);
                }
            }
        }
        let crates = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap();
        let mut found = Vec::new();
        walk(crates, crates, &mut found);
        assert!(found.is_empty(), "a bare HTTP client: {found:?}");
        let engine = std::fs::read_to_string(crates.join("dw-engine/Cargo.toml")).unwrap();
        engine_reqwest_is_rustls_on_android(&engine).unwrap();
    }

    /// dw-engine's exception holds only while the reqwest an Android build gets is 0.12 with
    /// rustls and its own roots: it is declared under exactly two headers, one for Android and
    /// one for every other target, never where Android would get it as well.
    fn engine_reqwest_is_rustls_on_android(manifest: &str) -> Result<(), String> {
        const ANDROID: &str = "[target.'cfg(target_os = \"android\")'.dependencies]";
        const ELSEWHERE: &str = "[target.'cfg(not(target_os = \"android\"))'.dependencies]";
        let mut header = "";
        let mut android = None;
        for line in manifest.lines().map(str::trim) {
            if line.starts_with('[') {
                header = line;
                if line.contains("reqwest") {
                    return Err(format!("reqwest as a table: {line}"));
                }
                continue;
            }
            if !(line.starts_with("reqwest") || line.contains("package = \"reqwest\"")) {
                continue;
            }
            match header {
                ANDROID => android = Some(line),
                ELSEWHERE => {}
                _ => return Err(format!("reqwest under {header:?} reaches Android: {line}")),
            }
        }
        let android = android.ok_or("no Android reqwest")?;
        if android.contains("\"0.12\"") && android.contains("rustls-tls") {
            Ok(())
        } else {
            Err(format!("dw-engine's Android reqwest changed: {android}"))
        }
    }

    #[test]
    fn a_reqwest_android_also_gets_is_caught() {
        let ok = "[dependencies]\nurl = \"2\"\n\n[target.'cfg(not(target_os = \"android\"))'.dependencies]\nreqwest = { version = \"0.12\", features = [\"default-tls\"] }\n[target.'cfg(target_os = \"android\")'.dependencies]\nreqwest = { version = \"0.12\", default-features = false, features = [\"rustls-tls\"] }\n";
        assert_eq!(engine_reqwest_is_rustls_on_android(ok), Ok(()));
        for added in [
            "[dependencies]\nreqwest = \"0.13\"\n",
            "[target.'cfg(unix)'.dependencies]\nreqwest = \"0.13\"\n",
            "[dependencies]\nhttp = { package = \"reqwest\", version = \"0.13\" }\n",
            "[dependencies.reqwest]\nversion = \"0.13\"\n",
        ] {
            assert!(
                engine_reqwest_is_rustls_on_android(&format!("{ok}{added}")).is_err(),
                "{added}"
            );
        }
    }
}
