import { describe, expect, it } from 'vitest';
import { AUDIENCES, MANUAL, MATRIX, sectionForPage, sectionsFor } from '../web/src/manual';

const sections = MANUAL.flatMap((c) => c.sections);
const tags = (html: string, tag: string) => [(html.match(new RegExp(`<${tag}[ >]`, 'g')) ?? []).length, (html.match(new RegExp(`</${tag}>`, 'g')) ?? []).length];

describe('user manual', () => {
  it('has unique section ids', () => {
    const ids = sections.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has every section in English and Dutch, with balanced HTML', () => {
    for (const s of sections) {
      for (const lang of ['en', 'nl'] as const) {
        expect(s.title[lang].trim(), `${s.id} title ${lang}`).not.toBe('');
        expect(s.body[lang].trim(), `${s.id} body ${lang}`).not.toBe('');
        for (const tag of ['p', 'ol', 'ul', 'li', 'b', 'table', 'tr', 'dl', 'dt', 'dd', 'pre', 'code']) {
          const [open, close] = tags(s.body[lang], tag);
          expect(open, `${s.id} ${lang} <${tag}>`).toBe(close);
        }
      }
      // Both languages describe the same steps.
      expect(tags(s.body.nl, 'li')[0], `${s.id} list items`).toBe(tags(s.body.en, 'li')[0]);
    }
  });

  it('gives every user type its own parts', () => {
    for (const a of AUDIENCES) expect(sectionsFor([a]).flatMap((c) => c.sections).length, a).toBeGreaterThanOrEqual(5);
    // Company IT only reads about its own page, not about the inbox.
    expect(sectionsFor(['it']).flatMap((c) => c.sections).some((s) => s.pages?.includes('inbox'))).toBe(false);
  });

  it('has help for every dashboard page a user can open', () => {
    const pages: [string, (typeof AUDIENCES)[number]][] = [
      ['clients', 'lucelence'], ['invoices', 'lucelence'], ['plans', 'lucelence'],
      ['overview', 'user'], ['inbox', 'user'], ['messages', 'user'], ['reports', 'user'], ['templates', 'user'], ['broadcasts', 'user'], ['chatbots', 'user'], ['replies', 'user'],
      ['setup', 'group'], ['offices', 'office'], ['team', 'office'], ['audit', 'office'], ['billing', 'group'],
      ['developers', 'it'], ['account', 'it'],
    ];
    for (const [page, a] of pages) expect(sectionForPage(page, [a]), page).toBeDefined();
  });

  it('says templates can never be deleted', () => {
    const del = MATRIX.find((r) => r.feature?.en === 'Delete templates');
    expect(del?.marks).toEqual(['n', 'n', 'n', 'n', 'n']);
    expect(sections.find((s) => s.id === 'templates-off')?.body.en).toContain('never deleted');
  });
});
