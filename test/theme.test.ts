import { test } from 'node:test';
import assert from 'node:assert/strict';
import { C, T, THEMES, resolveTheme, storedTheme, THEME_ORDER, accentWash, applyTheme, bgWash, isDarkTheme, isThemeName, subscribeTheme, themeName, themeVersion, tint, accentOnWashColor, badgeColor, readalongDim, setupBackdrop, onPill } from '../src/theme';
import { bestInk, composite, contrastRatio, mixColor, rgba } from '../src/contrast';

test('theme: Ember is the default and matches the original palette', () => {
  assert.equal(themeName(), 'ember');
  assert.equal(C.bg, '#12100D');
  assert.equal(C.accent, '#F2B25C');
  assert.equal(accentWash(0.15), 'rgba(242,178,92,0.15)');
  assert.equal(bgWash(0.5), 'rgba(18,16,13,0.5)');
});

test('theme: applyTheme changes C and the text styles in place, and tells listeners', () => {
  let heard = 0;
  const off = subscribeTheme(() => { heard++; });
  const v = themeVersion();
  applyTheme('paper');
  assert.equal(C.bg, THEMES.paper.colors.bg);
  assert.equal(T.hero.color, THEMES.paper.colors.text);
  assert.equal(T.small.color, THEMES.paper.colors.faint);
  assert.equal(isDarkTheme(), false);
  assert.equal(tint(0.1).startsWith('rgba(0,0,0,'), true);
  assert.equal(accentWash(0.1), 'rgba(169,74,34,0.1)');
  assert.equal(heard, 1);
  assert.ok(themeVersion() > v);
  off();
  applyTheme('ember');
  assert.equal(heard, 1);
  assert.equal(tint(0.1), 'rgba(255,255,255,0.1)');
  assert.equal(T.body.color, '#B8AC9A');
});

test('theme: unknown names are ignored, and every theme fills every colour', () => {
  assert.equal(isThemeName('neon'), false);
  applyTheme('neon' as any);
  assert.equal(themeName(), 'ember');
  const keys = Object.keys(THEMES.ember.colors).sort();
  for (const n of THEME_ORDER) assert.deepEqual(Object.keys(THEMES[n].colors).sort(), keys, n);
});

test("theme: matching the phone's dark mode", () => {
  assert.equal(resolveTheme('midnight', false, 'light'), 'midnight');
  assert.equal(resolveTheme('midnight', true, 'light'), 'paper');
  assert.equal(resolveTheme('midnight', true, 'dark'), 'midnight');
  assert.equal(resolveTheme('paper', true, 'dark'), 'ember');
  assert.equal(resolveTheme('paper', true, 'light'), 'paper');
  assert.equal(resolveTheme('forest', true, null), 'forest');
  assert.equal(resolveTheme('forest', true, 'unspecified'), 'forest');
});

test('theme: a stored choice of the removed Christmas theme is Paper, anything unknown Ember', () => {
  assert.equal(storedTheme('christmas'), 'paper');
  assert.equal(storedTheme('forest'), 'forest');
  assert.equal(storedTheme('neon'), 'ember');
  assert.equal(storedTheme(null), 'ember');
});

test('theme: faint reads on surface and elevated in every theme', () => {
  for (const n of THEME_ORDER) {
    const c = THEMES[n].colors;
    const onSurface = contrastRatio(c.faint, c.surface);
    const onElevated = contrastRatio(c.faint, c.elevated);
    assert.ok(onSurface >= 4.5, `${n} faint on surface ${onSurface.toFixed(2)}`);
    assert.ok(onElevated >= 4.5, `${n} faint on elevated ${onElevated.toFixed(2)}`);
  }
});

test('theme: the read-along dim text reads on bg in every theme', () => {
  for (const n of THEME_ORDER) {
    const t = THEMES[n];
    const opacity = readalongDim(t.dark);
    assert.equal(opacity, t.dark ? 0.62 : 0.7);
    const ratio = contrastRatio(rgba(t.colors.text, opacity), t.colors.bg);
    assert.ok(ratio >= 4.5, `${n} dim text on bg ${ratio.toFixed(2)}`);
  }
});

