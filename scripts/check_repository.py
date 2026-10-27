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
errors = []
for path in root.rglob('*'):
    if not path.is_file() or any(p in {'.git', '.gradle', '.kotlin', 'build', '.idea'} for p in path.parts):
        continue
    if path.name == 'local.properties' or path.suffix not in {'.kt', '.kts', '.xml', '.json', '.toml', '.md', '.yml', '.properties'}:
        continue
    text = path.read_text()
    for name, pattern in patterns.items():
        if re.search(pattern, text):
            errors.append(f'{name}: {path.relative_to(root)}')
    if path.suffix == '.kt' and re.search(r'import (?:java\.net|okhttp3|retrofit2|com\.google\.firebase)', text):
        errors.append(f'Unreviewed egress/analytics dependency: {path.relative_to(root)}')
if errors:
    raise SystemExit('\n'.join(errors))
print('Bootstrap secret and forbidden-egress scan passed')
