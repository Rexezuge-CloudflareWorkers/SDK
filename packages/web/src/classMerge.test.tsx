// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { Button } from './Button.tsx';
import { Card } from './Card.tsx';
import { Input } from './Input.tsx';
import { cn, configureClassMerge } from './utils.ts';

afterEach(() => {
  cleanup();
  configureClassMerge(null);
});

describe('cn with an arbitrary value that is not a length', () => {
  it.each([
    ['border border-[var(--c)]', 'border border-[var(--c)]'],
    ['border border-[#ff0000]', 'border border-[#ff0000]'],
    ['border border-[rgb(1,2,3)]', 'border border-[rgb(1,2,3)]'],
    ['border border-[hsl(1,2%,3%)]', 'border border-[hsl(1,2%,3%)]'],
    ['border border-[oklch(0.5_0.1_20)]', 'border border-[oklch(0.5_0.1_20)]'],
    ['border border-[color:var(--c)]', 'border border-[color:var(--c)]'],
    ['border border-[mystery]', 'border border-[mystery]'],
    ['ring-2 ring-[var(--c)]', 'ring-2 ring-[var(--c)]'],
    ['ring-2 ring-[#abc]', 'ring-2 ring-[#abc]'],
    ['focus-visible:ring-2 focus-visible:ring-[var(--x)]', 'focus-visible:ring-2 focus-visible:ring-[var(--x)]'],
    ['ring-offset-2 ring-offset-[var(--x)]', 'ring-offset-2 ring-offset-[var(--x)]'],
    ['outline-offset-2 outline-offset-[var(--x)]', 'outline-offset-2 outline-offset-[var(--x)]'],
    ['outline outline-[var(--c)]', 'outline outline-[var(--c)]'],
    ['outline-2 outline-[rgb(0,0,0)]', 'outline-2 outline-[rgb(0,0,0)]'],
  ])('keeps both classes of %s', (input, expected) => {
    expect(cn(input)).toBe(expected);
  });

  it('keeps the colour in source order when a length follows it', () => {
    expect(cn('border-[var(--c)]', 'border-2')).toBe('border-[var(--c)] border-2');
  });
});

describe('cn with an arbitrary value that is a length', () => {
  it.each([
    ['border border-[3px]', 'border-[3px]'],
    ['border-2 border-[length:var(--w)]', 'border-[length:var(--w)]'],
    ['ring-2 ring-[number:var(--w)]', 'ring-[number:var(--w)]'],
    ['px-4 px-[calc(1rem+2px)]', 'px-[calc(1rem+2px)]'],
    ['w-1 w-[min(10px,50%)]', 'w-[min(10px,50%)]'],
    ['w-1 w-[max(10px,5vw)]', 'w-[max(10px,5vw)]'],
    ['w-1 w-[clamp(1rem,2vw,3rem)]', 'w-[clamp(1rem,2vw,3rem)]'],
    ['p-1 p-[.5rem]', 'p-[.5rem]'],
    ['m-1 m-[-4px]', 'm-[-4px]'],
    ['m-1 m-[+4px]', 'm-[+4px]'],
    ['w-1 w-[50%]', 'w-[50%]'],
    ['z-1 z-[10]', 'z-[10]'],
  ])('lets %s collapse to %s', (input, expected) => {
    expect(cn(input)).toBe(expected);
  });
});

describe('cn with a registered merger', () => {
  it('flattens and dedupes, then hands the string to the merger without the kit merge', () => {
    const seen: string[] = [];
    configureClassMerge((className) => {
      seen.push(className);
      return `merged:${className}`;
    });
    // The kit's own merge would have collapsed px-4/px-6; the merger decides instead.
    expect(cn('px-4 a', ['px-6', { b: true, c: false }], 'a')).toBe('merged:px-4 px-6 b a');
    expect(seen).toEqual(['px-4 px-6 b a']);
  });

  it('unregisters with null', () => {
    configureClassMerge((className) => `x:${className}`);
    configureClassMerge(null);
    expect(cn('px-4', 'px-6')).toBe('px-6');
  });
});

describe('kit components keep their border and focus-ring classes', () => {
  it('Button keeps the focus-visible ring width and colour', () => {
    render(<Button>Go</Button>);
    expect(screen.getByRole('button')).toHaveClass('focus-visible:ring-2', 'focus-visible:ring-[var(--color-accent)]');
  });

  it('Card keeps its border width and border colour', () => {
    render(<Card>Body</Card>);
    expect(screen.getByText('Body')).toHaveClass('border', 'border-[var(--color-border)]');
  });

  it('Input keeps its border width and border colour', () => {
    render(<Input aria-label="Name" />);
    expect(screen.getByLabelText('Name')).toHaveClass('border', 'border-[var(--color-border)]');
  });

  it('a caller colour does not evict the border', () => {
    render(<Card className="border-[var(--color-error-text)]">Body</Card>);
    expect(screen.getByText('Body')).toHaveClass('border', 'border-[var(--color-error-text)]');
  });
});
