#!/usr/bin/env python3
"""Recover a crashed container's lease only after Docker proves it is stopped."""
import argparse
import json
import pathlib
import re
import subprocess


def recover(state):
    lock = pathlib.Path(state) / 'worker.lock'
    if not lock.exists():
        return
    owner = json.loads(lock.read_text())
    host = owner.get('host', '')
    if not re.fullmatch(r'[a-f0-9]{12,64}', host):
        raise RuntimeError('Worker lock is not owned by a recognized container; inspect it manually')
    result = subprocess.run(['docker', 'inspect', '--type', 'container', '--format', '{{.State.Running}}', host], capture_output=True, text=True)
    if result.returncode == 0:
        if result.stdout.strip() != 'false':
            raise RuntimeError('Previous worker container is still running')
    elif not re.search(r'No such (?:object|container)', result.stderr, re.IGNORECASE):
        raise RuntimeError('Cannot verify the previous container state')
    # A replacement lease must never be removed if another process changed it.
    if json.loads(lock.read_text()) != owner:
        raise RuntimeError('Worker lock changed during recovery')
    lock.unlink()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--state', required=True)
    recover(parser.parse_args().state)
