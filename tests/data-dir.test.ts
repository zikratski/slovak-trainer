import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveDataDir } from '../tools/lib/data-dir';

describe('resolveDataDir', () => {
  it('defaults to the sibling data repository', () => {
    expect(resolveDataDir({})).toBe(path.resolve('../slovak-trainer-data'));
  });

  it('uses SLOVAK_DATA_DIR when it is set', () => {
    const custom = path.resolve('some/other/dir');
    expect(resolveDataDir({ SLOVAK_DATA_DIR: custom })).toBe(custom);
  });

  it('ignores an empty SLOVAK_DATA_DIR', () => {
    expect(resolveDataDir({ SLOVAK_DATA_DIR: '  ' })).toBe(path.resolve('../slovak-trainer-data'));
  });
});
