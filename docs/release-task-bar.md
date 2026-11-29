# Task Bar releases

**Project files**:

> [CHANGELOG.md](../CHANGELOG.md): the changes of each version, and the Unreleased section the release workflow reads
> [ci.yml](../.github/workflows/ci.yml): checks every push and pull request
> [release.yml](../.github/workflows/release.yml): bumps the version and publishes a release

How Task Bar is checked, versioned and released. Two GitHub Actions workflows do the work. CI runs on every push to `main` and every pull request. The release workflow runs only when you start it, and it is the only thing that changes the version.

## Links
- [Publishing extensions](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)
- [Marketplace publisher management](https://marketplace.visualstudio.com/manage)
- [Task Bar on GitHub](https://github.com/VirtualVFix/vscode-task-bar)

## CI
`ci.yml` runs on macOS, because the integration tests open a real VS Code window:

1. `npm ci`, `npm run typecheck`, `npm run lint`
2. `npm run test:unit` and `npm run test:integration`
3. The identity check: author and committer are the owner's no-reply address, no AI attribution in commit messages, no email addresses in tracked files. It is skipped for pull requests from other people.
4. `npm run package`, with the `.vsix` kept as the `vsix` artifact of the run

## Changelog
Every change that users notice gets a line under `## Unreleased` at the top of the version list in `CHANGELOG.md`, in the same commit as the change. Add the heading when it isn't there. The release workflow refuses to run when the section is missing or empty, so every release has notes.

## Cutting a release
1. Check that CI is green on `main` and that `## Unreleased` lists everything in the release.
2. Open Actions > Release > Run workflow, on `main`.
3. Pick the bump: `patch` for fixes, `minor` for new features or changed settings, `major` for breaking changes after 1.0.
4. Leave Publish off until the Marketplace setup below is done. Turn Dry run on to try the workflow without pushing anything.

The workflow then:

1. runs CI
2. runs `npm version <bump>` and checks that the tag doesn't exist yet
3. renames `## Unreleased` to the new version and keeps that section as the release notes
4. builds `vscode-task-bar-<version>.vsix`
5. commits `Release <version>` as Mr.ToxFox with the owner's no-reply address, tags `v<version>` and pushes both to `main`
6. creates the GitHub Release `v<version>` with the notes and the `.vsix`
7. with Publish on, publishes the `.vsix` to the VS Code Marketplace

A dry run stops after step 4. The `.vsix` is still kept as the `vsix` artifact of the run.

## Marketplace setup
Needed once, before the first run with Publish on:

1. Sign in at [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage) with a Microsoft account.
2. Create a publisher with the ID `virtualvfix`. It must match `publisher` in `package.json` and can't be changed later.
3. In the publisher's settings, add a Trusted Publishing policy: owner `VirtualVFix`, repository `vscode-task-bar`, workflow file `release.yml`, no environment.

The workflow signs in with GitHub's OIDC token (`vsce publish --oidc`), so the repository holds no Marketplace secret. Azure DevOps personal access tokens don't work for this after December 1, 2026.

To publish a version by hand instead, download the `.vsix` from its GitHub Release and upload it on the publisher management page.

## Undoing a release
- A wrong GitHub Release: delete it on GitHub, delete the tag with `git push origin :refs/tags/v<version>`, then revert the `Release <version>` commit.
- A wrong Marketplace version: publish a fixed version. On the Marketplace a version number can't be reused, and Unpublish hides the whole extension.
