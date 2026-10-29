"""Fail closed on accidental Android coupling and collection in the local storage slices."""
from pathlib import Path
import re
import xml.etree.ElementTree as ET

root = Path(__file__).resolve().parents[1]
errors = []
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
# may name EgressProtocol until a reviewed transport slice changes this rule.
for path in root.rglob("*.kt"):
    rel = path.relative_to(root)
    if "build" in path.parts or any(part in path.parts for part in TEST_PARTS) or rel.parts[:2] == ("domain", "privacy"):
        continue
    if re.search(r"\bEgressProtocol\b", path.read_text()):
        errors.append(f"Egress protocol referenced outside domain:privacy: {rel}")
for path in (root / "domain").glob("*/build.gradle.kts"):
    content = path.read_text()
    if 'personalagent.jvm' not in content or re.search(r'project\(":(?:app|data|feature|platform|core:database)', content):
        errors.append(f"Invalid domain dependency: {path.relative_to(root)}")
for path in root.rglob("AndroidManifest.xml"):
    if "build" in path.parts or any(part in path.parts for part in ("test", "androidTest", "sharedTest")):
        continue
    manifest = ET.parse(path).getroot()
    if manifest.findall("uses-permission"):
        errors.append(f"Unexpected source permission: {path.relative_to(root)}")
    for service in manifest.findall("application/service"):
        ns = "{http://schemas.android.com/apk/res/android}"
        if not (path.relative_to(root).as_posix() == "platform/notifications/src/main/AndroidManifest.xml" and service.get(ns + "name") == "com.personalagent.platform.notifications.PersonalAgentNotificationListener" and service.get(ns + "permission") == "android.permission.BIND_NOTIFICATION_LISTENER_SERVICE" and service.get(ns + "exported") == "false"):
            errors.append(f"Unexpected or unprotected service: {path.relative_to(root)}")
manifest = ET.parse(root / "app/src/main/AndroidManifest.xml").getroot()
ns = "{http://schemas.android.com/apk/res/android}"
app = manifest.find("application")
if app.get(ns + "allowBackup") != "false" or app.get(ns + "usesCleartextTraffic") != "false":
    errors.append("App backup and cleartext traffic must be disabled")
if errors:
    raise SystemExit("\n".join(errors))
print("Architecture and local-storage privacy checks passed")
