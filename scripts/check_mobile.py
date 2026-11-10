"""Privacy and supply-chain checks for the React Native iPhone app (mobile/).

Guardrails 1, 5 and 9: no hidden networking, no analytics or crash reporting, no server-supplied
code (Expo OTA updates), and a pinned, locked dependency tree. Supplements review; not a full audit.
"""
from pathlib import Path
import json
import re

root = Path(__file__).resolve().parents[1]
mobile = root / "mobile"
errors = []

# Dependencies that would add telemetry, remote code, ads or an HTTP client.
FORBIDDEN_PACKAGES = re.compile(
    r"^(?:expo-updates|@expo/updates.*|firebase|@firebase/.*|@react-native-firebase/.*|"
    r"@sentry/.*|sentry-.*|@bugsnag/.*|@datadog/.*|appcenter.*|@segment/.*|segment-.*|"
    r"@amplitude/.*|amplitude-.*|mixpanel.*|posthog.*|@posthog/.*|onesignal.*|react-native-onesignal|"
    r"axios|superagent|got|node-fetch|cross-fetch|ky|undici|socket\.io.*|@apollo/client|graphql-request|"
    r"react-native-google-mobile-ads|expo-ads-.*|@react-native-async-storage/.*|"
    # Geocoding and map tiles are network requests to Apple or others (docs/visits-design.md, 9.4).
    r"expo-location|react-native-maps)$"
)
# Network or dynamic-code APIs that may not appear in our sources (no reviewed exception exists yet).
FORBIDDEN_CODE = {
    "fetch(": re.compile(r"(?<![\w.])fetch\s*\("),
    "XMLHttpRequest": re.compile(r"\bXMLHttpRequest\b"),
    "WebSocket": re.compile(r"\bWebSocket\b"),
    "URLSession": re.compile(r"\bURLSession\b"),
    "NWConnection": re.compile(r"\bNWConnection\b"),
    "eval(": re.compile(r"(?<![\w.])eval\s*\("),
    "new Function(": re.compile(r"\bnew\s+Function\s*\("),
    "expo-updates import": re.compile(r"['\"]expo-updates['\"]"),
    # Geocoding is never used (docs/visits-design.md; still forbidden by docs/place-lookup-design.md).
    "CLGeocoder": re.compile(r"\bCLGeocoder\b"),
    # Every MapKit API (search, reverse geocoding, maps, snapshots) loads data from Apple's servers.
    "MapKit import": re.compile(r"\bimport\s+MapKit\b"),
}
# The reviewed MapKit uses, each behind its own deterministic check and allowed in these files
# only: the shop lookup near a visit (owner decision, 2 November 2026; docs/place-lookup-design.md,
# section 4.6), the home map (owner decision, 6 November 2026; docs/places-map-design.md), the
# landmark lookup (6 November 2026; docs/key-places-design.md) and the person's own typed search in
# the Move pin picker (10 November 2026; docs/places-map-design.md, decision G8).
ALLOWED_CODE = {
    "MapKit import": {
        "mobile/modules/ox-places/ios/OxPlacesModule.swift",
        "mobile/modules/ox-places/ios/OxPlacesMapView.swift",
    }
}
# Hugging Face's tokenizer is allowed, its downloader is not (owner decision M4, 3 November 2026;
# docs/ox-model-design.md, section 5.3): the OX model loads only from the app bundle.
FORBIDDEN_SWIFT = {
    "Hugging Face download API": re.compile(
        r"#hubDownloader|#huggingFaceLoadModel|#huggingFaceLanguageModel|\bHubApi\b|\bHubClient\b|\bHubCache\b|\bsnapshot\s*\("
    ),
    "Hugging Face client import": re.compile(r"\bimport\s+(?:HuggingFace|Hub)\b"),
}
# The only Swift packages the app may link, each at one exact version or commit (owner decisions M1,
# M4 and M10: mlx-swift-lm at the reviewed commit that added LFM3, 9 November 2026).
ALLOWED_SPM = {
    "https://github.com/ml-explore/mlx-swift-lm": ("revision", "c48e55e908b24fc8e54b3bc7db3ef33c965ec60e"),
    "https://github.com/huggingface/swift-transformers": ("exactVersion", "1.4.0"),
}
SPM_DEPENDENCY = re.compile(
    r"spm_dependency\(\s*s,\s*url:\s*'([^']+)',\s*requirement:\s*\{\s*kind:\s*'(\w+)',\s*(?:version|revision):\s*'([^']+)'"
)

