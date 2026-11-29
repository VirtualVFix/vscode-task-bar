import * as assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, emptyView, taskId, WORKSPACE_FOLDER_KEY } from '../../src/model';

describe('model', () => {
  it('builds task ids from folder key and label', () => {
    assert.equal(taskId('file:///a', 'build'), 'file:///a|build');
    assert.equal(taskId(WORKSPACE_FOLDER_KEY, 'x'), '$workspace|x');
  });

  it('starts with an empty view on default settings', () => {
    const view = emptyView();
    assert.deepEqual(view.groups, []);
    assert.equal(view.settings, DEFAULT_SETTINGS);
  });
});
