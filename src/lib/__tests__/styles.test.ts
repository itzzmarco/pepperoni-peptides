import { describe, expect, it } from 'vitest';
import css from '../../styles.css?raw';

/**
 * The stylesheet and the components have to agree. A merge once kept one branch's components and the other's stylesheet:
 * every other test passed while forms on the live site showed bare browser buttons.
 * ponytail: reads class names out of the source as text, so ones built up in a variable first aren't seen. Render the
 * screens in a browser test if that ever lets one through.
 */
const files = Object.entries(import.meta.glob<string>(['../../**/*.{ts,tsx}', '!../../**/__tests__/**'], { query: '?raw', import: 'default', eager: true }))
  // Art no screen uses at the moment.
  .filter(([path]) => !path.endsWith('/Illustration.tsx'));

const quoted = (s: string) => [...s.matchAll(/['"]([^'"]*)['"]/g)].map(m => m[1]).join(' ');
/** The class names in one className="…", className={`…`} or className={…}. */
const classesIn = (src: string) => [...src.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{([^}]*)\})/g)].flatMap(m =>
  (m[1] ?? (m[2] != null ? m[2].replace(/\$\{[^}]*\}/g, x => ` ${quoted(x)} `) : quoted(m[3]))).split(/\s+/)).filter(c => /^[a-z][\w-]*[a-z0-9]$/i.test(c));

describe('styles', () => {
  it('has a rule for every class name the components use', () => {
    const defined = new Set([...css.matchAll(/\.(-?[_a-z][\w-]*)/gi)].map(m => m[1]));
    expect(defined.size).toBeGreaterThan(100);
    const missing = files.flatMap(([path, src]) => [...new Set(classesIn(src))].filter(c => !defined.has(c)).map(c => `${path.replace('../../', '')} .${c}`));
    expect(missing).toEqual([]);
  });

  it('defines every custom property that is read', () => {
    const all = [css, ...files.map(([, src]) => src)].join('\n');
    // Set in the stylesheet, or named in quotes where a component sets it.
    const defined = new Set([...all.matchAll(/(--[\w-]+)\s*:|@property\s+(--[\w-]+)|['"](--[\w-]+)['"]/g)].map(m => m[1] ?? m[2] ?? m[3]));
    const missing = [...new Set([...all.matchAll(/var\((--[\w-]+)\)/g)].map(m => m[1]))].filter(v => !defined.has(v));
    expect(missing).toEqual([]);
  });

  it('has a colour for every family mark', () => {
    const glyph = files.find(([p]) => p.endsWith('/FamilyGlyph.tsx'))![1];
    const tones = [...new Set([...glyph.matchAll(/tone: '(\w+)'/g)].map(m => m[1]))];
    expect(tones.length).toBeGreaterThan(3);
    expect(tones.filter(t => !css.includes(`--${t}:`) || !css.includes(`--${t}-ink:`))).toEqual([]);
  });
});