# The one reviewed remote address (owner decision, 1 November 2026): an iCloud shortcut link, opened
# by iOS in the Shortcuts app. Any other http(s) URL in shipped sources must be reviewed first.
ALLOWED_URL = re.compile(r"https://www\.icloud\.com/shortcuts/(?:[0-9a-f]{32}|…)")
REMOTE_URL = re.compile(r"https?://[^\s'\"`)]+")
SOURCE_DIRS = ["src", "modules", "intents"]
SOURCE_SUFFIXES = {".ts", ".tsx", ".js", ".jsx", ".swift", ".m", ".mm"}

package = json.loads((mobile / "package.json").read_text())
for section in ("dependencies", "devDependencies", "optionalDependencies"):
    for name, version in package.get(section, {}).items():
        if FORBIDDEN_PACKAGES.match(name):
            errors.append(f"Forbidden dependency ({section}): {name}")
        if version in {"*", "latest", ""} or re.match(r"^(?:git|https?|file|github):|/", version):
            errors.append(f"Unpinned or remote dependency version ({section}): {name}@{version}")

if not (mobile / "package-lock.json").is_file():
    errors.append("mobile/package-lock.json is required (locked dependency tree)")

expo = json.loads((mobile / "app.json").read_text()).get("expo", {})
updates = expo.get("updates", {})
if updates.get("enabled") is not False or "url" in updates:
    errors.append("app.json must set expo.updates.enabled to false with no update URL (no OTA code)")
ats = expo.get("ios", {}).get("infoPlist", {}).get("NSAppTransportSecurity", {})
if ats.get("NSAllowsArbitraryLoads") or ats.get("NSAllowsArbitraryLoadsInWebContent"):
    errors.append("App Transport Security must not allow arbitrary loads")
if expo.get("platforms") != ["ios"]:
    errors.append("app.json platforms must be [\"ios\"] until an Android React Native build is approved")

for folder in SOURCE_DIRS:
    base = mobile / folder
    if not base.exists():
        continue
    for path in base.rglob("*"):
        if not path.is_file() or path.suffix not in SOURCE_SUFFIXES or "node_modules" in path.parts:
            continue
        text = path.read_text()
        for name, pattern in FORBIDDEN_CODE.items():
            if pattern.search(text) and str(path.relative_to(root)) not in ALLOWED_CODE.get(name, set()):
                errors.append(f"Forbidden network/dynamic-code API ({name}): {path.relative_to(root)}")
        if path.suffix == ".swift":
            for name, pattern in FORBIDDEN_SWIFT.items():
                if pattern.search(text):
                    errors.append(f"Forbidden {name}: {path.relative_to(root)}")
        if not path.name.endswith((".test.ts", ".test.tsx")):
            for url in REMOTE_URL.findall(text):
                if not ALLOWED_URL.fullmatch(url):
                    errors.append(f"Unreviewed remote URL {url}: {path.relative_to(root)}")

for spec in (mobile / "modules").rglob("*.podspec"):
    text = spec.read_text()
    found = SPM_DEPENDENCY.findall(text)
    if text.count("spm_dependency(") != len(found):
        errors.append(f"Swift package dependency without an exact version: {spec.relative_to(root)}")
    for url, kind, version in found:
        if ALLOWED_SPM.get(url) != (kind, version):
            errors.append(f"Unreviewed Swift package {url} {kind} {version}: {spec.relative_to(root)}")

if errors:
    raise SystemExit("\n".join(errors))
print("Mobile privacy and supply-chain checks passed")
