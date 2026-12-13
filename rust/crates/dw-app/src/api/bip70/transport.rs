//! The payment protocol's HTTP: GET the `PaymentRequest`, POST the
//! `Payment`, read the `PaymentACK` (BIP71 media types). Both directions
//! use the URL policy (https), a 30-second timeout and BIP70's 50,000-byte
//! limit on the answer, counted as it streams in. The GET follows at most
//! three redirects, each to a URL the policy allows; the POST follows none,
//! so the `Payment` (and its refund address) goes to the payment URL only.
//!
//! A guarded transport (`Transport::guarded`, for a request URL a provider's
//! answer named) also reaches only hosts under its domains, never an IP
//! literal, and connects only to public addresses: a provider's answer
//! cannot steer the wallet to a local or private address.

use std::net::{IpAddr, SocketAddr, ToSocketAddrs};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use dw_bip70::{ACK_MEDIA_TYPE, MAX_MESSAGE_BYTES, PAYMENT_MEDIA_TYPE, REQUEST_MEDIA_TYPE, UrlPolicy};
use reqwest::header::{ACCEPT, CONTENT_TYPE};
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::{Client, Response, Url, redirect};

/// The User-Agent the app's other HTTP clients send.
const USER_AGENT: &str = concat!("DashPayDesktop/", env!("CARGO_PKG_VERSION"));
const TIMEOUT: Duration = Duration::from_secs(30);
const MAX_REDIRECTS: usize = 3;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum FetchFailure {
    /// A URL the policy refuses.
    Insecure,
    /// No answer: no connection, TLS failed, or no response in time.
    Unreachable,
    /// The server answered with a redirect: one not followed (to a URL the
    /// policy refuses, one too many, or any on the POST), or one followed
    /// to a server that did not answer.
    Redirect,
    /// An HTTP status outside 2xx.
    Status(u16),
    /// An answer of another media type.
    WrongType,
    TooLarge,
    /// A 2xx answer whose body broke off.
    Interrupted,
}

impl FetchFailure {
    /// The server never answered: the only failure after which a link's
    /// own address may be offered.
    pub(crate) fn unanswered(&self) -> bool {
        *self == FetchFailure::Unreachable
    }

    fn of_send(e: &reqwest::Error, redirected: bool) -> FetchFailure {
        match e.is_redirect() || redirected {
            true => FetchFailure::Redirect,
            false => FetchFailure::Unreachable,
        }
    }
}

#[derive(Clone, Copy)]
pub(crate) struct Transport {
    policy: UrlPolicy,
    domains: Option<&'static [&'static str]>,
}

impl Transport {
    pub(crate) fn new(policy: UrlPolicy) -> Transport {
        Transport { policy, domains: None }
    }

    /// A transport reaching only hosts under `domains`, by name, at public
    /// addresses.
    pub(crate) fn guarded(policy: UrlPolicy, domains: &'static [&'static str]) -> Transport {
        Transport { policy, domains: Some(domains) }
    }

    /// Whether `url` is https (as the policy allows) and, guarded, names a
    /// host under the domains: never an IP literal. The tests' loopback stub
    /// passes under the tests' policy only.
    pub(crate) fn allows(&self, url: &Url) -> bool {
        if self.policy.check(url.as_str()).is_err() {
            return false;
        }
        let Some(domains) = self.domains else {
            return true;
        };
        if self.policy != UrlPolicy::HttpsOnly && matches!(url.host_str(), Some("127.0.0.1" | "localhost")) {
            return true;
        }
        let Some(host) = url.host_str() else {
            return false;
        };
        if host.starts_with('[') || host.parse::<IpAddr>().is_ok() {
            return false;
        }
        let host = host.trim_end_matches('.').to_ascii_lowercase();
        domains.iter().any(|d| host == *d || host.ends_with(&format!(".{d}")))
    }

    fn guarded_strictly(&self) -> bool {
        self.domains.is_some() && self.policy == UrlPolicy::HttpsOnly
    }

    pub(crate) fn policy(&self) -> UrlPolicy {
        self.policy
    }

    /// A client following redirects only when given `redirected`, which it
    /// sets on the first redirect it is answered with.
    fn client(&self, redirected: Option<Arc<AtomicBool>>) -> Result<Client, FetchFailure> {
        let this = *self;
        crate::updates::install_crypto_provider();
        let redirects = match redirected {
            Some(redirected) => redirect::Policy::custom(move |attempt| {
                redirected.store(true, Ordering::Relaxed);
                // `previous` holds the first URL too.
                if attempt.previous().len() > MAX_REDIRECTS {
                    attempt.error("too many redirects")
                } else if !this.allows(attempt.url()) {
                    attempt.error("a redirect to a URL that is not allowed")
                } else {
                    attempt.follow()
                }
            }),
            None => redirect::Policy::none(),
        };
        let builder = match self.guarded_strictly() {
            true => crate::https::client_builder().dns_resolver(PublicOnly).no_proxy(),
            false => crate::https::client_builder(),
        };
        builder
            .user_agent(USER_AGENT)
            .timeout(TIMEOUT)
            // One request each: a Payment is never posted twice by the client.
            .retry(reqwest::retry::never())
            .redirect(redirects)
            .build()
            .map_err(|_| FetchFailure::Unreachable)
    }

    /// GETs a `PaymentRequest`, with the URL that answered after any
    /// redirects.
    pub(crate) async fn fetch_request(&self, url: &Url) -> Result<(Vec<u8>, Url), FetchFailure> {
        if !self.allows(url) {
            return Err(FetchFailure::Insecure);
        }
        let redirected = Arc::new(AtomicBool::new(false));
        let response = self
            .client(Some(Arc::clone(&redirected)))?
            .get(url.clone())
            .header(ACCEPT, REQUEST_MEDIA_TYPE)
            .send()
            .await
            .map_err(|e| FetchFailure::of_send(&e, redirected.load(Ordering::Relaxed)))?;
        let served_by = response.url().clone();
        Ok((read(response, REQUEST_MEDIA_TYPE).await?, served_by))
    }

    /// POSTs a `Payment` and returns the `PaymentACK`'s bytes. A redirect
    /// is not followed (it reads as `Redirect`): the `Payment` is not sent
    /// on to a URL the request did not name.
    pub(crate) async fn post_payment(&self, url: &Url, payment: Vec<u8>) -> Result<Vec<u8>, FetchFailure> {
        if !self.allows(url) {
            return Err(FetchFailure::Insecure);
        }
        let response = self
            .client(None)?
            .post(url.clone())
            .header(CONTENT_TYPE, PAYMENT_MEDIA_TYPE)
            .header(ACCEPT, ACK_MEDIA_TYPE)
            .body(payment)
            .send()
            .await
            .map_err(|_| FetchFailure::Unreachable)?;
        read(response, ACK_MEDIA_TYPE).await
    }
}

