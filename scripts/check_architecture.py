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