test('theme: accent text on an accent wash uses the deeper accent on light themes', () => {
  for (const n of THEME_ORDER) {
    const t = THEMES[n];
    const color = accentOnWashColor(t.colors, t.dark);
    assert.equal(color, t.dark ? t.colors.accent : t.colors.accentDeep);
    if (t.dark) continue;
    for (const opacity of [0.08, 0.1, 0.12, 0.14, 0.15]) {
      for (const base of [t.colors.bg, t.colors.surface]) {
        const wash = composite(rgba(t.colors.accent, opacity), base);
        const ratio = contrastRatio(color, wash);
        assert.ok(ratio >= 4.5, `${n} accent on wash ${opacity} over ${base}: ${ratio.toFixed(2)}`);
      }
    }
  }
});

test('theme: badge colours stay bright on dark themes and darken on light ones', () => {
  const bright = ['#4ADE80', '#FF6B6B', '#E08D3C', '#2BB673', '#3D7BFF'];
  for (const n of THEME_ORDER) {
    const t = THEMES[n];
    for (const c of bright) {
      const got = badgeColor(c, t.dark);
      if (t.dark) assert.equal(got, c);
      else {
        assert.notEqual(got, c, `${n} ${c}`);
        const tint = composite(`${got}26`, t.colors.surface);
        const ratio = contrastRatio(got, tint);
        assert.ok(ratio >= 3, `${n} ${c} on tint: ${ratio.toFixed(2)}`);
      }
    }
  }
});

test('theme: the setup backdrop keeps Ember exactly and reads on light themes', () => {
  assert.deepEqual(setupBackdrop('ember'), ['#3B1F0A', '#1F140D', THEMES.ember.colors.bg]);
  for (const n of THEME_ORDER) {
    const t = THEMES[n];
    const stops = setupBackdrop(n);
    if (t.dark) {
      assert.deepEqual(stops, ['#3B1F0A', '#1F140D', t.colors.bg]);
      continue;
    }
    for (let i = 0; i < stops.length - 1; i++) {
      for (let k = 0; k <= 10; k++) {
        const c = mixColor(stops[i + 1], stops[i], k / 10);
        for (const key of ['text', 'sub', 'faint'] as const) {
          const ratio = contrastRatio(t.colors[key], c);
          assert.ok(ratio >= 4.5, `${n} ${key} on backdrop ${c}: ${ratio.toFixed(2)}`);
        }
      }
    }
  }
});

test('theme: bestInk reads on every danger colour', () => {
  for (const n of THEME_ORDER) {
    const danger = THEMES[n].colors.danger;
    const ink = bestInk(danger);
    const ratio = contrastRatio(ink, danger);
    assert.ok(ratio >= 4.5, `${n} ${ink} on ${danger}: ${ratio.toFixed(2)}`);
  }
});

test('theme: every theme is in the picker once, dark ones first', () => {
  assert.deepEqual([...THEME_ORDER].sort(), Object.keys(THEMES).sort());
  const dark = THEME_ORDER.map((n) => THEMES[n].dark);
  assert.deepEqual(dark, [...dark].sort((a, b) => Number(b) - Number(a)));
});

test('theme: text, accent, danger and good read on every surface', () => {
  for (const n of THEME_ORDER) {
    const c = THEMES[n].colors;
    for (const on of ['bg', 'surface', 'elevated'] as const) {
      for (const key of ['text', 'sub', 'faint', 'accent', 'danger', 'good', 'hcText'] as const) {
        const ratio = contrastRatio(c[key], c[on]);
        assert.ok(ratio >= 4.5, `${n} ${key} on ${on}: ${ratio.toFixed(2)}`);
      }
    }
    for (const fill of ['accent', 'accentDeep'] as const) {
      const ratio = contrastRatio(c.accentInk, c[fill]);
      assert.ok(ratio >= 4.5, `${n} accentInk on ${fill}: ${ratio.toFixed(2)}`);
    }
  }
});

test("theme: matching the phone's dark mode keeps a light choice by day and a dark one by night", () => {
  assert.equal(resolveTheme('mist', true, 'light'), 'mist');
  assert.equal(resolveTheme('mist', true, 'dark'), 'ember');
  assert.equal(resolveTheme('plum', true, 'dark'), 'plum');
  assert.equal(resolveTheme('plum', true, 'light'), 'paper');
});

test('theme: what lies on a cover reads on its dark pill, even over a white cover', () => {
  const pill = composite('rgba(0,0,0,0.65)', '#FFFFFF');
  for (const n of THEME_ORDER) {
    const t = THEMES[n];
    for (const key of ['text', 'accent', 'good'] as const) {
      const ratio = contrastRatio(onPill(t.colors[key], t.dark), pill);
      assert.ok(ratio >= 3, `${n} ${key} on a pill: ${ratio.toFixed(2)}`);
    }
  }
});
