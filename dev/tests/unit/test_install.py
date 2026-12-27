"""Unit tests for scripts/install.py link and Windows junction fallback. Run: python3 dev/tests/unit/test_install.py"""
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "scripts"))
import install  # noqa: E402


def test_windows_junction_uses_subprocess_argv() -> None:
    with tempfile.TemporaryDirectory() as d:
        root = Path(d)
        source = root / 'src & "quoted"'
        target = root / 'dst & "quoted"' / "ultimate-diagram"
        source.mkdir(parents=True)

        fake_result = subprocess.CompletedProcess(args=[], returncode=0)
        with (
            mock.patch.object(install.sys, "platform", "win32"),
            mock.patch.object(Path, "symlink_to", side_effect=OSError("no privilege")),
            mock.patch.object(os, "system", side_effect=AssertionError("os.system must not be called")),
            mock.patch.object(install.subprocess, "run", return_value=fake_result) as run_mock,
            mock.patch.object(install, "copy_skill", side_effect=AssertionError("copy fallback should not run")),
        ):
            install.create_link(source, target)

        run_mock.assert_called_once_with(
            ["cmd", "/c", "mklink", "/J", str(target), str(source)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        assert not run_mock.call_args.kwargs.get("shell", False)


def test_windows_junction_failure_falls_back_to_copy() -> None:
    with tempfile.TemporaryDirectory() as d:
        root = Path(d)
        source = root / "src"
        target = root / "dst" / "ultimate-diagram"
        source.mkdir()

        fake_result = subprocess.CompletedProcess(args=[], returncode=1)
        with (
            mock.patch.object(install.sys, "platform", "win32"),
            mock.patch.object(Path, "symlink_to", side_effect=OSError("no privilege")),
            mock.patch.object(install.subprocess, "run", return_value=fake_result),
            mock.patch.object(install, "copy_skill") as copy_mock,
        ):
            install.create_link(source, target)

        copy_mock.assert_called_once_with(source, target)


def test_posix_create_link_creates_symlink() -> None:
    if sys.platform == "win32":
        return
    with tempfile.TemporaryDirectory() as d:
        root = Path(d)
        source = root / "src"
        target = root / "link"
        source.mkdir()
        install.create_link(source, target)
        assert target.is_symlink() and target.resolve() == source.resolve()


def test_register_version_hook_merges_and_is_idempotent() -> None:
    import json
    with tempfile.TemporaryDirectory() as d:
        root = Path(d)
        settings = root / ".claude" / "settings.json"
        settings.parent.mkdir(parents=True)
        existing = {
            "theme": "dark",
            "hooks": {
                "SessionStart": [{"hooks": [{"type": "command", "command": "echo hi"}]}],
                "PreToolUse": [{"hooks": [{"type": "command", "command": "echo pre"}]}],
            },
        }
        settings.write_text(json.dumps(existing), encoding="utf-8")
        dest = root / ".claude" / "skills" / "ultimate-diagram"

        ok1, _ = install.register_version_hook("claude", settings, dest)
        ok2, _ = install.register_version_hook("claude", settings, dest)
        assert ok1 and ok2

        merged = json.loads(settings.read_text(encoding="utf-8"))
        assert merged["theme"] == "dark"
        assert len(merged["hooks"]["PreToolUse"]) == 1
        ss = merged["hooks"]["SessionStart"]
        assert len(ss) == 2, ss  # original entry + one idempotent ultimate-diagram entry
        ours = ss[1]["hooks"][0]
        assert ours["async"] is True and "--hook claude" in ours["command"]

        # Corrupt JSON must not be clobbered
        bad = root / "bad.json"
        bad.write_text("{not valid json", encoding="utf-8")
        ok_bad, msg = install.register_version_hook("gemini", bad, dest)
        assert not ok_bad and "could not parse JSON" in msg
        assert bad.read_text(encoding="utf-8") == "{not valid json"


def test_node_installer_hooks_and_no_hooks() -> None:
    import json
    repo_root = Path(__file__).resolve().parents[3]
    with tempfile.TemporaryDirectory() as d:
        proj = Path(d) / "proj"
        proj.mkdir()
        res = subprocess.run(
            ["node", str(repo_root / "bin" / "install.js"), "--project", "--target-path", str(proj),
             "--runtime", "claude", "--mode", "copy", "--claude-output", "file"],
            capture_output=True, text=True, encoding="utf-8",
        )
        assert res.returncode == 0, res.stdout + res.stderr
        settings = proj / ".claude" / "settings.json"
        assert settings.is_file()
        data = json.loads(settings.read_text(encoding="utf-8"))
        assert len(data["hooks"]["SessionStart"]) == 1
        assert data["hooks"]["SessionStart"][0]["hooks"][0]["async"] is True

        # --no-hooks skips writing settings.json
        proj2 = Path(d) / "proj2"
        proj2.mkdir()
        res2 = subprocess.run(
            ["node", str(repo_root / "bin" / "install.js"), "--project", "--target-path", str(proj2),
             "--runtime", "claude", "--mode", "copy", "--claude-output", "file", "--no-hooks"],
            capture_output=True, text=True, encoding="utf-8",
        )
        assert res2.returncode == 0, res2.stdout + res2.stderr
        assert not (proj2 / ".claude" / "settings.json").exists()


def test_save_helper_opt_in_flags() -> None:
    import json
    repo_root = Path(__file__).resolve().parents[3]
    with tempfile.TemporaryDirectory() as d:
        root = Path(d)
        # 0. Feature flag off (default): --save-helper does not write config.json
        cache0 = root / "cache0"
        proj0 = root / "proj0"
        proj0.mkdir()
        env0 = {k: v for k, v in os.environ.items() if k != "ULTIMATE_DIAGRAM_ENABLE_SAVE_HELPER"}
        env0["ULTIMATE_DIAGRAM_CACHE_DIR"] = str(cache0)
        r0 = subprocess.run(
            ["node", str(repo_root / "bin" / "install.js"), "--project", "--target-path", str(proj0),
             "--runtime", "copilot", "--mode", "copy", "--no-hooks", "--save-helper"],
            capture_output=True, text=True, encoding="utf-8", env=env0,
        )
        assert r0.returncode == 0, r0.stdout + r0.stderr
        assert not (cache0 / "config.json").exists()

        r0_py = subprocess.run(
            [sys.executable, str(repo_root / "scripts" / "install.py"), "--scope", "project",
             "--target-path", str(proj0), "--runtime", "copilot", "--mode", "copy", "--no-hooks", "--save-helper"],
            capture_output=True, text=True, encoding="utf-8", env=env0,
        )
        assert r0_py.returncode == 0, r0_py.stdout + r0_py.stderr
        assert not (cache0 / "config.json").exists()

        # 1. Feature flag on: non-interactive install without flag leaves config.json unset
        cache1 = root / "cache1"
        proj1 = root / "proj1"
        proj1.mkdir()
        env1 = {**env0, "ULTIMATE_DIAGRAM_CACHE_DIR": str(cache1), "ULTIMATE_DIAGRAM_ENABLE_SAVE_HELPER": "1"}
        r1 = subprocess.run(
            ["node", str(repo_root / "bin" / "install.js"), "--project", "--target-path", str(proj1),
             "--runtime", "copilot", "--mode", "copy", "--no-hooks"],
            capture_output=True, text=True, encoding="utf-8", env=env1,
        )
        assert r1.returncode == 0, r1.stdout + r1.stderr
        assert not (cache1 / "config.json").exists()
        assert (proj1 / ".github" / "skills" / "ultimate-diagram" / "scripts" / "save_helper.py").is_file()

        # 2. --save-helper persists true when feature flag is on (install.js)
        r2 = subprocess.run(
            ["node", str(repo_root / "bin" / "install.js"), "--project", "--target-path", str(proj1),
             "--runtime", "copilot", "--mode", "copy", "--no-hooks", "--save-helper"],
            capture_output=True, text=True, encoding="utf-8", env=env1,
        )
        assert r2.returncode == 0, r2.stdout + r2.stderr
        assert json.loads((cache1 / "config.json").read_text(encoding="utf-8"))["direct_save_helper"] is True

        # 3. --no-save-helper persists false and registers copilot hook when hooks enabled (install.py)
        cache2 = root / "cache2"
        proj2 = root / "proj2"
        proj2.mkdir()
        env2 = {**env0, "ULTIMATE_DIAGRAM_CACHE_DIR": str(cache2), "ULTIMATE_DIAGRAM_ENABLE_SAVE_HELPER": "1"}
        r3 = subprocess.run(
            [sys.executable, str(repo_root / "scripts" / "install.py"), "--scope", "project",
             "--target-path", str(proj2), "--runtime", "copilot", "--mode", "copy", "--no-save-helper"],
            capture_output=True, text=True, encoding="utf-8", env=env2,
        )
        assert r3.returncode == 0, r3.stdout + r3.stderr
        assert json.loads((cache2 / "config.json").read_text(encoding="utf-8"))["direct_save_helper"] is False
        copilot_hook = proj2 / ".github" / "hooks" / "ultimate-diagram.json"
        assert copilot_hook.is_file()
        hook_data = json.loads(copilot_hook.read_text(encoding="utf-8"))
        assert hook_data["version"] == 1
        assert "--hook copilot" in hook_data["hooks"]["sessionStart"][0]["command"]

        # 4. install.js registers copilot hook by default, skips with --no-hooks, and stops running helper
        assert not (proj1 / ".github" / "hooks" / "ultimate-diagram.json").exists()
        proj3 = root / "proj3"
        proj3.mkdir()
        stale_state = cache1 / "server.json"
        stale_state.write_text(json.dumps({"pid": 999999, "port": 19847}), encoding="utf-8")
        r4 = subprocess.run(
            ["node", str(repo_root / "bin" / "install.js"), "--project", "--target-path", str(proj3),
             "--runtime", "copilot", "--mode", "copy"],
            capture_output=True, text=True, encoding="utf-8", env=env1,
        )
        assert r4.returncode == 0, r4.stdout + r4.stderr
        assert not stale_state.exists(), "installer should clear/stop running helper state before copying"
        copilot_hook_js = proj3 / ".github" / "hooks" / "ultimate-diagram.json"
        assert copilot_hook_js.is_file()
        assert "--hook copilot" in json.loads(copilot_hook_js.read_text(encoding="utf-8"))["hooks"]["sessionStart"][0]["command"]


def test_reinstall_preserves_skill_theme_json() -> None:
    import json
    repo_root = Path(__file__).resolve().parents[3]
    with tempfile.TemporaryDirectory() as d:
        proj = Path(d) / "proj"
        proj.mkdir()
        dest = proj / ".claude" / "skills" / "ultimate-diagram"
        saved = {"tokensVersion": 1, "name": "acme", "color": {"light": {"primary": "#0e7c66"}}}

        # 1. Initial copy install via install.js, then write theme.json inside the skill folder
        r1 = subprocess.run(
            ["node", str(repo_root / "bin" / "install.js"), "--project", "--target-path", str(proj),
             "--runtime", "claude", "--mode", "copy", "--claude-output", "file", "--no-hooks"],
            capture_output=True, text=True, encoding="utf-8",
        )
        assert r1.returncode == 0, r1.stdout + r1.stderr
        theme_file = dest / "theme.json"
        theme_file.write_text(json.dumps(saved), encoding="utf-8")

        # 2. Reinstall via install.js preserves theme.json
        r2 = subprocess.run(
            ["node", str(repo_root / "bin" / "install.js"), "--project", "--target-path", str(proj),
             "--runtime", "claude", "--mode", "copy", "--claude-output", "file", "--no-hooks"],
            capture_output=True, text=True, encoding="utf-8",
        )
        assert r2.returncode == 0, r2.stdout + r2.stderr
        assert theme_file.is_file() and json.loads(theme_file.read_text(encoding="utf-8")) == saved

        # 3. Reinstall via install.py also preserves theme.json
        r3 = subprocess.run(
            [sys.executable, str(repo_root / "scripts" / "install.py"), "--scope", "project",
             "--target-path", str(proj), "--runtime", "claude", "--mode", "copy", "--claude-output", "file", "--no-hooks"],
            capture_output=True, text=True, encoding="utf-8",
        )
        assert r3.returncode == 0, r3.stdout + r3.stderr
        assert theme_file.is_file() and json.loads(theme_file.read_text(encoding="utf-8")) == saved


def test_node_installer_redirects_unreleased_copy() -> None:
    if sys.platform == "win32":  # the fake npx is a shell script
        return
    import json
    import shutil
    repo_root = Path(__file__).resolve().parents[3]
    with tempfile.TemporaryDirectory() as d:
        root = Path(d)
        pkg, home, fake, log = root / "pkg", root / "home", root / "fake", root / "npx.log"
        shutil.copytree(repo_root / "bin", pkg / "bin", ignore=shutil.ignore_patterns(".released"))
        shutil.copy(repo_root / "package.json", pkg)
        home.mkdir()
        fake.mkdir()
        npx = fake / "npx"
        npx.write_text('#!/bin/sh\nprintf "%s\\n" "$@" > "$NPX_LOG"\nexit "$NPX_EXIT"\n', encoding="utf-8")
        npx.chmod(0o755)
        env = {k: v for k, v in os.environ.items() if k != "ULTIMATE_DIAGRAM_REDIRECTED"}
        env.update(HOME=str(home), PATH=f"{fake}{os.pathsep}{env['PATH']}", NPX_LOG=str(log), NPX_EXIT="0")
        args = ["--runtime", "claude", "--claude-output", "file", "--target-path", "my project"]

        def run(**extra: str) -> subprocess.CompletedProcess:
            return subprocess.run(["node", str(pkg / "bin" / "install.js"), *args], cwd=root,
                                  capture_output=True, text=True, encoding="utf-8", env={**env, **extra})

        # No mark, no .git: hand over to npm with the same args and install nothing locally.
        res = run()
        assert res.returncode == 0, res.stdout + res.stderr
        assert log.read_text(encoding="utf-8").splitlines() == ["--yes", "ultimate-diagram@latest", *args]
        assert not any(home.iterdir())

        # A failing npx: non-zero, clear message, nothing installed.
        res = run(NPX_EXIT="7")
        assert res.returncode == 7 and "Nothing was installed" in res.stderr, res.stdout + res.stderr
        assert not any(home.iterdir())

        # With the release mark the copy installs itself.
        log.unlink()
        (pkg / "bin" / ".released").touch()
        res = run()
        assert res.returncode == 0, res.stdout + res.stderr
        assert not log.exists()
        assert (home / ".claude" / "skills" / "ultimate-diagram").exists()
        assert json.loads((home / ".claude" / "ultimate-diagram.json").read_text(encoding="utf-8"))["output"] == "file"


def main() -> None:
    test_windows_junction_uses_subprocess_argv()
    test_windows_junction_failure_falls_back_to_copy()
    test_posix_create_link_creates_symlink()
    test_register_version_hook_merges_and_is_idempotent()
    test_node_installer_hooks_and_no_hooks()
    test_save_helper_opt_in_flags()
    test_reinstall_preserves_skill_theme_json()
    test_node_installer_redirects_unreleased_copy()
    print("[PASS] install.py + install.js")


if __name__ == "__main__":
    main()
