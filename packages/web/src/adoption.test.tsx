// @vitest-environment jsdom
/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import { Button } from './Button.tsx';
import { LanguageSelector } from './LanguageSelector.tsx';
import { useNotice } from './useNotice.ts';
import { cn, configureClassMerge } from './utils.ts';

afterEach(() => {
  cleanup();
  configureClassMerge(null);
});

/**
 * The drop-in gaps between the kit and the local `Button` / `Card` /
 * `LanguageSelector` / `useNotice` copies (CalDAV-Bridge, Edge-Git, Mail-Otter,
 * Agent-Router), each closed by one door.
 */
describe('configureClassMerge', () => {
  it('runs the registered merger over every cn result, so a colour override replaces the variant', () => {
    // A stand-in for twMerge: the last `text-*` colour wins.
    configureClassMerge((value) => {
      const classes = value.split(' ');
      let lastText = '';
      for (const entry of classes) if (entry.startsWith('text-[')) lastText = entry;
      return classes.filter((entry) => !entry.startsWith('text-[') || entry === lastText).join(' ');
    });
    render(
      <Button variant="ghost" className="text-[var(--color-text-muted)]">
        Go
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Go' });
    expect(button.className).toContain('text-[var(--color-text-muted)]');
    expect(button.className).not.toContain('text-[var(--color-text-secondary)]');
  });

  it('is the kit merge alone when unregistered', () => {
    expect(cn('px-4', 'px-6', 'text-[a]', 'text-[b]')).toBe('px-6 text-[a] text-[b]');
  });
});

describe('Button loadingIcon', () => {
  it('renders the given busy glyph in place of the kit spinner', () => {
    render(
      <Button loading loadingIcon={<svg data-testid="loader" />}>
        Save
      </Button>,
    );
    expect(screen.getByTestId('loader')).toBeTruthy();
    expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows nothing extra when not loading', () => {
    render(<Button loadingIcon={<svg data-testid="loader" />}>Save</Button>);
    expect(screen.queryByTestId('loader')).toBeNull();
  });
});

describe('LanguageSelector icon / compact / className', () => {
  it('wraps the control in a labelled row with the glyph', () => {
    const onChange = vi.fn();
    const { container } = render(
      <LanguageSelector
        value="de"
        onChange={onChange}
        label="Language"
        unknownLabel="Unknown"
        icon={<svg data-testid="globe" />}
        compact
        className="mt-2"
      />,
    );
    const row = container.querySelector('label');
    expect(row?.className).toContain('mt-2');
    expect(row?.className).toContain('w-full');
    expect(screen.getByTestId('globe')).toBeTruthy();
    const select = screen.getByRole('combobox', { name: 'Language' });
    expect(select.className).toContain('text-xs');
    expect((select as HTMLSelectElement).value).toBe('de');
  });

  it('puts className on the select when there is no glyph, and keeps the unknown state', () => {
    render(<LanguageSelector value={null} onChange={() => {}} label="Language" unknownLabel="Unknown" className="w-40" />);
    const select = screen.getByRole('combobox', { name: 'Language' });
    expect(select.className).toContain('w-40');
    expect(select.hasAttribute('disabled')).toBe(true);
  });

  it('renders the full-size row with an icon', () => {
    const { container } = render(
      <LanguageSelector value="en" onChange={() => {}} label="Language" unknownLabel="Unknown" icon={<svg />} />,
    );
    expect(container.querySelector('label')?.className).not.toContain('w-full');
    expect(screen.getByRole('combobox').className).toContain('w-auto');
  });
});

describe('useNotice lazy initial', () => {
  it('calls an initializer once, not on every render', () => {
    const seed = vi.fn(() => ({ kind: 'success' as const, message: 'Connected' }));
    const { result, rerender } = renderHook(() => useNotice({ initial: seed }));
    rerender();
    rerender();
    expect(seed).toHaveBeenCalledTimes(1);
    expect(result.current.notice).toEqual({ kind: 'success', message: 'Connected' });
  });
});

describe('styles.css', () => {
  const sourceDir = path.dirname(fileURLToPath(import.meta.url));
  const css = readFileSync(path.join(sourceDir, 'styles.css'), 'utf8');
  const declared = new Set([...css.matchAll(/(--color-[a-z0-9-]+):/g)].map((match) => match[1]));

  it('declares every --color-* token a kit component reads', () => {
    const used = new Set<string>();
    for (const file of readdirSync(sourceDir)) {
      if (!/\.tsx?$/.test(file) || file.includes('.test.')) continue;
      for (const match of readFileSync(path.join(sourceDir, file), 'utf8').matchAll(/var\((--color-[a-z0-9-]+)\)/g)) {
        used.add(match[1] ?? '');
      }
    }
    expect(used.size).toBeGreaterThan(10);
    expect([...used].filter((token) => !declared.has(token))).toEqual([]);
  });

  it('registers the kit animations, as overridable defaults, and scans its own directory', () => {
    expect(css).toContain('@theme default {');
    expect(css).toContain("@source './';");
    for (const name of ['fade-in', 'backdrop-in', 'slide-down']) {
      expect(css).toContain(`--animate-${name}:`);
      expect(css).toContain(`@keyframes ${name}`);
    }
  });

  it('names no utility class in a comment (the file is inside the scanned directory)', () => {
    const comments = [...css.matchAll(/\/\*[\s\S]*?\*\//g)].map((match) => match[0]).join('\n');
    expect(comments).not.toMatch(/\b(?:animate|bg|text|border|px|py|rounded)-[\w[]/);
  });
});
