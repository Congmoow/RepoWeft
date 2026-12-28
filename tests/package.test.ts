import packageJson from '../package.json' with { type: 'json' };

import { describe, expect, test } from 'vitest';

describe('npm 发布配置', () => {
  test('发布定位为 Skill-first 并保留 MCP', () => {
    expect(packageJson.description).toBe(
      'Local-first code intelligence and repository navigation for AI coding agents via Skill, CLI, and optional MCP.',
    );
    expect(packageJson.keywords).toEqual(
      expect.arrayContaining([
        'mcp',
        'model-context-protocol',
        'code-intelligence',
        'claude-code',
        'cursor',
        'codex',
      ]),
    );
    expect(packageJson.keywords).not.toContain('codemap');
  });

  test('只发布运行时产物并在直接发布前执行完整检查', () => {
    expect(packageJson.files).toEqual(['dist', 'skills']);
    expect(packageJson.bin).toEqual({ repomapper: './dist/cli.js', repoweft: './dist/cli.js' });
    expect(packageJson.scripts.prepublishOnly).toBe('pnpm check');
  });

  test('包含 npm 页面需要的仓库元数据', () => {
    expect(packageJson.author).toBe('WangZhongWu');
    expect(packageJson.repository).toEqual({
      type: 'git',
      url: 'git+https://github.com/Congmoow/RepoWeft.git',
    });
    expect(packageJson.homepage).toBe('https://github.com/Congmoow/RepoWeft#readme');
    expect(packageJson.bugs).toEqual({
      url: 'https://github.com/Congmoow/RepoWeft/issues',
    });
  });
});
