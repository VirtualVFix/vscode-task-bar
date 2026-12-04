// Keeps docs/release-task-bar.md in step with the workflows: which artifact holds which .vsix, what the
// identity check covers, and how a release recovers from a failed step.
import * as assert from 'node:assert/strict';
import { bannedWords, docHeadings, emDashLines, otherProducts, proseBlocks, readDoc, sectionText, sentences } from './docText';

/** The release guide's text, read fresh for each caller. */
function releaseDoc(): string {
  return readDoc('docs/release-task-bar.md');
}

/**
 * The text about one topic: the section under the first heading that matches `topic`, or else every
 * prose block that matches it, joined with blank lines.
 */
function region(topic: RegExp): string {
  const text = releaseDoc();
  const heading = docHeadings(text).find((h) => topic.test(h.text));
  if (heading) {
    return sectionText(text, heading.text);
  }
  return proseBlocks(text)
    .filter((block) => topic.test(block))
    .join('\n\n');
}

/** Prose blocks that name the artifact `name` in backticks. */
function blocksNaming(name: string): string[] {
  return proseBlocks(releaseDoc()).filter((block) => block.includes(`\`${name}\``));
}

describe('release guide (docs/release-task-bar.md)', () => {
  describe('artifacts (TB-18)', () => {
    it('TB-18: names the vsix artifact as CI\'s build from before the bump', () => {
      const found = blocksNaming('vsix').filter(
        (block) => /\bCI\b/.test(block) && /\b(before the bump|pre-bump|previous version|old version|current version|not bumped)\b/i.test(block),
      );
      assert.ok(found.length > 0, 'no paragraph says the `vsix` artifact is CI\'s build of the version before the bump');
    });

    it('TB-18: names release-vsix as the candidate with the bumped version', () => {
      const found = blocksNaming('release-vsix').filter((block) => /\b(candidate|bumped|new version|after the bump)\b/i.test(block));
      assert.ok(found.length > 0, 'no paragraph says the `release-vsix` artifact is the candidate with the new version');
    });

    it('TB-18: points the dry run to the release-vsix artifact', () => {
      const dryRun = proseBlocks(releaseDoc()).filter((block) => /\bdry run\b/i.test(block));
      assert.ok(
        dryRun.some((block) => block.includes('`release-vsix`')),
        'no paragraph about the dry run names the `release-vsix` artifact',
      );
      const wrong = dryRun.filter((block) => block.includes('`vsix`') && !block.includes('`release-vsix`'));
      assert.deepEqual(wrong, [], 'these dry-run paragraphs point to CI\'s `vsix` artifact only');
    });
  });

  describe('identity check (TB-28)', () => {
    const IDENTITY = /identity/i;

    it('TB-28: says the identity check runs on pushes to main and in the release workflow', () => {
      const text = region(IDENTITY);
      assert.match(text, /\bpush(es)?\b[^.]*\bmain\b/i, 'it must say the check runs on pushes to main');
      assert.match(text, /\brelease (workflow|run|job)\b|release\.yml/i, 'it must say the check runs in the release workflow');
    });

    it('TB-28: says the identity check doesn\'t run on pull requests, from anyone', () => {
      const text = region(IDENTITY);
      assert.ok(
        sentences(text).some((s) => /\bpull requests?\b/i.test(s) && /\b(not|never|no|skip\w*)\b|n't\b/i.test(s)),
        'it must say the check doesn\'t run on pull requests',
      );
      const some = sentences(text).filter(
        (s) => /\bpull requests?\b/i.test(s) && /\b(other people|others|forks?|outside contributors?)\b/i.test(s),
      );
      assert.deepEqual(some, [], 'the check skips every pull request, not only those of other people');
    });

    it('TB-28: says package-lock.json is left out because its registry metadata has third-party addresses', () => {
      const text = region(IDENTITY);
      assert.ok(text.includes('package-lock.json'), 'it must name package-lock.json');
      assert.match(text, /\bregistry\b/i, 'it must say the exception is for registry metadata');
      assert.match(text, /\b(third-party|other people's|package authors'?|maintainers'?)\b/i, 'it must say whose addresses those are');
      assert.match(text, /\baddress(es)?\b/i);
    });

    it('TB-28: says a match prints only its file and line, not the value', () => {
      const text = region(IDENTITY);
      assert.match(text, /\bfile and line\b/i, 'it must say a match prints as file and line');
      assert.match(text, /\bvalue\b/i, 'it must say the matched value isn\'t printed');
    });
  });

  describe('failed release steps (TB-16)', () => {
    it('TB-16: says the push is atomic, so a moved main leaves no tag', () => {
      const atomic = proseBlocks(releaseDoc()).filter((block) => /\batomic\w*/i.test(block));
      assert.ok(atomic.length > 0, 'no paragraph says the commit and tag are pushed atomically');
      assert.ok(
        atomic.some((block) => /\bmain\b/.test(block) && /\bno (new )?tag\b|\btag\b[^.]*\b(isn't|is not|never)\b|\bneither\b/i.test(block)),
        'the paragraph on the atomic push must say a moved main leaves no tag',
      );
    });

    it('TB-16: describes re-running the failed job after a failed GitHub Release step', () => {
      const text = region(/\b(retry|re-?run)\w*/i);
      assert.match(text, /\bre-?run\b/i, 'it must say to re-run the failed job');
      assert.match(text, /\bGitHub Release\b/, 'it must name the GitHub Release step');
      assert.match(text, /\bfail\w*/i);
    });

    it('TB-16: says the retry checks the tag\'s commit, the version and the .vsix version, then creates the release', () => {
      const text = region(/\b(retry|re-?run)\w*/i);
      for (const [what, pattern] of [
        ['the existing tag', /\btag\b/i],
        ['its commit', /\bcommit\b/i],
        ['the version', /\bversion\b/i],
        ['the .vsix', /\.vsix\b/],
        ['that it then creates the release', /\bcreat\w*\b[^.]*\brelease\b/i],
      ] as const) {
        assert.match(text, pattern, `the retry text must name ${what}`);
      }
    });
  });

  describe('writing style', () => {
    it('has no em dash', () => {
      assert.deepEqual(emDashLines(releaseDoc()), []);
    });

    it('uses none of the banned words', () => {
      assert.deepEqual(bannedWords(releaseDoc()), []);
    });

    it('names no other extension or product', () => {
      assert.deepEqual(otherProducts(releaseDoc()), []);
    });
  });
});
