"""Export only allowlisted ordinary blobs from an immutable Git tree, never index/worktree files."""
from hashlib import sha1
import os
from pathlib import Path
import re
import subprocess as sp

RULES = {
    'frontend': r'package(?:-lock)?\.json|src/crypto/(?:core|engine)\.ts|src/service/[\w-]+\.ts',
    'backend': r'pom\.xml|src/main/java/[\w/-]+\.java|src/main/resources/db/migration/[\w.-]+\.sql',
    'qa': r'scripts/(?:run-delivery-smoke\.py|test-delivery-http\.mjs)|src/test/(?:java/com/digital5/ProtocolInteropTest\.java|resources/application\.properties)',
    'library': r'package(?:-lock)?\.json|tsconfig\.json|src/[\w./-]+\.tsx?',
}


def git(repo, *args):
    # Do not let GIT_DIR or ambient user/system config redirect source selection.
    return sp.check_output(['git', '--no-replace-objects', '-C', repo, *args], stderr=sp.DEVNULL,
                           env={'PATH': os.environ['PATH'], 'GIT_CONFIG_GLOBAL': os.devnull, 'GIT_CONFIG_NOSYSTEM': '1'})


def export(repo, oid, kind, dest):
    if not re.fullmatch(r'[0-9a-f]{40}', oid) or git(repo, 'cat-file', '-t', oid).strip() != (b'commit' if kind == 'library' else b'tree'):
        raise ValueError('expected exact Git object ID and type')
    files = []
    for entry in git(repo, 'ls-tree', '-rz', oid).split(b'\0'):
        if not entry:
            continue
        metadata, path = entry.split(b'\t', 1)
        name = path.decode('utf-8')
        if not re.fullmatch(RULES[kind], name):
            continue
        mode, obj, blob = metadata.split()
        if mode not in (b'100644', b'100755') or obj != b'blob' or '..' in Path(name).parts:
            raise ValueError('non-ordinary candidate input')
        data = git(repo, 'cat-file', 'blob', blob)
        target = dest / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        if sha1(b'blob %d\0' % len(data) + target.read_bytes()).hexdigest() != blob.decode():
            raise ValueError('staged blob mismatch')
        files.append(target)
    if not files:
        raise ValueError('no matching source inputs')
    return files
