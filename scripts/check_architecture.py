"""Fail closed on accidental Android coupling and collection in the local storage slices."""
from pathlib import Path
import re
import xml.etree.ElementTree as ET

root = Path(__file__).resolve().parents[1]
errors = []


def vendored(path):
    """Installed third-party packages and generated native projects (git-ignored, not our sources).
    The React Native app's own rules live in check_mobile.py."""
    rel = path.relative_to(root).parts
    return "node_modules" in rel or rel[:2] in {("mobile", "ios"), ("mobile", "android"), ("mobile", ".expo")}


for folder in ("domain", "data"):
    for path in (root / folder).rglob("*.kt"):
        if "build" in path.parts or any(part in path.parts for part in ("test", "androidTest", "sharedTest")):
            continue
        if re.search(r"^import (android\.|androidx\.|java\.net\.|okhttp3\.)", path.read_text(), re.M):
            errors.append(f"Platform dependency in {path.relative_to(root)}")
TEST_PARTS = ("test", "androidTest", "sharedTest")
# The Privacy Gate is the egress authority: it stays pure JVM with an explicit import allowlist.
gate_imports = re.compile(r"^import (?!com\.personalagent\.|java\.time\.|java\.security\.MessageDigest$|kotlinx\.coroutines\.(?:CancellationException|flow\.Flow)$)(\S+)", re.M)
for path in (root / "domain/privacy/src/main").rglob("*.kt"):
    for name in gate_imports.findall(path.read_text()):
        errors.append(f"Privacy Gate import outside allowlist ({name}): {path.relative_to(root)}")
# Enabling a remote egress protocol is an architecture change: only the gate's own module and tests
# may name EgressProtocol. The single approved exception (PR-013) is the debug-only loopback model
# backend, which may enable LOCAL_MODEL_EXPLANATION_V1 and nothing else.
MODEL_DEBUG = ("platform", "genai", "src", "debug")
for path in root.rglob("*.kt"):
    rel = path.relative_to(root)
    if "build" in path.parts or vendored(path) or any(part in path.parts for part in TEST_PARTS) or rel.parts[:2] == ("domain", "privacy"):
        continue
    text = path.read_text()
    if rel.parts[:4] == MODEL_DEBUG:
        text = re.sub(r"^import com\.personalagent\.domain\.privacy\.EgressProtocol$", "", text, flags=re.M)
        text = text.replace("EgressProtocol.LOCAL_MODEL_EXPLANATION_V1", "")
    if re.search(r"\bEgressProtocol\b", text):
        errors.append(f"Egress protocol referenced outside domain:privacy: {rel}")
for path in (root / "domain").glob("*/build.gradle.kts"):
    content = path.read_text()
    if 'personalagent.jvm' not in content or re.search(r'project\(":(?:app|data|feature|platform|core:database)', content):
        errors.append(f"Invalid domain dependency: {path.relative_to(root)}")
for path in root.rglob("AndroidManifest.xml"):
    if "build" in path.parts or vendored(path) or any(part in path.parts for part in ("test", "androidTest", "sharedTest")):
        continue
    manifest = ET.parse(path).getroot()
    permissions = [p.get("{http://schemas.android.com/apk/res/android}name") for p in manifest.findall("uses-permission")]
    # PR-013: only the app's debug manifest may request INTERNET, for the loopback model.
    allowed = {
        "app/src/debug/AndroidManifest.xml": ["android.permission.INTERNET"],
        # PR-016: on-device agent notifications, opt-in and runtime-granted.
        "app/src/main/AndroidManifest.xml": ["android.permission.POST_NOTIFICATIONS"],
    }.get(path.relative_to(root).as_posix(), [])
    if permissions and permissions != allowed:
        errors.append(f"Unexpected source permission: {path.relative_to(root)}")
    for receiver in manifest.findall("application/receiver"):
        ns = "{http://schemas.android.com/apk/res/android}"
        if not (path.relative_to(root).as_posix() == "app/src/main/AndroidManifest.xml" and receiver.get(ns + "name") == ".AgentReplyReceiver" and receiver.get(ns + "exported") == "false" and not receiver.findall("intent-filter")):
            errors.append(f"Unexpected or exported receiver: {path.relative_to(root)}")
    for service in manifest.findall("application/service"):
        ns = "{http://schemas.android.com/apk/res/android}"
        if not (path.relative_to(root).as_posix() == "platform/notifications/src/main/AndroidManifest.xml" and service.get(ns + "name") == "com.personalagent.platform.notifications.PersonalAgentNotificationListener" and service.get(ns + "permission") == "android.permission.BIND_NOTIFICATION_LISTENER_SERVICE" and service.get(ns + "exported") == "false"):
            errors.append(f"Unexpected or unprotected service: {path.relative_to(root)}")
# The debug network security config may permit cleartext only to the loopback model address.
ns = "{http://schemas.android.com/apk/res/android}"
debug_app = ET.parse(root / "app/src/debug/AndroidManifest.xml").getroot().find("application")
if debug_app is None or debug_app.get(ns + "networkSecurityConfig") != "@xml/loopback_model_network_security":
    errors.append("Debug manifest must use the loopback network security config")
config = ET.parse(root / "app/src/debug/res/xml/loopback_model_network_security.xml").getroot()
base, domains = config.findall("base-config"), config.findall("domain-config")
if (
    [child.tag for child in config] != ["base-config", "domain-config"]
    or base[0].get("cleartextTrafficPermitted") != "false"
    or len(base[0])
    or domains[0].get("cleartextTrafficPermitted") != "true"
    or [(d.tag, d.text, d.get("includeSubdomains")) for d in domains[0]] != [("domain", "127.0.0.1", "false")]
):
    errors.append("Debug network security config must allow cleartext only to 127.0.0.1")
for path in root.rglob("*.xml"):
    rel = path.relative_to(root)
    if "build" in path.parts or vendored(path) or "res" not in path.parts:
        continue
    if "network-security-config" in path.read_text() and rel.as_posix() != "app/src/debug/res/xml/loopback_model_network_security.xml":
        errors.append(f"Unexpected network security config: {rel}")
manifest = ET.parse(root / "app/src/main/AndroidManifest.xml").getroot()
ns = "{http://schemas.android.com/apk/res/android}"
app = manifest.find("application")
if app.get(ns + "allowBackup") != "false" or app.get(ns + "usesCleartextTraffic") != "false":
    errors.append("App backup and cleartext traffic must be disabled")
if errors:
    raise SystemExit("\n".join(errors))
print("Architecture and local-storage privacy checks passed")
