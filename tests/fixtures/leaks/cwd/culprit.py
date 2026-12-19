import os
import tempfile
import unittest


class TestMarkdownFile(unittest.TestCase):
    def test_create_file(self):
        tmp = tempfile.TemporaryDirectory()
        os.chdir(tmp.name)
        with open("Test_file.md", "w") as handle:
            handle.write("")
        self.assertTrue(os.path.exists("Test_file.md"))
        tmp.cleanup()
