import runpy
import tempfile
import unittest
from pathlib import Path

stage = runpy.run_path(str(Path(__file__).resolve().parents[1] / "stage_resources.py"))["stage"]


class StagingTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.output = self.root / "stage"
        self.manifest = self.root / "desktop-resources.txt"
        (self.root / "web").mkdir()
        (self.root / "web/workweft-logo.png").write_bytes(b"logo")
        (self.root / "web/index.html").write_bytes(b"web")
        (self.root / "task_monitor.py").write_bytes(b"server")
        (self.root / "unlisted.txt").write_bytes(b"stay out")
        self.manifest.write_text("task_monitor.py\nweb/index.html\n")

    def test_exact_manifest(self):
        stage(self.root, self.output)
        files = {str(p.relative_to(self.output)): p.read_bytes()
                 for p in self.output.rglob("*") if p.is_file()}
        self.assertEqual(files, {"task_monitor.py": b"server", "web/index.html": b"web"})
        with self.assertRaises(FileExistsError):
            stage(self.root, self.output)

    def test_unsafe_entries(self):
        (self.root / "linked").symlink_to(self.root / "web", target_is_directory=True)
        (self.root / "web/link").symlink_to(self.root / "unlisted.txt")
        for name in ["", "task_monitor.py", "TASK_MONITOR.PY", "/etc/hosts", "web/../unlisted.txt",
                     "web//index.html", "web/link", "linked/index.html", "web", "web/.hidden",
                     "desktop/build.sh", "web\\index.html", "./web/index.html", "missing"]:
            with self.subTest(name=name):
                self.manifest.write_text("task_monitor.py\n" + name + "\n")
                with self.assertRaises(ValueError):
                    stage(self.root, self.output)
                self.assertFalse(self.output.exists())

    def test_modified_demo_is_not_bundled(self):
        (self.root / "examples").mkdir()
        for sample in ("demo.json", "development.json"):
            with self.subTest(sample=sample):
                (self.root / "examples" / sample).write_text("{}")
                self.manifest.write_text("task_monitor.py\nexamples/" + sample + "\n")
                with self.assertRaisesRegex(ValueError, "demo was modified"):
                    stage(self.root, self.output)
                self.assertFalse(self.output.exists())

    def test_no_server(self):
        self.manifest.write_text("web/index.html\n")
        with self.assertRaises(ValueError):
            stage(self.root, self.output)

    def test_no_manifest_link(self):
        self.manifest.rename(self.root / "other")
        self.manifest.symlink_to(self.root / "other")
        with self.assertRaises(ValueError):
            stage(self.root, self.output)


if __name__ == "__main__":
    unittest.main()
