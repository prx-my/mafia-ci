import pytest


# The generated id is "a b-1": a space inside a parametrize id.
@pytest.mark.parametrize("word,count", [("a b", 1)])
def test_param(word, count):
    assert len(word.split()) == 2
    assert count == 1
