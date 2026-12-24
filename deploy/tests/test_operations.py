"""Offline verification. Never calls Docker, PostgreSQL or a live HTTP service."""

import hashlib
import json
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import operations as ops


class InputChecks(unittest.TestCase):
    def test_recovery_declines_real_db_and_untrusted_ids(self):
        name = "20261203T091000Z-daily-ef0102030405"
        for invalid in ("ahc_tp", "postgres", "ahc_tp_rehearsal_", "ahc_tp_rehearsal_a;"):
            with self.assertRaises(ops.Refused):
                ops.validate_restore(name, invalid)
        with self.assertRaises(ops.Refused):
            ops.validate_restore("../" + name, "ahc_tp_rehearsal_fresh")
        ops.validate_restore(name, "ahc_tp_rehearsal_fresh")
        with self.assertRaises(ops.Refused):
            ops.main(["backup", "ad-hoc"])

    def test_bad_dump_cannot_start_pg_restore(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp).resolve()
            backups = home / "backups"
            trust = home / "config/trusted"
            backups.mkdir(mode=0o700)
            trust.mkdir(parents=True)
            name = "20261203T091000Z-before-switch-aabbccddeeff"
            (backups / (name + ".dump")).write_bytes(b"modified")
            (backups / (name + ".json")).write_text("{}", encoding="ascii")
            sums = backups / (name + ".sha256")
            sums.write_text("unmodified", encoding="ascii")
            (trust / sums.name).write_text(hashlib.sha256(sums.read_bytes()).hexdigest(), encoding="ascii")
            for file in home.rglob("*"):
                if file.is_file():
                    file.chmod(0o600)
            before = ops.checked

            def checked(path, *, directory=False, private=False):
                # Windows has no Unix owner/group mode. Other filesystem checks remain active.
                return before(path, directory=directory, private=private and sys.platform != "win32")

            with patch.object(ops, "checked", checked), patch.object(ops, "LAB", home), patch.object(ops, "command") as cmd:
                with self.assertRaisesRegex(ops.Refused, "Backup verification"):
                    ops.restore(name, "ahc_tp_rehearsal_fresh")
                cmd.assert_not_called()

    def test_real_campus_matches_node_manifest(self):
        root = Path(__file__).resolve().parents[2] / "assets"
        release, names = ops.manifest(root / "staging")
        self.assertEqual(release, ops.read(root / "ready.json")["release"])
        self.assertIn("ATTRIBUTION.md", names)
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp).resolve()
            shutil.copytree(root / "staging", base / "a")
            zones = {item["id"]: {"kind": "Open"} for item in ops.read(base / "a/campus.json")["zones"]}
            state = {"slot": "a", "release": release, "pending": [], "zones": zones}
            control = base / "active.json"
            control.write_text(json.dumps(state), encoding="utf-8")
            self.assertEqual(ops.snapshot(base)["campus"], "thu")
            (base / "a/ATTRIBUTION.md").write_text("modified", encoding="ascii")
            with self.assertRaisesRegex(ops.Refused, "digest"):
                ops.snapshot(base)
            state["pending"] = [{"kind": "ReconcileCampus"}]
            control.write_text(json.dumps(state), encoding="utf-8")
            with self.assertRaisesRegex(ops.Refused, "pending maintenance"):
                ops.snapshot(base)

    def test_maintenance_and_backup_cannot_overlap(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(ops, "ASSETS", Path(tmp).resolve()):
            with ops.maintenance_lock():
                with self.assertRaises(FileExistsError), ops.maintenance_lock():
                    self.fail("A second operation must wait")
            self.assertFalse((ops.ASSETS / ".publish-lock").exists())

    def test_flyway_history_matches_schema_and_archives(self):
        db = ops.Database("local", "ahc_tp", "123")
        for catalog in ops.CATALOGS:
            version = 2 if "circle_arrivals" in catalog else 3
            args = ["160002|123", "ahc_tp|ahc_tp|t|t|t", "\n".join(sorted(catalog))]
            history = "\n".join(f"{i}|{i}|123|t" for i in range(1, version + 1))
            with patch.object(ops.Database, "sql", side_effect=args + [history]):
                self.assertEqual(db.check(empty=False), ops.digest(history.encode()))
            with patch.object(ops.Database, "sql", side_effect=args + [history.rsplit("\n", 1)[0]]):
                with self.assertRaisesRegex(ops.Refused, "Flyway"):
                    db.check(empty=False)

    def test_invalid_inputs_and_mismatched_catalog(self):
        with self.assertRaises(ops.Refused):
            ops.decode(b'{"release":"a","release":"b"}')
        with patch.object(ops.Database, "sql", side_effect=["160002|123", "ahc_tp|ahc_tp|t|t|t", "alien"]):
            with self.assertRaisesRegex(ops.Refused, "Unrecognized"):
                ops.Database("local", "ahc_tp", "123").check(empty=False)
        with patch.object(ops.Database, "sql", return_value="160002|999"):
            with self.assertRaisesRegex(ops.Refused, "cluster"):
                ops.Database("local", "ahc_tp", "123").check(empty=True)


class BackupTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name).resolve()
        self.db = Mock(name="ahc_tp", cluster="123", container="pg")
        self.db.name = "ahc_tp"
        self.db.check.return_value = "verified-history"
        self.db.sql.return_value = "160016"
        self.app = Mock(offsite="sftp@test.invalid:/backup")
        self.app.record.return_value = {"commit": "1" * 40}
        self.entries = {"last-backup.json": {"id": "previous"}}
        self.archive = "; Dumped from database version: 16.16\n" + "".join(
            f"{index}; 1259 16422 TABLE public {table} ahc_tp\n" for index, table in enumerate(ops.TABLES))

        def record(path, data):
            self.entries[path.name] = data.copy()
            if path.parent == self.root:
                path.write_text(json.dumps(data), encoding="ascii")

        before = ops.checked

        def checked(path, *, directory=False, private=False):
            return before(path, directory=directory, private=private and sys.platform != "win32")

        self.cmd = Mock(return_value=self.archive.encode())
        for name, value in dict(command=self.cmd, production=Mock(return_value=self.db),
                                checked=checked, BACKUPS=self.root, ASSETS=self.root, STATE=self.root / "state",
                                atomic=record, snapshot=Mock(return_value={"campus": "thu"})).items():
            hook = patch.object(ops, name, value)
            hook.start()
            self.addCleanup(hook.stop)

    def test_dump_interruption_preserves_previous_record(self):
        self.db.execute.side_effect = ops.Refused("interrupted")
        with self.assertRaisesRegex(ops.Refused, "interrupted"):
            ops.backup(self.app, "daily")
        self.assertEqual(self.entries["backup.json"]["local"], "failed")
        self.assertEqual(self.entries["backup.json"]["offsite"], "skipped")
        self.assertEqual(self.entries["last-backup.json"]["id"], "previous")
        self.assertEqual(list(self.root.glob("*.dump")), [])

    def test_offsite_failure_keeps_verified_local_dump(self):
        self.db.execute.side_effect = lambda *args, sink, **kwargs: sink.write(b"PGDMP")
        with patch.object(ops, "replicate", side_effect=ops.Refused("checksum")):
            with self.assertRaisesRegex(ops.Refused, "checksum"):
                ops.backup(self.app, "before-release")
        self.assertEqual(self.entries["backup.json"]["local"], "ok")
        self.assertEqual(self.entries["backup.json"]["offsite"], "failed")
        self.assertEqual(self.entries["last-backup.json"]["id"], "previous")
        self.assertEqual(next(self.root.glob("*.dump")).read_bytes(), b"PGDMP")

    def test_bad_catalog_and_wrong_postgres_version(self):
        dump = self.root / "probe.dump"
        dump.write_bytes(b"PGDMP")
        ops.validate_archive(self.db, dump)
        self.cmd.return_value = (self.archive + "91; 1259 16501 TABLE public retired_v1 ahc_tp\n").encode()
        ops.validate_archive(self.db, dump)
        self.cmd.return_value = (self.archive + "92; 1259 16502 TABLE public retired_v2 ahc_tp\n").encode()
        ops.validate_archive(self.db, dump)
        for text in (self.archive.replace("accounts ", "other "), self.archive.replace("16.16", "15.2"),
                     self.archive + "92; 1259 16502 TABLE public retired_v9 ahc_tp\n"):
            self.cmd.return_value = text.encode()
            with self.assertRaisesRegex(ops.Refused, "archive catalog"):
                ops.validate_archive(self.db, dump)


