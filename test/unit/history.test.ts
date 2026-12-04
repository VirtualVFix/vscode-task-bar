import * as assert from 'node:assert/strict';
import { historyIdsToKeep, isConfirmedRead } from '../../src/integration/history';
import { taskId, WORKSPACE_FOLDER_KEY, type ParseResult } from '../../src/model';
import { FOLDER_A, FOLDER_B, makeEntry } from './helpers';

const alphaTest = taskId(FOLDER_A.key, 'test');
const alphaBuild = taskId(FOLDER_A.key, 'build');
const betaLint = taskId(FOLDER_B.key, 'lint');
const betaGone = taskId(FOLDER_B.key, 'removed from beta');
const leftFolder = taskId('file:///ws/gamma', 'task of a folder that left');

function sorted(ids: Iterable<string>): string[] {
  return [...ids].sort();
}

describe('historyIdsToKeep', () => {
  it('keeps the id of a loaded task', () => {
    const kept = historyIdsToKeep([betaLint], new Set([betaLint]), []);
    assert.deepEqual(sorted(kept), [betaLint]);
  });

  it('prunes a task removed from a confirmed folder', () => {
    const kept = historyIdsToKeep([betaLint, betaGone], new Set([betaLint]), []);
    assert.deepEqual(sorted(kept), [betaLint]);
  });

  it('prunes the tasks of a folder that left the workspace', () => {
    const kept = historyIdsToKeep([betaLint, leftFolder], new Set([betaLint]), [FOLDER_A.key]);
    assert.deepEqual(sorted(kept), [betaLint]);
  });

  it('TB-05: keeps every history id of a folder whose task file was not confirmed', () => {
    const kept = historyIdsToKeep([alphaTest, alphaBuild, betaLint], new Set([betaLint]), [FOLDER_A.key]);
    assert.deepEqual(sorted(kept), sorted([alphaTest, alphaBuild, betaLint]));
  });

  it('TB-05: keeps an unconfirmed folder id that is loaded and one that is not', () => {
    const kept = historyIdsToKeep([alphaTest, alphaBuild], new Set([alphaTest]), [FOLDER_A.key]);
    assert.deepEqual(sorted(kept), sorted([alphaTest, alphaBuild]));
  });

  it('TB-05: keeps the workspace file tasks while the workspace file is not confirmed', () => {
    const workspaceTask = taskId(WORKSPACE_FOLDER_KEY, 'workspace hello');
    const kept = historyIdsToKeep([workspaceTask, betaLint], new Set([betaLint]), [WORKSPACE_FOLDER_KEY]);
    assert.deepEqual(sorted(kept), sorted([workspaceTask, betaLint]));
  });

  it('TB-05: keeps an unconfirmed folder id whose label contains a bar', () => {
    const barred = taskId(FOLDER_A.key, 'build | release');
    const kept = historyIdsToKeep([barred], new Set(), [FOLDER_A.key]);
    assert.deepEqual(sorted(kept), [barred]);
  });

  it('TB-05: keeps the unconfirmed folders and prunes the confirmed ones in one write', () => {
    const kept = historyIdsToKeep([alphaTest, betaLint, betaGone, leftFolder], new Set([betaLint]), [FOLDER_A.key]);
    assert.deepEqual(sorted(kept), sorted([alphaTest, betaLint]));
  });

  it('prunes a folder whose key only starts like an unconfirmed folder key', () => {
    const lookalike = taskId(`${FOLDER_A.key}2`, 'test');
    const kept = historyIdsToKeep([lookalike], new Set(), [FOLDER_A.key]);
    assert.deepEqual(sorted(kept), []);
  });

  it('returns only ids that were in the history', () => {
    const kept = historyIdsToKeep([betaLint], new Set([betaLint, alphaTest]), [FOLDER_A.key]);
    assert.deepEqual(sorted(kept), [betaLint]);
  });

  it('returns nothing for an empty history', () => {
    assert.deepEqual(sorted(historyIdsToKeep([], new Set([betaLint]), [FOLDER_A.key])), []);
  });

  it('TB-05: keeps a unicode label of an unconfirmed folder', () => {
    const unicode = taskId(FOLDER_A.key, 'сборка 🚀 構築');
    const kept = historyIdsToKeep([unicode], new Set(), [FOLDER_A.key]);
    assert.deepEqual(sorted(kept), [unicode]);
  });
});

describe('isConfirmedRead', () => {
  const result = (complete: boolean, withWarning = false): ParseResult => ({
    entries: [makeEntry(FOLDER_A.key, 'test', 0)],
    warnings: withWarning ? [{ message: 'Duplicate label "test", ignored.' }] : [],
    complete,
  });

  it('confirms a file that was read and parsed completely', () => {
    assert.equal(isConfirmedRead('{ "tasks": [] }', result(true)), true);
  });

  it('confirms a complete parse that has warnings, like a duplicate label', () => {
    assert.equal(isConfirmedRead('{ "tasks": [] }', result(true, true)), true);
  });

  it('TB-05: does not confirm a missing or unreadable file', () => {
    assert.equal(isConfirmedRead(undefined, undefined), false);
  });

  it('TB-05: does not confirm a file whose parse threw', () => {
    assert.equal(isConfirmedRead('{ "tasks": [] }', undefined), false);
  });

  it('TB-05: does not confirm empty or whitespace-only text, which a save that is not atomic can leave', () => {
    assert.deepEqual([isConfirmedRead('', result(true)), isConfirmedRead(' \r\n\t', result(true))], [false, false]);
  });

  it('TB-05: does not confirm a parse that may have dropped entries', () => {
    assert.equal(isConfirmedRead('{ "tasks": [ { "label": "test" ', result(false)), false);
  });
});
