#!/usr/bin/env bash
# Retain a verified runtime independently of the website's image cleanup.
# Run as root on the collector host; this does not restart any service.
set -euo pipefail
SOURCE=${1:?Usage: pin-runtime-image.sh existing-image [service.env]}
ENV_FILE=${2:-/etc/stellius-datasets/service.env}
IMAGE=$(docker image inspect --format '{{.Id}}' "$SOURCE")
[[ "$IMAGE" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo 'Expected a local immutable image ID' >&2; exit 1; }
docker run --rm --read-only --network none --entrypoint node "$IMAGE" -e 'if (Number(process.versions.node.split(".")[0]) < 20) process.exit(1)'
docker run --rm --read-only --network none --entrypoint git "$IMAGE" --version
TAG="stellius-source-runtime:node-${IMAGE#sha256:}"
docker tag "$IMAGE" "$TAG"
python3 - "$ENV_FILE" "$IMAGE" <<'PY'
import os
import pathlib
import sys
import tempfile
target = pathlib.Path(sys.argv[1])
lines = target.read_text().splitlines() if target.exists() else []
lines = [line for line in lines if not line.startswith('CHECKER_RUNTIME_IMAGE=')]
lines.append('CHECKER_RUNTIME_IMAGE=' + sys.argv[2])
fd, temporary = tempfile.mkstemp(prefix='.runtime-', dir=str(target.parent))
try:
    with os.fdopen(fd, 'w') as stream:
        stream.write('\n'.join(lines) + '\n')
    os.chmod(temporary, 0o600)
    os.replace(temporary, target)
finally:
    if os.path.exists(temporary):
        os.unlink(temporary)
PY
echo "Retained collector runtime as $TAG"
