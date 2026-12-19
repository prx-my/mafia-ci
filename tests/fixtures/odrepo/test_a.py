import os


def test_leak():
    # Leaks state: never restores the environment.
    os.environ["MAFIA"] = "1"
