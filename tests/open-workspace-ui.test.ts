import {expect, test} from 'bun:test';
import {readFile} from 'node:fs/promises';
import {WORKSPACE_TARGET_LIMIT} from '../src/open-workspace-contract.ts';
import {enCatalog} from '../web/catalog-en.ts';
import {koCatalog} from '../web/catalog-ko.ts';

test('native owner tabs scroll in their own strip and keep titles on one ellipsized line', async () => {
  const css = await readFile(new URL('../web/styles.css', import.meta.url), 'utf8');
  const rail = /\.owner-tabs\s*\{([^}]+)\}/.exec(css)?.[1];
  const title = /\.owner-tabs \[data-title\]\s*\{([^}]+)\}/.exec(css)?.[1];
  expect(rail).toMatch(/min-width:\s*0/);
  expect(rail).toMatch(/flex-wrap:\s*nowrap/);
  expect(rail).toMatch(/overflow:\s*auto hidden/);
  expect(title).toMatch(/white-space:\s*nowrap/);
  expect(title).toMatch(/overflow:\s*hidden/);
  expect(title).toMatch(/text-overflow:\s*ellipsis/);
  expect(css).toMatch(/\[data-owner-multiple\]>\.topbar[^{}]+\{display:\s*none\}/);
  expect(css).not.toContain('.owner-list');
  expect(css).not.toContain('.owner-stage iframe');
});

test('the owner header language picker keeps the shared compact width', async () => {
  const css = await readFile(new URL('../web/styles.css', import.meta.url), 'utf8');
  const picker = /\[data-owner-workspace\]>\.topbar>#settings-language\s*\{([^}]+)\}/.exec(css)?.[1];
  expect(picker).toMatch(/min-width:\s*6rem/);
  expect(picker).toMatch(/max-width:\s*12rem/);
  expect(picker).toMatch(/flex:\s*none/);
  expect(css).toMatch(/\.topbar>#settings-language\s*\{[^}]*width:\s*auto/);
});

test('registry validation and admission share one application bound and keep the machine entries', async () => {
  const source = await readFile(new URL('../web/owner-workspace.ts', import.meta.url), 'utf8');
  const contract = await readFile(new URL('../src/open-workspace-contract.ts', import.meta.url), 'utf8');
  expect(WORKSPACE_TARGET_LIMIT).toBe(32);
  expect(source).toContain('value.targets.length > WORKSPACE_TARGET_LIMIT');
  expect(contract).not.toContain('WORKSPACE_MOUNT_LIMIT');
  expect(enCatalog.WORKSPACE_MOUNT_LIMIT).toBeUndefined();
  expect(koCatalog.WORKSPACE_MOUNT_LIMIT).toBeUndefined();
  for (const key of ['WORKSPACE_TARGET_LIMIT', 'FRONT_QUERY_REFUSED']) {
    expect(enCatalog[key]).toBe(key);
    expect(koCatalog[key]).toBe(key);
  }
});