class ReleaseEntryTests(unittest.TestCase):
    def test_apply_and_rollback_forward_locked_version_records(self):
        with tempfile.TemporaryDirectory() as scratch:
            state = Path(scratch).resolve()
            here = ops.ROOT / "releases" / ("c" * 40)
            with (patch.object(ops, "HERE", here), patch.object(ops, "STATE", state),
                  patch.object(ops.os, "umask"), patch.object(ops, "lock"),
                  patch.object(ops, "checked", side_effect=lambda path, **kwargs: path),
                  patch.object(ops, "verify_release"), patch.object(ops, "apply", autospec=True) as switch):
                ops.main(["release", "apply"])
                switch.assert_called_once_with("apply", {})
                records = {"current": {"commit": "a" * 40}, "previous": {"commit": "b" * 40}}
                (state / "versions.json").write_text(json.dumps(records), encoding="utf-8")
                phase = state / "phase.json"
                for action in ("apply", "rollback"):
                    with self.subTest(action=action):
                        switch.reset_mock()
                        phase.write_text('{"stage":"recovered"}', encoding="utf-8")
                        ops.main(["release", action])
                        switch.assert_called_once_with(action, records)
                        switch.reset_mock()
                        phase.write_text('{"stage":"failure-closed"}', encoding="utf-8")
                        with self.assertRaisesRegex(ops.Refused, "interrupted deployment"):
                            ops.main(["release", action])
                        switch.assert_not_called()


class SwitchTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        path = Path(scratch.name)
        self.old = Mock(commit="a" * 40, folder=path, cluster="123", env={"AHC_DOMAIN": "test.invalid", "AHC_POSTGRES_SHA256": "1"})
        self.new = Mock(commit="b" * 40, folder=path, cluster="123", env=self.old.env)
        self.new.compose.return_value = ""
        self.records = {"current": self.old.record(), "previous": None}
        db = Mock()
        db.check.return_value = "history"
        db.sql.return_value = "1"
        self.mocked = {}
        overrides = dict(BACKUPS=path, ROOT=path, production=Mock(return_value=db),
                         recorded=Mock(return_value=self.old), version=Mock(return_value=self.new),
                         inspect=Mock(return_value={"Image": self.old.image}), approved=Mock(return_value=True),
                         snapshot=Mock(return_value={"active": {"release": "release"}}))
        for name in ("phase", "close_gate", "stop", "start", "backup"):
            overrides[name] = Mock()
        for key, value in overrides.items():
            hook = patch.object(ops, key, value)
            self.mocked[key] = hook.start()
            self.addCleanup(hook.stop)

    def test_failed_probe_only_recovers_reviewed_version_and_still_fails(self):
        self.mocked["start"].side_effect = [ops.Refused("503"), None]
        with self.assertRaisesRegex(ops.Refused, "503"):
            ops.apply("apply", self.records)
        self.assertEqual([call.args[0] for call in self.mocked["start"].call_args_list], [self.new, self.old])
        self.assertEqual(self.mocked["phase"].call_args.args[0], "recovered")
        self.mocked["backup"].assert_called_once_with(self.old, "before-release")

    def test_unverified_reverse_compatibility_stays_closed(self):
        self.mocked["start"].side_effect = ops.Refused("503")
        self.mocked["approved"].side_effect = [True, False]
        with self.assertRaisesRegex(ops.Refused, "503"):
            ops.apply("apply", self.records)
        self.assertEqual(self.mocked["start"].call_count, 1)
        self.assertEqual(self.mocked["phase"].call_args.args[0], "failure-closed")
        self.assertEqual(self.mocked["close_gate"].call_count, 2)

    def test_backup_interruption_restarts_only_original(self):
        self.mocked["backup"].side_effect = ops.Refused("no backup")
        with self.assertRaisesRegex(ops.Refused, "no backup"):
            ops.apply("apply", self.records)
        self.mocked["start"].assert_called_once_with(self.old, "release", None)

    def test_wrong_target_never_closes_an_open_gate(self):
        self.mocked["approved"].return_value = False
        with self.assertRaisesRegex(ops.Refused, "review"):
            ops.apply("apply", self.records)
        self.mocked["close_gate"].assert_not_called()
        self.mocked["stop"].assert_not_called()


if __name__ == "__main__":
    unittest.main()
