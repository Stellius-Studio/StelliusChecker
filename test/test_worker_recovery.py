import importlib.util
import json
import pathlib
import subprocess
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('recovery', pathlib.Path(__file__).parents[1] / 'deployment' / 'recover-worker-lock.py')
recovery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recovery)


class WorkerRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.lock = pathlib.Path(self.temp.name) / 'worker.lock'
        self.lock.write_text(json.dumps({'host': 'a123456789ab', 'pid': 1, 'id': 'fixture'}))

    def test_removed_container_releases_the_lease(self):
        with patch.object(recovery.subprocess, 'run', return_value=subprocess.CompletedProcess([], 1, '', 'Error: No such container: a123456789ab')):
            recovery.recover(self.temp.name)
        self.assertFalse(self.lock.exists())

    def test_running_container_retains_the_lease(self):
        with patch.object(recovery.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, 'true\n', '')):
            with self.assertRaises(RuntimeError):
                recovery.recover(self.temp.name)
        self.assertTrue(self.lock.exists())

    def test_daemon_failure_retains_the_lease(self):
        with patch.object(recovery.subprocess, 'run', return_value=subprocess.CompletedProcess([], 1, '', 'Cannot connect to the Docker daemon')):
            with self.assertRaises(RuntimeError):
                recovery.recover(self.temp.name)
        self.assertTrue(self.lock.exists())

    def test_local_worker_is_not_mistaken_for_a_dead_container(self):
        self.lock.write_text(json.dumps({'host': 'developer-workstation', 'pid': 123, 'id': 'fixture'}))
        with self.assertRaises(RuntimeError):
            recovery.recover(self.temp.name)
        self.assertTrue(self.lock.exists())
