import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np

from fragments import fill
from workspace import read, write


class AtomicProgress(unittest.TestCase):
    def test_fragment_requires_original_rows_program_and_result(self):
        with TemporaryDirectory() as root:
            path = Path(root) / "0.part"
            rows = np.arange(12, dtype=np.uint8).reshape(3, 4)
            output = np.empty_like(rows)
            def resume(version=b"v1", start=0, ids=(2, 0, 1), inputs=rows):
                fill(path, version, start, ids, inputs, output, lambda: self.fail("不能重算掩盖损坏"))

            fill(path, b"v1", 0, (2, 0, 1), rows, output, rows.copy)
            output.fill(0)
            resume()
            np.testing.assert_array_equal(output, rows)
            for change in (dict(version=b"v2"), dict(start=3), dict(ids=(0, 1, 2)), dict(inputs=rows[::-1])):
                with self.subTest(change=change), self.assertRaises(ValueError):
                    resume(**change)
            body = path.read_bytes()
            for damaged in (body[:-4], body + b"x", body[:-8] + body[-4:] + body[-8:-4]):
                path.write_bytes(damaged)
                with self.assertRaises(ValueError):
                    resume()

    def test_windows_reader_can_release_the_previous_snapshot(self):
        with TemporaryDirectory() as root:
            target = Path(root) / "progress.json"
            write(target, {"games": 32})
            original = Path.replace
            attempts = []

            def occupied(temp, path):
                self.assertEqual(read(path), {"games": 32})
                self.assertEqual(read(temp), {"games": 64})
                attempts.append(temp)
                if len(attempts) <= 2:
                    error = PermissionError()
                    error.winerror = (5, 32)[len(attempts)-1]
                    raise error
                return original(temp, path)

            with patch.object(Path, "replace", occupied), patch("workspace.time.sleep"):
                write(target, {"games": 64})
            self.assertEqual(len(attempts), 3)
            self.assertEqual(len(set(attempts)), 1)
            self.assertEqual(read(target), {"games": 64})
            self.assertEqual(list(target.parent.iterdir()), [target])

    def test_permanent_failure_keeps_previous_snapshot(self):
        with TemporaryDirectory() as root:
            target = Path(root) / "progress.json"
            write(target, {"games": 32})
            for code in (5, 1314):
                error = PermissionError()
                error.winerror = code
                with self.subTest(code=code), patch.object(Path, "replace", side_effect=error), patch("workspace.time.sleep") as wait:
                    with self.assertRaises(PermissionError):
                        write(target, {"games": 64})
                    if code == 5:
                        self.assertGreater(wait.call_count, 0)
                        self.assertLess(sum(c.args[0] for c in wait.call_args_list), 2)
                    else:
                        wait.assert_not_called()
                    self.assertEqual(read(target), {"games": 32})
                    self.assertEqual(list(target.parent.iterdir()), [target])