/// The body of a 2xx answer of media type `media_type`, at most
/// `MAX_MESSAGE_BYTES`.
async fn read(mut response: Response, media_type: &str) -> Result<Vec<u8>, FetchFailure> {
    let status = response.status();
    if !status.is_success() {
        return Err(match status.is_redirection() {
            true => FetchFailure::Redirect,
            false => FetchFailure::Status(status.as_u16()),
        });
    }
    let content_type = (response.headers().get(CONTENT_TYPE))
        .and_then(|v| v.to_str().ok())
        .map(|v| v.split(';').next().unwrap_or_default().trim().to_ascii_lowercase());
    if content_type.as_deref() != Some(media_type) {
        return Err(FetchFailure::WrongType);
    }
    if response
        .content_length()
        .is_some_and(|n| n > MAX_MESSAGE_BYTES as u64)
    {
        return Err(FetchFailure::TooLarge);
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| FetchFailure::Interrupted)? {
        if body.len() + chunk.len() > MAX_MESSAGE_BYTES {
            return Err(FetchFailure::TooLarge);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

/// Resolves a name to its public addresses only; none leaves the name
/// unresolved.
struct PublicOnly;

impl Resolve for PublicOnly {
    fn resolve(&self, name: Name) -> Resolving {
        let host = name.as_str().to_owned();
        Box::pin(async move {
            let found = tokio::task::spawn_blocking(move || (host.as_str(), 0).to_socket_addrs().map(Iterator::collect::<Vec<SocketAddr>>))
                .await
                .map_err(|e| Box::new(e) as Box<dyn std::error::Error + Send + Sync>)??;
            let public: Vec<SocketAddr> = found.into_iter().filter(|a| is_public(a.ip())).collect();
            if public.is_empty() {
                return Err("the name has no public address".into());
            }
            Ok(Box::new(public.into_iter()) as Addrs)
        })
    }
}

/// An address on the public internet: not loopback, private, link-local,
/// shared (CGNAT), benchmarking, unspecified, multicast, documentation or
/// reserved, nor one of those inside an IPv6 form (mapped, compatible,
/// NAT64, 6to4).
pub(crate) fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => {
            let [o0, o1, o2, _] = a.octets();
            !(a.is_loopback()
                || a.is_private()
                || a.is_link_local()
                || a.is_unspecified()
                || a.is_broadcast()
                || a.is_multicast()
                || a.is_documentation()
                || o0 == 0
                || o0 >= 240
                || (o0 == 100 && (o1 & 0xc0) == 64)
                || (o0 == 192 && o1 == 0 && o2 == 0)
                || (o0 == 192 && o1 == 88 && o2 == 99)
                || (o0 == 198 && (o1 & 0xfe) == 18))
        }
        IpAddr::V6(a) => {
            let s = a.segments();
            let embedded = |hi: u16, lo: u16| std::net::Ipv4Addr::from((u32::from(hi) << 16) | u32::from(lo));
            if let Some(v4) = a.to_ipv4_mapped() {
                return is_public(IpAddr::V4(v4));
            }
            if s[..6] == [0; 6] {
                return !a.is_unspecified() && !a.is_loopback() && is_public(IpAddr::V4(embedded(s[6], s[7])));
            }
            if s[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
                return is_public(IpAddr::V4(embedded(s[6], s[7])));
            }
            if s[0] == 0x2002 {
                return is_public(IpAddr::V4(embedded(s[1], s[2])));
            }
            !(a.is_multicast()
                || (s[0] & 0xfe00) == 0xfc00
                || (s[0] & 0xffc0) == 0xfe80
                || (s[0] == 0x2001 && s[1] == 0x0db8))
        }
    }
}
