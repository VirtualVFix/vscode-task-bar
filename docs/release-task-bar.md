# Task Bar releases

**Project files**:

> [CHANGELOG.md](../CHANGELOG.md): the changes of each version, and the Unreleased section the release workflow reads
> [ci.yml](../.github/workflows/ci.yml): checks every push to `main` and every pull request
> [release.yml](../.github/workflows/release.yml): bumps the version and publishes a release
> [release-changelog.mjs](../scripts/release-changelog.mjs): turns Unreleased into the new version and writes the release notes
> [release-github.mjs](../scripts/release-github.mjs): records the `.vsix` digest, verifies the `.vsix` against the record, checks an earlier attempt's tag and makes the GitHub Release hold the recorded `.vsix` and the notes of `release-notes.md`

How Task Bar is checked, versioned and released. Two GitHub Actions workflows do the work. CI runs on every push to `main` and every pull request. The release workflow runs only when you start it, runs CI first, and is the only thing that changes the version.

## Links
- [Publishing extensions](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)
- [Marketplace publisher management](https://marketplace.visualstudio.com/manage)
- [Task Bar on GitHub](https://github.com/VirtualVFix/vscode-task-bar)

## CI
`ci.yml` has two jobs. Both run on macOS, because the integration tests open a real VS Code window.

`check` runs these steps:

1. `npm ci`, `npm run typecheck`, `npm run lint`
2. `npm run test:unit`
3. The identity check, see below
4. `npm run package`, with the `.vsix` kept as the `vsix` artifact of the run

`integration` runs `npm run test:integration` once on the newest VS Code (`stable`) and once on `1.81.0`, the oldest version Task Bar supports. Both runs must pass. One failing doesn't cancel the other, so each result shows.

Every action in both workflows is pinned to a full commit SHA, with its version in a comment.

## Identity check
The identity check runs on pushes to `main` and in the release workflow, which calls CI. It doesn't run on pull requests. Pull requests skip it because their commits belong to the contributor.

It fails when:

- an author or committer is not the owner's no-reply address
- a commit message has an AI attribution line
- a tracked file holds an email address

`package-lock.json` is left out of the address search, because the registry metadata in it has third-party addresses of package authors and maintainers. A match prints as file and line only, never the value, because the log is public and the file and line are enough to find it.

## Artifacts
- `vsix` comes from CI. It is the `.vsix` of the commit CI ran on, so it has the version before the bump. It shows that the package builds, and it isn't what a release ships.
- `release-vsix` comes from the release workflow's build job. It is the release candidate: built after the bump, so it has the new version. A dry run produces it. The release and publish jobs use this file, and the GitHub Release gets it.
- `release-files` holds `package.json`, `package-lock.json`, `CHANGELOG.md`, the release notes and `release-asset.json`, all after the bump. The release job commits the first three. `release-asset.json` records the name and the SHA-256 of the built `.vsix`, and the job summary of the build prints both. The release job checks the `.vsix` it publishes against this record.

## Changelog
Every change that users or maintainers notice gets a line under `## Unreleased` at the top of the version list in `CHANGELOG.md`, in the same commit as the change. Add the heading when it isn't there. The release workflow refuses to run when the section is missing or empty, so every release has notes.

## Cutting a release
1. Check that CI is green on `main` and that `## Unreleased` lists everything in the release.
2. Open Actions > Release > Run workflow, on `main`.
3. Pick the bump: `patch` for fixes, `minor` for new features or changed settings, `major` for breaking changes after 1.0.
4. Leave Publish off until the Marketplace setup below is done. Turn Dry run on to try the workflow without pushing anything.

The workflow has four jobs:

1. `ci` runs `ci.yml`. The next jobs wait for it.
2. `build` has read access only. It stops when the run isn't on `main`. It checks out the commit CI tested, not whatever `main` points to by now, and checks that `HEAD` is that commit. Then it runs `npm ci` and `npm version <bump>`, moves `## Unreleased` into the new version with `release-changelog.mjs`, runs `npm run test:unit` on that bumped tree in a step of its own, builds `vscode-task-bar-<version>.vsix`, records its name and SHA-256 in `release-asset.json` with `scripts/release-github.mjs record`, and uploads `release-vsix`, which holds exactly that one `.vsix` and no other file, and `release-files`. A failing unit test stops the run before the `release` job. The job summary names the tested commit, the parent of the bump and the recorded name and digest.
3. `release` is the only job that can write, and a dry run skips it. It runs no npm, so no package script sees the token. It first runs `release-github.mjs verify <version>`: the one `.vsix` here must be the recorded one, see below. Then it checks that the `.vsix` and `package.json` both have the new version, that `version` and `packages[""].version` in `package-lock.json` are the new version too, and that only the three files differ from the tested commit. In `package.json` and `package-lock.json` only the version fields may change: any other difference from the tested commit stops the job before the commit. `release-github.mjs check-tag` checks that the `.vsix` is the recorded one and, when the tag already exists, that the tag is ours, see below. The job then commits `Release <version>` as Mr.ToxFox with the owner's no-reply address, tags `v<version>`, pushes both, and runs `release-github.mjs github-release`. That creates the GitHub Release `v<version>` as a draft with the notes and no files, uploads the `.vsix`, checks the uploaded file against the record and only then publishes the release.
4. `publish` runs only with Publish on and no dry run. It installs the locked `vsce` with `npm ci --ignore-scripts`, downloads `release-vsix`, downloads `release-files` into a `release-files` folder (so the tested `package.json` stays the one in the working directory), runs `release-github.mjs verify <version> release-files/release-asset.json` on the `.vsix` and publishes it to the VS Code Marketplace with `npm exec --no -- vsce publish`, which never downloads a tool from the registry.

A dry run ends after the `build` job. Its `.vsix` is the `release-vsix` artifact of the run, with the new version. Only one release run goes at a time.

The commit and the tag go in one atomic push, `git push --atomic origin HEAD:refs/heads/main refs/tags/v<version>`, with no force. When `main` has moved since CI ran, the push is refused and no tag is created. Neither main nor the tag changes, and you start the release again from the new `main`.

## Retrying a failed release
When the GitHub Release step fails after the push, `main` and the tag are already in place. Re-run the failed job from the run's page. Don't start a new release run, because it would bump the version again.

The re-run first runs `scripts/release-github.mjs check-tag`, which starts with the same `.vsix` check as `verify`, see below. When tag `v<version>` already exists, it must also be ours:

- Its commit is on `main`: reachable from the `main` the release job's checkout fetched. When `main` was not fetched, the tag can't be checked and the run stops.
- Its commit has exactly one parent, the tested commit. A merge commit, or a commit on top of any other commit, is refused.
- It differs from the tested commit only in `package.json`, `package-lock.json` and `CHANGELOG.md`.
- Those three files are, byte for byte, the files the build made. So the version and the `CHANGELOG.md` section are the intended bump, and nothing else came along.

A tag that sits on a release commit which never reached `main` fails the first check, so a tag made by hand can't pass for ours. When all of that holds, the push is skipped. Anything else stops the run with a message, and nothing is changed.

`verify <version> [<record>]` is the `.vsix` check that the release job, `check-tag`, `github-release` and the publish job all run before they use the file. It runs no git and no gh. It passes when:

- The record, `release-asset.json` by default, names `<name>-<version>.vsix`, with `<name>` from `package.json`.
- That is the only `.vsix` in the working directory, so a wildcard upload or a stray file can't bring in another package.
- Its SHA-256 is the recorded one.
- The `extension/package.json` inside the `.vsix` has the release version, and `name`, `publisher`, `main`, `engines` and `contributes` equal those of `package.json`, compared as JSON so key order and formatting don't matter. Fields the packager adds are not compared. The version is checked against the release version and not against `package.json`, because in the publish job that file is the tested commit's, one version behind.
- The file is a readable zip archive that holds `extension/package.json` exactly once.

Then `scripts/release-github.mjs github-release` finishes the GitHub Release, step by step:

1. It runs the `verify` check before any call to GitHub, so a file other than the recorded one is never uploaded.
2. When there is no release, it creates a draft release with the notes and no files.
3. When the release exists, it compares the release's notes with `release-notes.md`, ignoring one trailing newline. When they differ, it replaces them from the file. A failed replacement fails the job and leaves a draft unpublished.
4. It downloads the recorded asset from the release and compares its SHA-256 with the record.
5. When the asset is missing, unfinished or downloads to bytes that are not the recorded file, it uploads the `.vsix` again with `--clobber` and checks the download again. A second mismatch fails the job.
6. Only then is a draft published, or an existing published release accepted. A published release whose `.vsix` was wrong gets the right one.

A failed download says nothing about the asset: GitHub can be briefly unreachable. So a listed, finished asset that won't download is tried 3 times, with pauses of 1 and 2 seconds. When all 3 fail, the run stops without replacing the asset and without publishing, and the message says the asset was not replaced. Re-run the failed jobs. When the asset can never be downloaded and every re-run stops there, delete the asset on the release page and re-run, and the next run uploads it again. When the download that checks a fresh upload keeps failing, the asset is uploaded but couldn't be checked, so the release stays a draft until a re-run checks it.

So a run that stopped between the upload and the publish leaves a draft that the next re-run completes, and a re-run of the whole workflow also gets to the publish job.

A re-run of the whole workflow builds the `.vsix` again. Its digest can differ from the file an earlier attempt uploaded, even for the same commit. The release then holds a file other than the recorded one, so the script replaces it. Re-running only the failed job reuses the recorded file. Once the publish job has passed, don't re-run the whole workflow: the GitHub Release would get the new file, while the Marketplace keeps the one it already has.

A failed publish job is re-run the same way. `--skip-duplicate` keeps a version that is already on the Marketplace from being an error.

## Marketplace setup
Needed once, before the first run with Publish on:

1. Sign in at [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage) with a Microsoft account.
2. Create a publisher with the ID `virtualvfix`. It must match `publisher` in `package.json` and can't be changed later.
3. In the publisher's settings, add a Trusted Publishing policy: owner `VirtualVFix`, repository `vscode-task-bar`, workflow file `release.yml`, no environment.

The workflow signs in with GitHub's OIDC token (`vsce publish --oidc`), so the repository holds no Marketplace secret. Azure DevOps personal access tokens don't work for this after December 1, 2026.

To publish a version by hand instead, download the `.vsix` from its GitHub Release and upload it on the publisher management page.

## Dependency advisories
Advisories in dev dependencies are handled with `overrides` in `package.json`. They pin `glob`, `serialize-javascript` and `diff` to fixed releases, because mocha and `@vscode/test-cli` ask for older ones.

Two minimatch advisories, GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4, have no fixed release yet, so they stay open upstream. They are dev-only. minimatch only matches glob patterns this project writes itself, in mocha's spec lookup, the test CLI's file list and `vsce`'s `.vscodeignore`. None of those patterns comes from outside the repository, and minimatch isn't in the `.vsix`. The only third-party code in the `.vsix` is `jsonc-parser`, listed in `ThirdPartyNotices.txt`.

## Undoing a release
- A wrong GitHub Release: delete it on GitHub, delete the tag with `git push origin :refs/tags/v<version>`, then revert the `Release <version>` commit.
- A wrong Marketplace version: publish a fixed version. On the Marketplace a version number can't be reused, and Unpublish hides the whole extension.
