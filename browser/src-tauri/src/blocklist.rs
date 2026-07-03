use std::collections::HashSet;
use std::sync::OnceLock;

/// A curated list of well-known ad/tracker/analytics domains. Not a full EasyList
/// replacement, but blocking these at the network layer (before any bytes are
/// fetched) stops a meaningful chunk of the background scripts, iframes and
/// telemetry beacons that otherwise sit in every tab's memory and keep polling.
const BLOCKED_DOMAINS: &[&str] = &[
    // Ad serving / real-time bidding
    "doubleclick.net",
    "googlesyndication.com",
    "googleadservices.com",
    "adservice.google.com",
    "adservice.google.co.uk",
    "adnxs.com",
    "adnxs-simple.com",
    "rubiconproject.com",
    "pubmatic.com",
    "openx.net",
    "criteo.com",
    "criteo.net",
    "taboola.com",
    "outbrain.com",
    "adsrvr.org",
    "advertising.com",
    "adform.net",
    "smartadserver.com",
    "media.net",
    "moatads.com",
    "amazon-adsystem.com",
    "casalemedia.com",
    "contextweb.com",
    "sharethrough.com",
    "sovrn.com",
    "yieldmo.com",
    "33across.com",
    "bidswitch.net",
    "mathtag.com",
    "adroll.com",
    "adsafeprotected.com",
    "servedby-buysellads.com",
    // Analytics / tracking / telemetry
    "google-analytics.com",
    "googletagmanager.com",
    "scorecardresearch.com",
    "quantserve.com",
    "quantcount.com",
    "chartbeat.com",
    "chartbeat.net",
    "hotjar.com",
    "mixpanel.com",
    "segment.io",
    "segment.com",
    "amplitude.com",
    "mouseflow.com",
    "crazyegg.com",
    "fullstory.com",
    "clicktale.net",
    "newrelic.com",
    "nr-data.net",
    "bugsnag.com",
    "sentry.io",
    "branch.io",
    "appsflyer.com",
    "adjust.com",
    "kissmetrics.com",
    "mparticle.com",
    // Social / content trackers
    // Note: this proxy only sees hostnames (CONNECT target / Host header), so only
    // whole-domain trackers can be listed here -- path-scoped trackers like
    // "facebook.com/tr" can't be matched without full request inspection.
    "connect.facebook.net",
    "analytics.twitter.com",
    "ads-twitter.com",
    "static.ads-twitter.com",
    "pixel.wp.com",
    "stats.wp.com",
    "px.ads.linkedin.com",
    "snap.licdn.com",
    "analytics.tiktok.com",
    "ct.pinterest.com",
    // Misc trackers / marketing automation
    "hubspot.com",
    "hs-analytics.net",
    "hs-scripts.com",
    "marketo.net",
    "pardot.com",
    "klaviyo.com",
    "optimizely.com",
    "cdn.optimizely.com",
    "vwo.com",
    "cxense.com",
    "krxd.net",
    "bluekai.com",
    "demdex.net",
    "everesttech.net",
    "rlcdn.com",
    "tapad.com",
    "agkn.com",
    "adsymptotic.com",
    "yieldlab.net",
    "improvedigital.com",
    "gumgum.com",
    "spotxchange.com",
    "teads.tv",
    "revcontent.com",
    "mgid.com",
    "zergnet.com",
    "trafficjunky.net",
    "propellerads.com",
    "popads.net",
    "exoclick.com",
    "adcolony.com",
    "unityads.unity3d.com",
    "vungle.com",
    "chartboost.com",
    "applovinsdk.com",
    "inmobi.com",
    "mopub.com",
    "flurry.com",
    "onesignal.com",
];

fn blocked_set() -> &'static HashSet<&'static str> {
    static SET: OnceLock<HashSet<&'static str>> = OnceLock::new();
    SET.get_or_init(|| BLOCKED_DOMAINS.iter().copied().collect())
}

/// Returns true if `host` (a request's Host header / CONNECT target, no port)
/// is a known ad/tracker domain or a subdomain of one.
pub fn is_blocked_host(host: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    let set = blocked_set();
    if set.contains(host.as_str()) {
        return true;
    }
    let mut rest = host.as_str();
    while let Some(idx) = rest.find('.') {
        rest = &rest[idx + 1..];
        if set.contains(rest) {
            return true;
        }
    }
    false
}
