"""Small bootstrap secret/egress scan; supplements review, not a complete DLP tool."""
from pathlib import Path
import re

root = Path(__file__).resolve().parents[1]
patterns = {
    "private key": r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----",
    "AWS access key": r"\bAKIA[0-9A-Z]{16}\b",
    "GitHub token": r"\bgh[pousr]_[A-Za-z0-9]{36,}\b",
    "OpenAI key": r"\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b",
}
EGRESS_CODE = r'\b(?:java\.net|javax\.net|okhttp3|retrofit2|io\.ktor|io\.grpc|com\.android\.volley|org\.apache\.http|android\.net\.http|com\.google\.firebase|com\.google\.android\.gms\.analytics)\.'
EGRESS_ARTIFACTS = r'(?:com\.squareup\.okhttp3?|com\.squareup\.retrofit2|io\.ktor|io\.grpc|com\.android\.volley|org\.apache\.httpcomponents|com\.google\.firebase|play-services-analytics|play-services-measurement)\b'
# PR-013: the debug-only loopback model client is the single reviewed networking exception.
MODEL_DEBUG = ('platform', 'genai', 'src', 'debug')
LOOPBACK = 'http://127.0.0.1:1976/'
errors = []
for path in root.rglob('*'):
    if not path.is_file() or any(p in {'.git', '.gradle', '.kotlin', 'build', '.idea', 'node_modules'} for p in path.parts):
        continue
    # Generated native projects of the React Native app (git-ignored; see check_mobile.py).
    if path.relative_to(root).parts[:2] in {('mobile', 'ios'), ('mobile', 'android'), ('mobile', '.expo')}:
        continue
    # The OX model's weights, fetched and verified by scripts/fetch_model.py (git-ignored).
    if path.relative_to(root).parts[:5] == ('mobile', 'modules', 'ox-model', 'ios', 'OXModel'):
        continue
    if path.name == 'local.properties' or path.suffix not in {'.kt', '.kts', '.xml', '.json', '.toml', '.md', '.yml', '.properties'}:
        continue
    text = path.read_text()
    for name, pattern in patterns.items():
        if re.search(pattern, text):
            errors.append(f'{name}: {path.relative_to(root)}')
    # Fully qualified references are rejected too, so an import-free call cannot bypass the scan.
    rel = path.relative_to(root)
    reviewed_model = rel.parts[:4] == MODEL_DEBUG
    code = re.sub(r'\bjava\.net\.(?:HttpURLConnection|URL)\b', '', text) if reviewed_model else text
    if path.suffix == '.kt' and re.search(EGRESS_CODE, code):
        errors.append(f'Unreviewed egress/analytics dependency: {rel}')
    if reviewed_model and any(url != LOOPBACK for url in re.findall(r'https?://[^/\s"]*/?', text)):
        errors.append(f'Non-loopback URL in model client: {rel}')
    if path.suffix in {'.kts', '.toml'} and re.search(EGRESS_ARTIFACTS, text):
        errors.append(f'Unreviewed egress/analytics artifact: {path.relative_to(root)}')
    # Tests may assert the permission is absent; production sources and manifests may not name it.
    if path.suffix in {'.xml', '.kt', '.kts'} and 'android.permission.INTERNET' in text and not {'test', 'androidTest', 'sharedTest'} & set(path.parts) and rel.as_posix() != 'app/src/debug/AndroidManifest.xml':
        errors.append(f'Internet permission reference: {path.relative_to(root)}')
if errors:
    raise SystemExit('\n'.join(errors))
print('Bootstrap secret and forbidden-egress scan passed')
