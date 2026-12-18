from pathlib import Path

import pytest

from archipelago_harness import registry

EXAMPLES = Path(__file__).resolve().parent.parent / "examples" / "bots"


@pytest.fixture
def reg():
    loaded = registry.load(EXAMPLES)
    assert not loaded.errors, loaded.errors
    return loaded
