import { describe, expect, it } from 'vitest';
import { isEmptyRefs, parseLsRemote } from '../src/core/lsRemote';

const A = 'e2804a2f64a26577353fe80eb8c7d7a186befd98';
const B = '7d7dda8e385dda3f78b0ca69653664d009929fc6';
const TAG_OBJ = '4492ea490848a758e0f9c8abc022f55912ce035c';

describe('parseLsRemote', () => {
  it('reads the symref default branch, branches and tags', () => {
    const out = [
      `ref: refs/heads/main\tHEAD`,
      `${A}\tHEAD`,
      `${A}\trefs/heads/main`,
      `${B}\trefs/heads/dev`,
      `${B}\trefs/tags/v0.0.1`,
      '',
    ].join('\n');
    const refs = parseLsRemote(out);
    expect(refs.defaultBranch).toBe('main');
    expect(refs.defaultSha).toBe(A);
    expect(refs.branches).toEqual({ main: A, dev: B });
    expect(refs.tags).toEqual({ 'v0.0.1': B });
  });

  it('prefers the peeled commit for annotated tags so annotated == lightweight', () => {
    const annotated = [`${TAG_OBJ}\trefs/tags/v0.0.1`, `${B}\trefs/tags/v0.0.1^{}`].join('\n');
    const lightweight = `${B}\trefs/tags/v0.0.1`;
    expect(parseLsRemote(annotated).tags).toEqual({ 'v0.0.1': B });
    expect(parseLsRemote(annotated).tags).toEqual(parseLsRemote(lightweight).tags);
  });

  it('keeps the peeled value even if the tag object line comes after nothing else', () => {
    const out = [`${TAG_OBJ}\trefs/tags/v1`, `${B}\trefs/tags/v1^{}`, `${A}\trefs/heads/main`].join('\n');
    expect(parseLsRemote(out).tags['v1']).toBe(B);
  });

  it('handles CRLF line endings', () => {
    const out = `ref: refs/heads/main\tHEAD\r\n${A}\tHEAD\r\n${A}\trefs/heads/main\r\n${B}\trefs/tags/v1\r\n`;
    const refs = parseLsRemote(out);
    expect(refs.defaultBranch).toBe('main');
    expect(refs.branches).toEqual({ main: A });
    expect(refs.tags).toEqual({ v1: B });
  });

  it('falls back to matching the HEAD sha against branches when no symref is advertised', () => {
    const out = [`${A}\tHEAD`, `${B}\trefs/heads/dev`, `${A}\trefs/heads/main`].join('\n');
    const refs = parseLsRemote(out);
    expect(refs.defaultBranch).toBe('main');
    expect(refs.defaultSha).toBe(A);
  });

  it('prefers master when both main and master match the HEAD sha', () => {
    // (remote without symref: deterministic tie-break order is main > master > single match)
    const bothMain = [`${A}\tHEAD`, `${A}\trefs/heads/master`, `${A}\trefs/heads/main`].join('\n');
    expect(parseLsRemote(bothMain).defaultBranch).toBe('main');
    const onlyMaster = [`${A}\tHEAD`, `${A}\trefs/heads/master`].join('\n');
    expect(parseLsRemote(onlyMaster).defaultBranch).toBe('master');
    const single = [`${A}\tHEAD`, `${A}\trefs/heads/trunk`].join('\n');
    expect(parseLsRemote(single).defaultBranch).toBe('trunk');
  });

  it('leaves the default branch unknown when several branches match HEAD', () => {
    const out = [`${A}\tHEAD`, `${A}\trefs/heads/dev`, `${A}\trefs/heads/trunk`].join('\n');
    const refs = parseLsRemote(out);
    expect(refs.defaultBranch).toBeNull();
    expect(refs.defaultSha).toBeNull();
  });

  it('returns an empty snapshot for an empty output', () => {
    const refs = parseLsRemote('');
    expect(refs).toEqual({ defaultBranch: null, defaultSha: null, branches: {}, tags: {} });
    expect(isEmptyRefs(refs)).toBe(true);
  });

  it('ignores malformed lines and unknown ref namespaces', () => {
    const out = [
      'not a ref line',
      `zzzz\trefs/heads/broken`,
      `${A}\trefs/notes/commits`,
      `${A}\trefs/pull/1/head`,
      `${A}\trefs/heads/main`,
      `ref: refs/heads/main\tHEAD`,
      `${A}\tHEAD`,
    ].join('\n');
    const refs = parseLsRemote(out);
    expect(refs.branches).toEqual({ main: A });
    expect(refs.tags).toEqual({});
    expect(refs.defaultBranch).toBe('main');
  });

  it('keeps the symref branch even when HEAD sha line is missing', () => {
    const out = [`ref: refs/heads/main\tHEAD`, `${A}\trefs/heads/main`].join('\n');
    const refs = parseLsRemote(out);
    expect(refs.defaultBranch).toBe('main');
    expect(refs.defaultSha).toBe(A);
  });
});
