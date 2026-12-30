# Versioning

Format: `MAJOR.MINOR.PATCH`.

- **Source of truth:** `version` in `package.json`.
- **Mirrors** (kept in sync by `dev/release.py bump`): `package-lock.json` and the `version:` line in `SKILL.md` frontmatter.
- **Shown:** by every installer (`bin/install.js`, `scripts/install.py`, `install.sh`, `install.ps1`) from the installed copy's `package.json`, and in `SKILL.md`.

## Rules

- A merge to `main` does not release. It updates only the test page `/stg/` on `gh-pages`.
- To release, run `.github/workflows/release.yml` manually on `main`. It releases the committed version if it has no `vX.Y.Z` tag yet; otherwise it bumps first (**PATCH**, or the chosen **MINOR / MAJOR**). Do not bump patch by hand.
- The workflow first checks that the example pages in `dev/samples` are current, and stops before it publishes anything if they are not. Rebuild them with `python3 dev/tools/build_examples.py`, look at them, and merge them to `main` before a release.
- The workflow commits the bump as `Release vX.Y.Z [skip ci]`, tags `vX.Y.Z`, publishes a GitHub release with `ultimate-diagram-vX.Y.Z.zip` attached and the npm package, then publishes the live page from the tag (`playground.yml`). If the last commit on `main` has `[skip ci]` in its subject, the run releases nothing.
- Release runs queue (workflow `concurrency`), so versions never collide.
- Only the npm release and a git clone install themselves. `bin/install.js` in any other copy (such as `npx khanhchungoc/ultimate-diagraming-skill`) runs `npx ultimate-diagram@latest` instead. The mark is the empty file `bin/.released`, which the workflow adds before `npm publish`.

## Release zip (install without Node.js)

`python dev/release.py zip` builds `ultimate-diagram-vX.Y.Z.zip`: tracked skill files only (no `dev/`, `bin/`, `docs/`, `.github/`, `.claude/`). Users unzip it and run `python scripts/install.py --mode copy` (or `scripts/install.sh`, `scripts/install.ps1`), or just copy the `ultimate-diagram` folder inside the zip into their assistant's skills directory.
