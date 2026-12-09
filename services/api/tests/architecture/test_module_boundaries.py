"""Enforce the module rules of ADR-0002 and CONTRIBUTING.md by reading imports."""

from __future__ import annotations

import ast
from collections.abc import Iterator
from pathlib import Path

import pytest

SRC = Path(__file__).resolve().parents[2] / "src" / "buddy_coach"
INFRASTRUCTURE = {"core", "health", "science"}
# What a module may import from another module. Tables and repositories stay private.
PUBLIC_SUBMODULES = {"service", "schemas", "deps", "events", "domain"}
FRAMEWORK_PACKAGES = ("sqlalchemy", "fastapi", "starlette", "httpx", "asyncpg")


def _modules() -> list[str]:
    return sorted(p.name for p in SRC.iterdir() if p.is_dir() and (p / "__init__.py").exists())


def _imports(path: Path) -> Iterator[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            yield from (alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            yield node.module


def _files(module: str) -> Iterator[Path]:
    yield from (SRC / module).rglob("*.py")


@pytest.mark.parametrize("module", _modules())
def test_modules_only_use_public_parts_of_other_modules(module: str) -> None:
    violations = []
    for path in _files(module):
        for name in _imports(path):
            parts = name.split(".")
            if len(parts) < 3 or parts[0] != "buddy_coach":
                continue
            other, submodule = parts[1], parts[2]
            if other in (module, *INFRASTRUCTURE):
                continue
            if submodule not in PUBLIC_SUBMODULES:
                violations.append(f"{path.relative_to(SRC)} imports {name}")
    assert violations == []


def test_core_does_not_depend_on_feature_modules() -> None:
    features = set(_modules()) - INFRASTRUCTURE
    violations = [
        f"{path.relative_to(SRC)} imports {name}"
        for path in _files("core")
        for name in _imports(path)
        if name.startswith("buddy_coach.") and name.split(".")[1] in features
    ]
    assert violations == []


def test_domain_files_are_framework_free() -> None:
    violations = [
        f"{path.relative_to(SRC)} imports {name}"
        for path in SRC.rglob("domain.py")
        for name in _imports(path)
        if name.startswith(FRAMEWORK_PACKAGES)
    ]
    assert violations == []


def test_science_engines_are_pure() -> None:
    """Engines are deterministic: no frameworks, no I/O, no clock, no other app modules."""
    forbidden_exact = {"os", "random", "time", "pathlib", "socket"}
    violations = [
        f"{path.relative_to(SRC)} imports {name}"
        for path in _files("science")
        for name in _imports(path)
        if name in forbidden_exact
        or name.startswith(FRAMEWORK_PACKAGES)
        or (name.startswith("buddy_coach.") and not name.startswith("buddy_coach.science"))
    ]
    assert violations == []


def test_nothing_imports_the_privacy_module() -> None:
    """privacy calls every module with user data; an import back would make a cycle. Only the
    app factory mounts its router."""
    violations = [
        f"{path.relative_to(SRC)} imports {name}"
        for path in SRC.rglob("*.py")
        if path.parent.name != "privacy" and path != SRC / "main.py"
        for name in _imports(path)
        if name == "buddy_coach.privacy" or name.startswith("buddy_coach.privacy.")
    ]
    assert violations == []


def test_the_coach_never_sees_photos() -> None:
    """Photos never reach the coach's model: it imports neither ``media`` nor ``recognition``.
    Only ``recognition`` sends meal photos to the vision model (ADR-0012), and it has its own
    provider code rather than the coach's."""
    forbidden = {
        "coach": ("buddy_coach.media", "buddy_coach.recognition"),
        "recognition": ("buddy_coach.coach",),
    }
    violations = [
        f"{path.relative_to(SRC)} imports {name}"
        for module, prefixes in forbidden.items()
        for path in _files(module)
        for name in _imports(path)
        if any(name == prefix or name.startswith(prefix + ".") for prefix in prefixes)
    ]
    assert violations == []


def test_provider_clients_never_log() -> None:
    """Provider clients handle codes, tokens and health data: they raise errors with fixed
    messages and never log (ADR-0008, ADR-0015)."""
    clients = [
        path
        for path in _files("integrations")
        if path.name not in {"service.py", "deps.py", "router.py", "__init__.py"}
    ]
    violations = [
        f"{path.relative_to(SRC)} imports {name}"
        for path in clients
        for name in _imports(path)
        if name == "logging" or name.startswith(("logging.", "structlog"))
    ]
    assert violations == []


def test_the_sync_history_holds_counts_and_codes_only() -> None:
    """A sync run never stores values, messages or provider answers (ADR-0015): a new column
    needs a deliberate change here."""
    from buddy_coach.integrations.models import SyncRun

    assert set(SyncRun.__table__.c.keys()) == {
        "id",
        "connection_id",
        "started_at",
        "trigger",
        "outcome",
        "created",
        "updated",
        "skipped",
        "error_code",
    }
