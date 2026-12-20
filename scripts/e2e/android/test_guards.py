"""Harness-only tests. No app, emulator, relay or substitute service."""
import unittest
from xml.etree import ElementTree as ET
from journey import bubble, denial, one, APP, Fail
import tempfile
import hashlib
import zipfile
from pathlib import Path
from android_host import artifact
from devices import select_transport, environment
from unittest.mock import patch
import os

class Guards(unittest.TestCase):
    def test_transport_is_exact_and_online(self):
        listings = 'List of devices attached\nphysical device transport_id:1\nemulator-5624 offline transport_id:19\n'
        with self.assertRaises(Fail): select_transport(listings, 5624)
        self.assertEqual(select_transport(listings + 'emulator-5632 device product:sdk transport_id:20\n', 5632), '20')
        with self.assertRaises(Fail): select_transport(listings, 5554)

    def test_wrong_artifact_cannot_start_relay_or_devices(self):
        with tempfile.TemporaryDirectory() as t:
            p=Path(t)/'empty.apk'
            with zipfile.ZipFile(p,'w') as z: z.writestr('nothing','no app')
            with self.assertRaisesRegex(Fail,'digest mismatch'): artifact(p,'0'*64)
            with self.assertRaisesRegex(Fail,'standalone'): artifact(p,hashlib.sha256(p.read_bytes()).hexdigest())

    def test_failed_is_not_permission_denied(self):
        self.assertTrue(denial('note, 12:30, failed, Ask this contact to allow delivery: open their profile.', 'note'))
        self.assertFalse(denial('note, 12:30, failed', 'note'))
        self.assertFalse(denial('note, 12:30, delivery uncertain', 'note'))
        self.assertFalse(denial('other, 12:30, failed, Ask this contact to allow delivery', 'note'))

    def test_recipient_not_send_echo(self):
        self.assertTrue(bubble('note', 'received')('note, 03:14'))
        for s in ['note', 'note, 03:14, Sent to server', 'note late, 03:14']:
            self.assertFalse(bubble('note','received')(s))

    def test_ambiguous_or_wrong_package_is_not_actionable(self):
        root=ET.fromstring('<hierarchy/>')
        for pkg in ['com.android.settings',APP,APP]:
            ET.SubElement(root,'node',{'package':pkg,'text':'Accept','bounds':'[0,0][10,10]'})
        with self.assertRaises(Fail): one(root, lambda n:n.get('text')=='Accept')
        root.remove(root[-1]); root.remove(root[-1])
        self.assertIsNone(one(root,lambda n:n.get('text')=='Accept'))

    def test_duplicate_transport_fails_closed(self):
        row = 'emulator-5624 device product:sdk transport_id:19\n'
        with self.assertRaises(Fail): select_transport(row * 2, 5624)
        with self.assertRaises(Fail): select_transport(row + 'other device transport_id:19\n', 5624)

    def test_combined_not_sent_hint_is_specific(self):
        self.assertTrue(denial('note, 12:30, not sent, Ask this contact to allow delivery: open their profile.', 'note'))
        self.assertFalse(denial('note, 12:30, not sent, retry later', 'note'))

    def test_private_android_environment(self):
        with tempfile.TemporaryDirectory() as t, patch.dict(os.environ, {
            'ANDROID_SERIAL': 'other', 'ADB_VENDOR_KEYS': 'other', 'GOOGLE_APPLICATION_CREDENTIALS': 'other'
        }):
            root = Path(t).resolve()
            env = environment(root, root / 'sdk', 60991)
            self.assertEqual(env['ADB_SERVER_SOCKET'], 'tcp:127.0.0.1:60991')
            for name in ('HOME', 'ANDROID_AVD_HOME', 'ANDROID_USER_HOME', 'TEMP'):
                self.assertTrue(Path(env[name]).is_relative_to(root))
            self.assertFalse({'ANDROID_SERIAL', 'ADB_VENDOR_KEYS', 'GOOGLE_APPLICATION_CREDENTIALS'} & env.keys())

    def test_no_unexpected_devices_during_boot(self):
        from devices import inventory
        inventory('List of devices attached\nemulator-5624 offline', {5624})
        for serial in ['physical', 'emulator-5554']:
            with self.assertRaises(Fail): inventory('List of devices attached\n' + serial + ' device', {5624})

    def test_boot_query_retries_unavailable_shell_not_wrong_identity(self):
        from devices import booted, CommandFailed
        from unittest.mock import Mock
        d = Mock()
        d.cmd.side_effect = [CommandFailed('transport shell exited 1'), '1', 'wrong']
        self.assertFalse(booted(d, 'owned'))
        with self.assertRaisesRegex(Fail, 'identity mismatch'): booted(d, 'owned')

    def test_windows_refuses_unc_state(self):
        from run import windows_local_path
        with self.assertRaises(Fail): windows_local_path(r'\\wsl.localhost\distro\home\scratch')
        self.assertEqual(windows_local_path(r'D:\qa scratch'), r'D:\qa scratch')

if __name__=='__main__': unittest.main()
